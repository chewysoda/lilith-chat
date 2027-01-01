// select text in an answer -> quick follow-ups
import { vars, $, addCardFromSelection, openSearch, send, toast, touch } from './index.js'

export const selMenu = $('#selMenu')
let selText = ''
function checkSelection() {
  const s = getSelection(), t = s.toString().trim()
  const inAnswer = s.anchorNode && s.anchorNode.parentElement?.closest('.msg.assistant .body')
  if (!t || !inAnswer || t.length < 2) { selMenu.hidden = true; return }
  selText = t.slice(0, 1500)
  const r = s.getRangeAt(0).getBoundingClientRect()
  selMenu.hidden = false
  selMenu.style.left = Math.max(8, Math.min(innerWidth - selMenu.offsetWidth - 8, r.left + r.width / 2 - selMenu.offsetWidth / 2)) + 'px'
  // on a touch screen the system's copy/paste bar sits above the selection, so go below it
  selMenu.style.top = (touch ? Math.min(innerHeight - selMenu.offsetHeight - 8, r.bottom + 34) : Math.max(8, r.top - selMenu.offsetHeight - 8)) + 'px'
}
document.addEventListener('mouseup', e => { if (!e.target.closest('#selMenu')) setTimeout(checkSelection) })
let selWait = 0
if (touch) document.addEventListener('selectionchange', () => { clearTimeout(selWait); selWait = setTimeout(checkSelection, 450) })
selMenu.onclick = e => {
  const k = e.target.closest('[data-sel]')?.dataset.sel
  if (!k) return
  selMenu.hidden = true; getSelection().removeAllRanges()
  const q = `"${selText}"`
  if (k === 'card') return addCardFromSelection(selText)
  if (k === 'search') return openSearch(selText.slice(0, 200), 'web')
  if (vars.gen) return toast('still answering. esc stops it')
  send({
    simpler: `Explain this part more simply, like I've never seen it before:\n\n> ${selText}`,
    example: `Give me a concrete worked example of this:\n\n> ${selText}`,
    deeper: `Go deeper on this: why is it true, and how does it connect to the rest?\n\n> ${selText}`,
    quiz: `Ask me one question that checks I really understand this, then wait for my answer:\n\n> ${selText}`,
  }[k] || q)
}
