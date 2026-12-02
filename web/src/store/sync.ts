import type { AnalysisVersion, PeriodSnapshot } from './ledger'
import type { Feedback, Prescription, UserContext } from '../recommend/recommend'
import type { UsageSnapshot } from '../recommend/snapshot'
import type { AnalysisRecord } from './records'
import type { Mark } from './marks'

// 서버 동기화 클라이언트(선택 기능). 보내는 것은 주별 집계 숫자·추천 엔진 입력 숫자·체크리스트·피드백뿐이다.
// 대화 내용·임베딩·플랫폼 계정 정보를 담을 필드가 없다. 서버 주소는 빌드 시 VITE_API_BASE, 기본은 로컬 개발 서버.
export const API_BASE: string = (import.meta.env?.VITE_API_BASE as string | undefined) || 'http://localhost:8080' // 빈 값이면 로컬 개발 서버
const TOKEN_KEY = 'relog-token'
export const SIGNED_OUT = 'relog-signed-out' // 쓰던 중에 서버가 토큰을 거절했을 때(만료 등) 알리는 이벤트

export const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } }
const setToken = (t: string | null) => { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY) } catch { /* 무시 */ } }

async function call<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) }
  const token = getToken()
  if (auth && token) headers.Authorization = `Bearer ${token}`
  let r: Response
  try { r = await fetch(API_BASE + path, { ...init, headers }) } catch { throw new Error('서버에 연결하지 못했습니다') }
  if (r.status === 401) {
    // 늦게 온 옛 요청의 401이 새로 로그인한 토큰을 지우지 않게 한다
    if (auth && token && getToken() === token) { setToken(null); window.dispatchEvent(new Event(SIGNED_OUT)) }
    throw new Error(auth ? '로그인이 필요합니다' : '이메일이나 비밀번호가 맞지 않습니다')
  }
  const body = r.status === 204 ? null : await r.json().catch(() => null)
  if (!r.ok) throw new Error((body && body.error) || `서버 오류 ${r.status}`)
  return body as T
}

export async function register(email: string, password: string) {
  const { token } = await call<{ token: string }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) }, false)
  setToken(token)
}
export async function login(email: string, password: string) {
  const { token } = await call<{ token: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, false)
  setToken(token)
}
// 비밀번호 변경: 서버가 새 토큰을 주고 예전 토큰은 무효가 된다
export async function changePassword(currentPassword: string, newPassword: string) {
  const { token } = await call<{ token: string }>('/api/me/password', { method: 'PUT', body: JSON.stringify({ currentPassword, newPassword }) })
  setToken(token)
}

// 브라우저의 토큰을 바로 지우고 서버에서도 무효로 한다. 서버에 닿지 못하면 그 토큰은 만료될 때까지 남는다
export async function logout() {
  const token = getToken()
  setToken(null)
  if (token) await fetch(API_BASE + '/api/me/token', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }).catch(() => {})
}

// PeriodSnapshot → 서버 DTO. 키는 서버 열거형과 같다(coding|writing|learning|work_doc|search|ideation|translation|chat|other).
export function toDto(w: PeriodSnapshot, version: AnalysisVersion) {
  return {
    platform: w.platform,
    periodStart: w.periodStart,
    periodEnd: w.periodEnd,
    analysisVersion: version,
    userTurnCount: w.userTurnCount,
    okCount: w.okCount,
    judgeable: 0, // 예전 숫자라 쓰지 않지만, 서버가 필수로 받아 빠지면 400이 난다
    conversationCount: w.conversationCount,
    longConversationCount: w.longConversationCount,
    codeCount: w.codeCount,
    taskCounts: w.taskCounts,
    hourHistogram: w.hourHistogram,
  }
}

// 추천 요청 본문: 추천 엔진 입력 숫자 + 체크리스트. 서버 RecommendController.Request 와 1:1.
export function toRecommendRequest(s: UsageSnapshot, ctx: UserContext) {
  return {
    platform: s.platform,
    taskShare: s.taskShare,
    userTurnCount: s.userTurnCount,
    conversationCount: s.conversationCount,
    longConversationShare: Math.min(1, s.longConversationShare),
    avgTurnsPerConversation: s.avgTurnsPerConversation,
    codeShare: Math.min(1, s.codeShare),
    answer: { avgTokens: s.answer.avgTokens, ratio: s.answer.ratio },
    plan: ctx.plan,
    featuresInUse: ctx.featuresInUse,
    mode: 'personalized',
  }
}

export const upsertSnapshots = (weeks: PeriodSnapshot[], version: AnalysisVersion) =>
  call<{ created: number; updated: number }>('/api/snapshots', { method: 'PUT', body: JSON.stringify(weeks.map((w) => toDto(w, version))) })

// 서버가 계산한 추천(계획서: 활용 전략 추천의 처리 위치는 서버). 서버는 이 처방을 이력으로 남긴다.
export const fetchRecommendations = (s: UsageSnapshot, ctx: UserContext) =>
  call<{ prescriptions: Prescription[]; message?: string; ruleVersion: string; catalogVersion: string }>('/api/recommendations', { method: 'POST', body: JSON.stringify(toRecommendRequest(s, ctx)) })

export interface StoredPrescription { catalogId: string; name: string; category: string; grade: string; summary: string | null; what: string; how: string; caveat: string; score: number }
export const latestRecommendations = () => call<{ createdAt?: string; prescriptions: StoredPrescription[] }>('/api/recommendations')

export type ServerWeek = ReturnType<typeof toDto> & { versionKey: string; updatedAt: string }
export const listSnapshots = () => call<ServerWeek[]>('/api/snapshots')

// 분석 기록(요약 숫자 + 추천 항목 이름). 같은 내보내기(플랫폼·마지막 메시지 시각)는 서버에서도 덮어쓴다.
export const putServerRecord = (r: AnalysisRecord) => call<{ saved: boolean }>('/api/records', { method: 'PUT', body: JSON.stringify(r) })
export const listServerRecords = () => call<AnalysisRecord[]>('/api/records')
export const deleteServerRecords = () => call<{ deleted: number }>('/api/records', { method: 'DELETE' })

export const sendFeedback = (catalogId: string, value: Feedback | Mark | 'unmarked' | 'ab_score', extra: { source?: string; abScore?: number; abOrder?: number } = {}) =>
  call<{ saved: number }>('/api/feedback', { method: 'POST', body: JSON.stringify([{ catalogId, value, ...extra }]) })
// 내 피드백 기록 전부(시간순). 쓰고 있음/쓰고 있지 않음 표시를 다른 기기에서 이어 받는 데 쓴다
export const listFeedback = () => call<{ catalogId: string; value: string }[]>('/api/feedback')

export const me = () => call<{ email: string; createdAt: string; snapshots: number; notify: boolean }>('/api/me')
// 알림 설정: 수신 여부만 서버에 둔다(알림 발송은 후속 범위)
export const setNotify = (enabled: boolean) => call<{ notify: boolean }>('/api/me/notify', { method: 'PUT', body: JSON.stringify({ enabled }) })
export const deleteMe = async () => { await call<{ deleted: boolean }>('/api/me', { method: 'DELETE' }); setToken(null) }
