import { useState, type CSSProperties } from 'react'
import { compareTasks, type PeriodSnapshot } from '../store/ledger'
import { donutArcs } from '../ui/donut'
import Help from '../ui/Help'
import type { Prescription } from './recommend'
import { SNAPSHOT_LABEL, SNAPSHOT_TASKS, TASK_MAP, type SnapshotTask, type UsageSnapshot } from './snapshot'
import type { TaskPluginRow } from './taskPluginRules'

// 대화 종류 원그래프(2026-12-01): 조각에 마우스를 올리면 바깥으로 나오고, 누르면 그 종류의 정보를 옆에 보여 준다.
// 색은 종류마다 고정(--task-*)이고, 조각 순서도 고정이다. 집계 숫자만 쓴다(원문 없음).
// 조각은 마우스용이고, 키보드·화면 읽기 프로그램은 같은 일을 하는 아래 범례 버튼을 쓴다.
const color = (t: SnapshotTask) => ({ '--c': `var(--task-${t})` }) as CSSProperties
const pct = (x: number) => (x > 0 && x < 0.01 ? '1% 미만' : `${Math.round(x * 100)}%`)
const RECENT = 2 // 변화 탭의 기본값과 같은 최근 2주

export default function TaskDonut({ snapshot, weeks, rows, items, onPlugins }: {
  snapshot: UsageSnapshot
  weeks: PeriodSnapshot[]
  rows: TaskPluginRow[] // 블라인드 평가(?ab=1)에서는 빈 배열
  items: Prescription[]
  onPlugins?: (t: SnapshotTask) => void
}) {
  const tasks = SNAPSHOT_TASKS.filter((t) => snapshot.taskCounts[t] > 0)
  const [picked, setPicked] = useState<SnapshotTask | null>(null)
  const [hover, setHover] = useState<SnapshotTask | null>(null)
  if (tasks.length === 0) return <article className="stage"><h2>대화 종류</h2><p>나눌 수 있는 메시지가 아직 없습니다.</p></article>

  // 아직 고르지 않았거나 새 분석에 없는 종류면 가장 많은 종류를 보여 준다
  const sel = picked && tasks.includes(picked) ? picked : tasks.reduce((a, b) => (snapshot.taskCounts[b] > snapshot.taskCounts[a] ? b : a))
  const shown = hover && tasks.includes(hover) ? hover : sel
  const arcs = donutArcs(tasks.map((t) => snapshot.taskCounts[t]))
  const total = tasks.reduce((a, t) => a + snapshot.taskCounts[t], 0)
  const point = (t: SnapshotTask) => ({ onPointerEnter: () => setHover(t), onPointerLeave: () => setHover(null), onClick: () => setPicked(t) })

  return (
    <article className="stage">
      <header>
        <h2>내 대화 종류<Help text="내 메시지를 6가지 대화 종류로 나눈 비율입니다. 종류는 자동 추정이라 틀릴 수 있습니다. 어느 종류에도 맞지 않은 메시지(기타)는 뺐고, 기타까지 넣은 비율은 아래 '보관 · 자세한 숫자'에 있습니다. 최근 2주 변화는 변화 탭과 같이 기타를 넣어 계산해 원그래프 비율과 조금 다르고, 기록이 짧으면 더 짧은 기간을 비교합니다." /></h2>
      </header>
      <div className="donut">
        <svg viewBox="-120 -120 240 240" aria-hidden="true">
          <g className={'slices' + (tasks.length === 1 ? ' one' : '')}>
            {tasks.map((t, i) => {
              const a = arcs[i]!
              const out = t === hover ? 14 : t === sel ? 7 : 0
              return <path key={t} d={a.d} className={t === shown ? 'on' : ''} style={{ ...color(t), transform: `translate(${a.dx * out}px, ${a.dy * out}px)${t === hover ? ' scale(1.03)' : ''}` }} />
            })}
          </g>
          {/* 마우스를 받는 층은 움직이지 않는다(조각이 움직여도 경계에서 깜빡이지 않게) */}
          <g className="hits">{tasks.map((t, i) => <path key={t} d={arcs[i]!.d} {...point(t)} />)}</g>
        </svg>
        <p className="center" aria-hidden="true"><span>{SNAPSHOT_LABEL[shown]}</span><b>{pct(snapshot.taskShare[shown])}</b><span>{snapshot.taskCounts[shown].toLocaleString()}개</span></p>
      </div>
      <Info key={sel} task={sel} snapshot={snapshot} weeks={weeks} row={rows.find((r) => r.task === sel)} items={items.filter((p) => p.task === sel)} onPlugins={onPlugins} />
      <div className="legend" role="group" aria-label={`대화 종류 선택(메시지 ${total.toLocaleString()}개)`}>
        {tasks.map((t) => (
          <button key={t} style={color(t)} aria-pressed={t === sel} className={t === hover ? 'hover' : ''} {...point(t)} onFocus={() => setHover(t)} onBlur={() => setHover(null)}>
            <i /><span>{SNAPSHOT_LABEL[t]}</span><b>{pct(snapshot.taskShare[t])}</b>
          </button>
        ))}
      </div>
    </article>
  )
}

// 고른 종류의 정보: 메시지 수, 최근 변화, 추천, 플러그인 1~3순위(순위 기준과 코딩 세부는 플러그인 탭에 있다)
function Info({ task, snapshot, weeks, row, items, onPlugins }: { task: SnapshotTask; snapshot: UsageSnapshot; weeks: PeriodSnapshot[]; row?: TaskPluginRow; items: Prescription[]; onPlugins?: (t: SnapshotTask) => void }) {
  const recent = Math.min(RECENT, weeks.length - 1)
  const change = recent > 0 ? compareTasks(weeks, recent).rows.find((r) => TASK_MAP[r.task] === task) : undefined
  const top = row?.ranked.slice(0, 3) ?? []
  return (
    <section className="info" style={color(task)} aria-live="polite">
      <h3><i />{SNAPSHOT_LABEL[task]}</h3>
      <dl>
        <div><dt>비율</dt><dd>{pct(snapshot.taskShare[task])}</dd></div>
        <div><dt>내 메시지</dt><dd>{snapshot.taskCounts[task].toLocaleString()}개</dd></div>
      </dl>
      {change?.before.share != null && change.after.share != null && (
        <p><span>최근 {recent}주 변화</span>{change.before.share.toFixed(0)}% → {change.after.share.toFixed(0)}%</p>
      )}
      {items.length > 0 && <p><span>추천</span>{items.map((p) => p.name).join(', ')}</p>}
      {top.length > 0 && (
        <>
          <p><span>플러그인</span></p>
          <ol>{top.map((p) => <li key={p.name}>{p.name}</li>)}</ol>
        </>
      )}
      {row && top.length === 0 && <p>맞는 플러그인 없음</p>}
      {row?.status === 'insufficient' && <p>메시지가 적어 참고용</p>}
      {onPlugins && <button onClick={() => onPlugins(task)}>{top.length > 0 ? '플러그인 보기' : '시작 문구 보기'}</button>}
    </section>
  )
}
