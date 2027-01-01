// study stats: streak and today's counts
import { drawStatus, getJ, putJ } from './index.js'

let stats = {} // { 'YYYY-MM-DD': { msgs, cards, quizzes, qright, qtotal, pomos, minutes } }
const dayKey = (d = new Date()) => d.toLocaleDateString('en-CA')
export const today = () => (stats[dayKey()] ||= {})
export async function loadStats() { try { stats = await getJ('/api/stats') } catch { stats = {} } }
let statsT = 0
export function bump(o) {
  const t = today()
  for (const k in o) t[k] = (t[k] || 0) + o[k]
  clearTimeout(statsT); statsT = setTimeout(() => putJ('/api/stats', stats).catch(() => {}), 800)
  drawStatus()
}
function streak() {
  let n = 0
  const d = new Date()
  if (!Object.keys(stats[dayKey(d)] || {}).length) d.setDate(d.getDate() - 1) // today doesn't break it until it's over
  while (Object.keys(stats[dayKey(d)] || {}).length) { n++; d.setDate(d.getDate() - 1) }
  return n
}
export function streakLine() {
  const t = stats[dayKey()] || {}, n = streak()
  const bits = [t.msgs ? `${t.msgs} asked` : '', t.cards ? `${t.cards} cards` : '', t.pomos ? `${t.pomos}◷` : '', t.quizzes ? `${t.qright}/${t.qtotal} quiz` : ''].filter(Boolean)
  return `<div><b>streak</b> <span id="streak">${n ? `${n} day${n === 1 ? '' : 's'} ♱` : 'none yet'}</span></div>${bits.length ? `<div><b>today</b> ${bits.join(' · ')}</div>` : ''}`
}
