// 제품에 넣을 TF-IDF(A) 자료를 만든다(web/src/classify/tfidf-model.json). 임베딩 모델과 무관해서 정밀·빠른 분석이 같이 쓴다.
// 학습 데이터: 라벨된 공개 표본(WildChat 한국어) + 보강분. 본인 데이터는 쓰지 않는다(평가 전용).
// 자료에는 공개 표본에서 두 번 이상 나온 1~3글자 조각, idf, 종류별 가중치만 들어간다(약 1.3MB, 숫자는 소수 4자리).
// 사용: node eval/classify/build_tfidf.mjs exports/public/wildchat-ko-400.zip eval/labels/wildchat-ko-400.labels.csv exports/public/wildchat-ko-rare.zip eval/labels/wildchat-ko-rare.labels.csv
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from '../../web/node_modules/fflate/esm/index.mjs'
import { parseConversationsJson } from '../../web/src/parser/chatgpt.ts'
import { normalizeConversations } from '../../web/src/parser/normalize.ts'
import { FINE_TYPES } from '../../web/src/classify/classifier.ts'
import { trainTfidf, tfidfScorer } from '../../web/src/classify/tfidf.ts'

export const TFIDF_VERSION = 'tfidf-0.1.0'
const argv = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const CLASSES = [...FINE_TYPES, 'other']
const here = dirname(fileURLToPath(import.meta.url))
const items = []
for (let a = 0; a + 1 < argv.length; a += 2) {
  const files = unzipSync(new Uint8Array(readFileSync(argv[a])))
  const convs = Object.entries(files).filter(([n]) => /conversations[^/]*\.json$/i.test(n)).flatMap(([, b]) => parseConversationsJson(JSON.parse(new TextDecoder().decode(b))).conversations)
  const textById = new Map(normalizeConversations(convs).map((u) => [u.messageId, u.text]))
  for (const line of readFileSync(argv[a + 1], 'utf8').split('\n').slice(1)) {
    const [, messageId, type] = line.trim().split(',')
    if (!CLASSES.includes(type)) continue
    const text = textById.get(messageId)
    if (text) items.push({ text, type })
  }
}
let seed = 7
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
const { probs, model } = trainTfidf(items.map((x) => x.text), items.map((x) => x.type), CLASSES, rnd)

// 숫자는 소수 4자리로(반올림 전후 예측이 같은지 아래에서 확인)
const r4 = (x) => Math.round(x * 1e4) / 1e4
const out = {
  version: TFIDF_VERSION,
  classes: CLASSES,
  grams: model.grams,
  idf: model.idf.map(r4),
  W: model.W.map((r) => r.map(r4)),
  b: model.b.map(r4),
}
const rounded = tfidfScorer(out)
const arg = (p) => p.indexOf(Math.max(...p))
const agree = items.filter((x) => arg(probs(x.text)) === arg(rounded(x.text))).length
const maxDiff = Math.max(...items.map((x) => { const a = probs(x.text), b = rounded(x.text); return Math.max(...a.map((v, k) => Math.abs(v - b[k]))) }))
const path = join(here, '../../web/src/classify/tfidf-model.json')
writeFileSync(path, JSON.stringify(out))
console.log(`학습 ${items.length}건, 조각 ${out.grams.length}개, 반올림 전후 같은 답 ${agree}/${items.length}, 확률 차이 최대 ${maxDiff.toFixed(4)}, ${(readFileSync(path).length / 1024).toFixed(0)}KB`)
