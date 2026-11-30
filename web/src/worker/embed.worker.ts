import { pipeline, env, type FeatureExtractionPipeline } from '@huggingface/transformers'
import { CONTEXT_WEIGHT, SEED_TEXTS, SEED_TYPES, TaskClassifier, classifierVersionFor, labeledFor, linearWithContext, toTask, type Prediction } from '../classify/classifier.ts'
import { tfidfScorer, type TfidfModel } from '../classify/tfidf.ts'
import tfidfModel from '../classify/tfidf-model.json' with { type: 'json' }

import { installFetchAudit, setAuditProbes, takeAuditRecords, type NetRecord } from './netaudit.ts'
import { STATIC_MODEL_ID, StaticEmbedder, browserLoader } from '../classify/staticEmbed.ts'
import { EMBED_BATCH } from './eta.ts'
import { DETECTOR_OFF } from '../store/ledger.ts'

// 모델은 1회 다운로드 후 Cache Storage에 캐시된다(transformers.js 기본 동작).
env.allowLocalModels = false
// 이 워커가 보내는 모든 요청(모델 다운로드 포함)을 감사한다. 원문 조각이 본문에 들어가면 기록된다.
// transformers.js는 import 시점에 globalThis.fetch를 env.fetch로 잡아두므로, 감싼 뒤 다시 넣어 준다.
installFetchAudit('embed-worker')
env.fetch = globalThis.fetch

// fetch로 안 잡히는 로드(ORT wasm 모듈 import 등)까지 전수 확인용: 리소스 타이밍 항목을 합친다(본문은 알 수 없음).
function allRecords(): NetRecord[] {
  const recs = takeAuditRecords()
  const seen = new Set(recs.map((r) => r.url))
  for (const e of performance.getEntriesByType('resource')) {
    if (seen.has(e.name)) continue
    seen.add(e.name)
    recs.push({ context: 'embed-worker(resource)', url: e.name, method: 'LOAD', bodyBytes: 0, containsText: false, at: Date.now() })
  }
  performance.clearResourceTimings()
  return recs
}

// 배치 안에서 가장 긴 문장 길이로 패딩되므로 작은 배치 + 길이순 정렬. 남은 시간 추정(eta.ts)도 같은 묶음 크기를 쓴다.
const BATCH = EMBED_BATCH

export type EmbedIn =
  | { type: 'embed'; model: string; device: 'wasm' | 'webgpu'; texts: string[] } // 속도 측정용
  // conversationIds[i]는 texts[i]의 대화(같은 대화 문맥 섞기용). plugins는 플러그인 후보 설명(공개 문구)으로, 같은 모델로 임베딩해 돌려준다
  | { type: 'classify'; model: string; device: 'wasm' | 'webgpu'; texts: string[]; conversationIds: string[]; plugins?: string[] }
export type EmbedOut =
  | { type: 'download'; file: string; percent: number }
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; loadMs: number; embedMs: number; count: number; dim: number; net: NetRecord[] }
  | {
      type: 'classified'
      centroid: Prediction[]
      knn: Prediction[]
      linear: Prediction[] // 제품 기본(D). 가중치가 없는 모델이면 centroid와 같다
      embeddings: Float32Array
      dim: number
      embedMs: number
      pluginVecs: Float32Array // 플러그인 후보 설명 임베딩((후보 수) × dim, 요청 순서)
      modelVersion: string
      classifierVersion: string
      detectorVersion: string
      net: NetRecord[] // 이 워커의 네트워크 요청 감사 기록
    }
  | { type: 'error'; message: string }

// 임베더: 문장 배열 → (n × dim) 벡터. 문맥 모델(transformers.js)과 정적 표(static-e5)를 같은 모양으로 감싼다.
type Embedder = (texts: string[]) => Promise<{ data: Float32Array; dim: number }>
const post = (m: EmbedOut, transfer: Transferable[] = []) => self.postMessage(m, { transfer })

async function load(model: string, device: 'wasm' | 'webgpu'): Promise<Embedder> {
  if (model === STATIC_MODEL_ID) {
    const se = await StaticEmbedder.load(browserLoader())
    return (texts) => se.embed(texts)
  }
  const pipe = (await pipeline('feature-extraction', model, {
    dtype: 'q8',
    device,
    progress_callback: (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === 'progress' && p.file) post({ type: 'download', file: p.file, percent: Math.round(p.progress ?? 0) })
    },
  })) as FeatureExtractionPipeline
  return async (texts) => {
    const out = await pipe(texts, { pooling: 'mean', normalize: true })
    return { data: out.data as Float32Array, dim: out.dims[1] }
  }
}

// E5 계열은 접두어 필수: 내 메시지는 "query: ", 플러그인 설명은 "passage: "(정적 표는 토큰 평균이라 접두어 불필요)
const prep = (model: string, texts: string[], prefix = 'query: ') => (model.includes('e5') && model !== STATIC_MODEL_ID ? texts.map((t) => prefix + t) : texts)

// 길이순으로 묶어 임베딩하고 원래 순서로 되돌린다. 결과는 (n × dim) 한 덩어리.
async function embedAll(embed: Embedder, texts: string[], onProgress?: (done: number) => void): Promise<{ data: Float32Array; dim: number }> {
  const order = texts.map((_, i) => i).sort((a, b) => texts[a].length - texts[b].length)
  let data: Float32Array | null = null
  let dim = 0
  for (let i = 0; i < order.length; i += BATCH) {
    const idx = order.slice(i, i + BATCH)
    const out = await embed(idx.map((j) => texts[j]))
    dim = out.dim
    data ??= new Float32Array(texts.length * dim)
    idx.forEach((j, r) => data!.set(out.data.subarray(r * dim, (r + 1) * dim), j * dim))
    onProgress?.(Math.min(i + BATCH, order.length))
  }
  return { data: data ?? new Float32Array(0), dim }
}

const row = (data: Float32Array, dim: number, i: number) => data.subarray(i * dim, (i + 1) * dim)

self.onmessage = async (e: MessageEvent<EmbedIn>) => {
  const { model, device, texts } = e.data
  setAuditProbes(texts)
  try {
    const t0 = performance.now()
    const pipe = await load(model, device)
    const loadMs = Math.round(performance.now() - t0)
    const inputs = prep(model, texts)

    if (e.data.type === 'embed') {
      const t1 = performance.now()
      const { dim } = await embedAll(pipe, inputs, (done) => post({ type: 'progress', done, total: inputs.length }))
      post({ type: 'done', loadMs, embedMs: Math.round(performance.now() - t1), count: texts.length, dim, net: allRecords() })
      return
    }

    // classify: 예시 발화 + 사용자 발화를 모두 임베딩한 뒤 B·C·D 세 방식으로 예측
    const t1 = performance.now()
    const seeds = await embedAll(pipe, prep(model, SEED_TEXTS))
    const seedVecs = SEED_TYPES.map((_, i) => row(seeds.data, seeds.dim, i))
    const extra = labeledFor(model) // 이 모델로 만든 라벨 데이터(합·선형 가중치)가 있을 때만 쓴다
    const clf = new TaskClassifier(seedVecs, SEED_TYPES, undefined, extra)
    const { data, dim } = await embedAll(pipe, inputs, (done) => post({ type: 'progress', done, total: inputs.length }))
    const centroid: Prediction[] = []
    const knn: Prediction[] = []
    for (let i = 0; i < texts.length; i++) {
      const v = row(data, dim, i)
      centroid.push(toTask(clf.centroid(v)))
      knn.push(toTask(clf.knn(v)))
    }
    // D + 같은 대화 문맥(cls-0.4.0). 모델은 세부 8가지로 고르고, 화면·추천용 6가지로 합친다(cls-0.5.0)
    // cls-0.6.0: A(TF-IDF, 공개 표본으로 만든 글자 조각 자료) 확률을 섞는다. 계산은 이 워커 안에서만
    const tfidf = tfidfScorer(tfidfModel as TfidfModel)
    const linear: Prediction[] = linearWithContext(clf, texts.map((_, i) => row(data, dim, i)), e.data.conversationIds, CONTEXT_WEIGHT, { classes: tfidfModel.classes, probs: texts.map(tfidf) }).map(toTask)
    // 다시 말한 지시 찾기는 제품에서 뺐다(2026-11-24). 대신 플러그인 후보 설명을 같은 모델로 임베딩해 '내 대화와 비슷한 순'에 쓴다
    const plugins = e.data.plugins?.length ? await embedAll(pipe, prep(model, e.data.plugins, 'passage: ')) : { data: new Float32Array(0), dim }
    post(
      {
        type: 'classified',
        centroid,
        knn,
        linear,
        embeddings: data,
        dim,
        embedMs: Math.round(performance.now() - t1),
        pluginVecs: plugins.data,
        modelVersion: `${model}@q8/${device}`,
        classifierVersion: classifierVersionFor(model),
        detectorVersion: DETECTOR_OFF,
        net: allRecords(),
      },
      [data.buffer, plugins.data.buffer],
    )
  } catch (err) {
    post({ type: 'error', message: (err as Error).message })
  }
}
