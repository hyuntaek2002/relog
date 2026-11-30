// A: TF-IDF(문자 1~3gram) + 소프트맥스. 평가(eval/classify/run_context.mjs)와 제품 자료 만들기(build_tfidf.mjs)가 같은 학습 코드를 쓰고,
// 제품은 만든 자료(tfidf-model.json: 글자 조각·idf·가중치, 공개 표본에서만 만듦)로 확률만 낸다. 대화 내용은 브라우저 밖으로 나가지 않는다.
// cls-0.6.0부터 임베딩 분류(D) 확률에 0.25 비중으로 섞는다(6종으로 합쳐 채점하면 공개·본인 데이터 모두 오름, docs/measurements.md 2026-11-24).

export const ngrams = (text: string): string[] => {
  const t = text.toLowerCase().replace(/\s+/g, ' '), out: string[] = []
  for (const n of [1, 2, 3]) for (let i = 0; i + n <= t.length; i++) out.push(t.slice(i, i + n))
  return out
}

export interface TfidfModel { version: string; classes: string[]; grams: string[]; idf: number[]; W: number[][]; b: number[] }

type Sparse = Map<number, number>
const vectorize = (text: string, vocab: Map<string, number>, idf: ArrayLike<number>): Sparse => {
  const v: Sparse = new Map()
  for (const g of ngrams(text)) { const i = vocab.get(g); if (i != null) v.set(i, (v.get(i) ?? 0) + 1) }
  let n = 0
  for (const [i, c] of v) { const w = (1 + Math.log(c)) * idf[i]; v.set(i, w); n += w * w }
  n = Math.sqrt(n) || 1
  for (const [i, w] of v) v.set(i, w / n)
  return v
}
const softmax = (z: number[]) => { const mx = Math.max(...z), e = z.map((s) => Math.exp(s - mx)), Z = e.reduce((a, c) => a + c, 0); return e.map((s) => s / Z) }

/** 학습: 두 번 이상 나온 글자 조각만 어휘로, 40회 확률적 경사 하강(rnd로 순서를 섞어 결정적). 결과는 확률 함수와 자료 */
export function trainTfidf(texts: string[], ys: string[], classes: string[], rnd: () => number): { probs: (text: string) => number[]; model: TfidfModel } {
  const df = new Map<string, number>()
  for (const d of texts) for (const g of new Set(ngrams(d))) df.set(g, (df.get(g) ?? 0) + 1)
  const grams = [...df].filter(([, c]) => c >= 2).map(([g]) => g)
  const vocab = new Map(grams.map((g, i) => [g, i]))
  const idf = Float32Array.from(grams, (g) => Math.log((1 + texts.length) / (1 + df.get(g)!)) + 1)
  const W = classes.map(() => new Float32Array(grams.length)), b = new Float32Array(classes.length)
  const X = texts.map((t) => vectorize(t, vocab, idf)), yi = ys.map((y) => classes.indexOf(y)), order = X.map((_, i) => i)
  const pr = (x: Sparse) => softmax(classes.map((_, k) => { let s = b[k]; for (const [f, v] of x) s += W[k][f] * v; return s }))
  for (let ep = 0; ep < 40; ep++) {
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
    for (const i of order) { const p = pr(X[i]); for (let k = 0; k < classes.length; k++) { const g = p[k] - (k === yi[i] ? 1 : 0); b[k] -= 0.5 * g; for (const [f, v] of X[i]) W[k][f] -= 0.5 * (g * v + 1e-4 * W[k][f]) } }
  }
  return { probs: (text) => pr(vectorize(text, vocab, idf)), model: { version: '', classes, grams, idf: [...idf], W: W.map((r) => [...r]), b: [...b] } }
}

/** 제품: 자료로 확률을 낸다(자료의 classes 순서) */
export function tfidfScorer(m: TfidfModel): (text: string) => number[] {
  const vocab = new Map(m.grams.map((g, i) => [g, i]))
  return (text) => { const x = vectorize(text, vocab, m.idf); return softmax(m.classes.map((_, k) => { let s = m.b[k]; for (const [f, v] of x) s += m.W[k][f] * v; return s })) }
}
