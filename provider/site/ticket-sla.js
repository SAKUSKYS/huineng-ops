export const DEFAULT_REPLY_TARGETS = { 1: 480, 2: 120, 3: 30 }
export const REPLY_STATES = {
  waiting: '待首响', soon: '临期', overdue: '已超时', met: '按期首响', missed: '超时后首响',
}
export const REPLY_TONES = { waiting: 'blue', soon: 'amber', overdue: 'red', met: 'good', missed: 'red' }
const MINUTE = 60_000

export function firstReplyTiming(ticket, now = Date.now()) {
  const goal = ticket.replyTargetMinutes ?? DEFAULT_REPLY_TARGETS[ticket.priority]
  const dueAt = ticket.createdAt + goal * MINUTE
  let first = null
  for (const entry of ticket.history) {
    if (entry.role === 'provider' && ['replied', 'resolved'].includes(entry.action) &&
        Number.isFinite(entry.time) && entry.time >= ticket.createdAt && entry.time <= now &&
        (first === null || entry.time < first)) first = entry.time
  }
  if (first !== null) return {
    state: first <= dueAt ? 'met' : 'missed', dueAt, firstReplyAt: first, elapsed: first - ticket.createdAt, remaining: null,
  }
  const near = Math.min(30, Math.max(5, Math.ceil(goal / 4))) * MINUTE
  const remaining = dueAt - now
  return {
    state: remaining <= 0 ? 'overdue' : remaining <= near ? 'soon' : 'waiting',
    dueAt, firstReplyAt: null, elapsed: null, remaining,
  }
}

export function matchesReply(timing, filter) {
  if (!filter) return true
  if (filter === 'unanswered') return timing.firstReplyAt === null
  if (filter === 'responded') return timing.firstReplyAt !== null
  if (filter === 'counted') return timing.firstReplyAt !== null || timing.state === 'overdue'
  return timing.state === filter
}

export function summarizeReplies(timings) {
  let unanswered = 0
  let soon = 0
  let overdue = 0
  let responded = 0
  let met = 0
  let sum = 0
  for (const timing of timings) {
    if (timing.firstReplyAt === null) unanswered++
    else {
      responded++
      sum += timing.elapsed
    }
    if (timing.state === 'soon') soon++
    if (timing.state === 'overdue') overdue++
    if (timing.state === 'met') met++
  }
  const counted = responded + overdue
  return { unanswered, soon, overdue, responded, met, counted, rate: counted ? met / counted : null, average: responded ? sum / responded : null }
}

export function shortDuration(value) {
  if (value === null) return '—'
  const minutes = Math.floor(Math.abs(value) / MINUTE)
  if (minutes === 0) return '不足 1 分钟'
  const hours = Math.floor(minutes / 60)
  return hours ? hours + ' 小时' + (minutes % 60 ? ' ' + minutes % 60 + ' 分钟' : '') : minutes + ' 分钟'
}
