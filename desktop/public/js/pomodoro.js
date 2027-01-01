// pomodoro
import { $, HER, S, bump, ding, pick, say, setMood, toast, today } from './index.js'

export const pomo = { running: false, rest: false, left: 0, t: 0 }
export function pomoReset() { pomo.running = false; pomo.left = (pomo.rest ? S.settings.pomodoro?.rest || 5 : S.settings.pomodoro?.work || 25) * 60; drawPomo() }
function drawPomo() {
  const m = Math.floor(pomo.left / 60), s = Math.floor(pomo.left % 60)
  $('#pomoTime').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  $('#pomoIcon').innerHTML = `<use href="#i-${pomo.rest ? 'cup' : 'timer'}"/>`
  $('#pomo').className = 'pill' + (pomo.running ? ' run' : '') + (pomo.rest ? ' rest' : '')
  document.title = pomo.running ? `${$('#pomoTime').textContent} ${pomo.rest ? 'break' : 'focus'} · lilith` : 'lilith'
}
$('#pomo').onclick = () => {
  pomo.running = !pomo.running; pomo.t = Date.now()
  if (pomo.running && !pomo.rest) say(pick(HER.focus))
  drawPomo()
}
$('#pomo').oncontextmenu = e => { e.preventDefault(); pomo.rest = false; pomoReset() }
setInterval(() => {
  if (!pomo.running) return
  const now = Date.now(); pomo.left -= (now - pomo.t) / 1000; pomo.t = now
  if (pomo.left <= 0) {
    ding(); setTimeout(ding, 350)
    say(pick(pomo.rest ? HER.restDone : HER.focusDone)); setMood('happy', 5000)
    if (!pomo.rest) { bump({ pomos: 1, minutes: S.settings.pomodoro?.work || 25 }); toast(`pomodoro #${today().pomos} today ✓`) }
    pomo.rest = !pomo.rest; pomoReset(); pomo.running = true; pomo.t = Date.now()
  }
  drawPomo()
}, 500)
