// 원그래프 조각 계산(12시 방향부터 시계 방향, 중심은 0,0). 값이 0인 조각은 null.
// d는 SVG path, dx·dy는 조각이 바깥으로 나가는 방향(길이 1). 조각이 하나뿐이면 나갈 방향이 없어 0.
export interface Arc { d: string; dx: number; dy: number }

export function donutArcs(values: number[], outer = 100, inner = 62): (Arc | null)[] {
  const total = values.reduce((a, v) => a + Math.max(0, v), 0)
  const f = (x: number) => Number(x.toFixed(3))
  let at = -Math.PI / 2
  return values.map((v) => {
    if (!(v > 0)) return null
    const whole = v === total
    // 한 바퀴를 꽉 채우면 시작점과 끝점이 같아 호가 사라지므로 아주 조금 덜 돈다
    const sweep = whole ? 2 * Math.PI - 1e-3 : (v / total) * 2 * Math.PI
    const from = at, to = at + sweep, mid = at + sweep / 2
    at = to
    const large = sweep > Math.PI ? 1 : 0
    const p = (r: number, a: number) => `${f(r * Math.cos(a))} ${f(r * Math.sin(a))}`
    return {
      d: `M${p(outer, from)}A${outer} ${outer} 0 ${large} 1 ${p(outer, to)}L${p(inner, to)}A${inner} ${inner} 0 ${large} 0 ${p(inner, from)}Z`,
      dx: whole ? 0 : f(Math.cos(mid)),
      dy: whole ? 0 : f(Math.sin(mid)),
    }
  })
}
