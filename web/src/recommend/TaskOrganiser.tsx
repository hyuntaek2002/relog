import { useState, type CSSProperties } from 'react'
import { compareTasks, type PeriodSnapshot } from '../store/ledger'
import Help from '../ui/Help'
import type { Prescription } from './recommend'
import { SNAPSHOT_LABEL, SNAPSHOT_TASKS, TASK_MAP, type SnapshotTask, type UsageSnapshot } from './snapshot'
import type { TaskPluginRow } from './taskPluginRules'

// 대화 종류 정리함(2026-12-02 디자인 A): 종류마다 비율만큼 폭이 다른 칸. 칸을 누르면 아래에 그 종류의 정보를 보여 준다.
// 칸 색은 종류마다 고정(--task-*), 순서는 많은 종류부터. 집계 숫자만 쓴다(원문 없음).
const pct = (x: number) => (x > 0 && x < 0.01 ? '1% 미만' : `${Math.round(x * 100)}%`)
const RECENT = 2 // 변화 탭의 기본값과 같은 최근 2주

export default function TaskOrganiser({ snapshot, weeks, rows, items, onPlugins }: {
  snapshot: UsageSnapshot
  weeks: PeriodSnapshot[]
  rows: TaskPluginRow[] // 블라인드 평가(?ab=1)에서는 빈 배열
  items: Prescription[]
  onPlugins?: (t: SnapshotTask) => void
}) {
  const tasks = SNAPSHOT_TASKS.filter((t) => snapshot.taskCounts[t] > 0).sort((a, b) => snapshot.taskCounts[b] - snapshot.taskCounts[a])
  const [picked, setPicked] = useState<SnapshotTask | null>(null)
  const head = (
    <h2>내 대화 종류<Help text="내 메시지를 6가지 대화 종류로 나눈 비율입니다. 칸의 폭이 비율입니다. 종류는 자동 추정이라 틀릴 수 있습니다. 어느 종류에도 맞지 않은 메시지(기타)는 뺐고, 기타까지 넣은 비율은 아래 '보관 · 자세한 숫자'에 있습니다. 최근 2주 변화는 변화 탭과 같이 기타를 넣어 계산해 칸의 비율과 조금 다르고, 기록이 짧으면 더 짧은 기간을 비교합니다." /></h2>
  )
  if (tasks.length === 0) return <section className="types">{head}<p className="detail">나눌 수 있는 메시지가 아직 없습니다.</p></section>

  // 아직 고르지 않았거나 새 분석에 없는 종류면 가장 많은 종류를 보여 준다
  const sel = picked && tasks.includes(picked) ? picked : tasks[0]!
  const total = tasks.reduce((a, t) => a + snapshot.taskCounts[t], 0)
  return (
    <section className="types">
      {head}
      <div className="organiser" role="group" aria-label={`대화 종류 선택(메시지 ${total.toLocaleString()}개)`}>
        {tasks.map((t) => (
          <button key={t} type="button" className="cell" aria-pressed={t === sel} onClick={() => setPicked(t)}
            style={{ '--c': `var(--task-${t})`, '--w': Math.max(snapshot.taskShare[t] * 100, 4) } as CSSProperties}>
            <span>{SNAPSHOT_LABEL[t]}</span><b>{pct(snapshot.taskShare[t])}</b>
          </button>
        ))}
      </div>
      <Info key={sel} task={sel} snapshot={snapshot} weeks={weeks} row={rows.find((r) => r.task === sel)} items={items.filter((p) => p.task === sel)} onPlugins={onPlugins} />
    </section>
  )
}

// 고른 종류의 정보: 메시지 수, 최근 변화, 추천, 플러그인 1~3순위(순위 기준과 코딩 세부는 플러그인 탭에 있다)
function Info({ task, snapshot, weeks, row, items, onPlugins }: { task: SnapshotTask; snapshot: UsageSnapshot; weeks: PeriodSnapshot[]; row?: TaskPluginRow; items: Prescription[]; onPlugins?: (t: SnapshotTask) => void }) {
  const recent = Math.min(RECENT, weeks.length - 1)
  const change = recent > 0 ? compareTasks(weeks, recent).rows.find((r) => TASK_MAP[r.task] === task) : undefined
  const top = row?.ranked.slice(0, 3) ?? []
  return (
    <div className="slip" style={{ '--c': `var(--task-${task})` } as CSSProperties} aria-live="polite">
      <dl>
        <div className="slip-name"><dt>고른 칸</dt><dd><i aria-hidden="true" />{SNAPSHOT_LABEL[task]}</dd></div>
        <div><dt>내 메시지</dt><dd>{snapshot.taskCounts[task].toLocaleString()}개</dd></div>
        {change?.before.share != null && change.after.share != null && (
          <div><dt>최근 {recent}주 변화</dt><dd>{change.before.share.toFixed(0)}% → {change.after.share.toFixed(0)}%</dd></div>
        )}
        {(items.length > 0 || row) && (
          <div className="slip-rx">
            {items.length > 0 && <><dt>추천</dt><dd>{items.map((p) => p.name).join(', ')}</dd></>}
            {top.length > 0 && <><dt>플러그인</dt><dd>{top.map((p) => p.name).join(', ')}</dd></>}
            {row && top.length === 0 && <><dt>플러그인</dt><dd>맞는 플러그인 없음</dd></>}
            {row?.status === 'insufficient' && <dd className="note">메시지가 적어 참고용</dd>}
          </div>
        )}
      </dl>
      {onPlugins && <button type="button" onClick={() => onPlugins(task)}>{top.length > 0 ? '플러그인 보기' : '시작 문구 보기'}</button>}
    </div>
  )
}
