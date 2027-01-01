// the phone: chats slide in from the side, back closes things
import { vars, $, PHONE, REMOTE, addFile, autosize, closeDrawer, closeMap, closeSearch, drag, icon, input, newChat, pick, say, selMenu, stop } from './index.js'

const setSide = on => document.body.classList.toggle('side-open', on)
$('#sideBtn').onclick = () => setSide(true)
$('#scrim').onclick = () => setSide(false)
$('#chatList').addEventListener('click', e => { if (!e.target.closest('[data-del]')) setSide(false) })
$('#newChat').addEventListener('click', () => setSide(false))
$('#drawerClose').onclick = closeDrawer
// swipe the chats panel back to the left to close it
{
  const side = $('#side')
  let sx = 0, sy = 0, dx = 0, on = false
  side.addEventListener('touchstart', e => { if (!document.body.classList.contains('side-open') || drag) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; on = false }, { passive: true })
  side.addEventListener('touchmove', e => {
    if (drag?.on || !document.body.classList.contains('side-open')) return
    const mx = e.touches[0].clientX - sx, my = e.touches[0].clientY - sy
    if (!on && mx < -10 && Math.abs(mx) > Math.abs(my) * 1.5) { on = true; side.classList.add('swiping') }
    if (on) { dx = Math.min(0, mx); side.style.transform = `translateX(${dx}px)` }
  }, { passive: true })
  side.addEventListener('touchend', () => {
    if (!on) return
    side.classList.remove('swiping'); side.style.transform = ''
    if (dx < -side.offsetWidth * 0.28) setSide(false)
    on = false
  })
}
if (PHONE) $('#phoneBtn').onclick = () => PHONE.connection()
if (REMOTE) {
  const b = $('#empty [data-start="snip"]')
  b.innerHTML = `${icon('image')}<span><b>send a photo</b><small>the problem, a slide, your notes. camera or gallery</small></span>`
  $('#input').placeholder = 'ask anything, or attach a photo'
  $('#empty p').textContent = "snap a homework problem, a slide, a diagram, whatever's kicking your ass. i'll explain it and point at the exact bits."
}
// shared into lilith from another app on the phone: screenshots, photos, PDFs, links. They start a fresh chat
window.lilithTakeShared = async () => {
  const raw = PHONE?.takeShared?.()
  if (!raw) return
  const { files = [], text = '' } = JSON.parse(raw)
  if (vars.gen) stop()
  newChat(); setSide(false); closeDrawer()
  for (const f of files) {
    const bin = Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))
    await addFile(new File([bin], f.name, { type: f.type }))
  }
  input.value = text.trim(); autosize() // a fresh chat: nothing left over from before
  say(files.length ? pick(['ooh, you brought me something. what do you want to know? ◇', 'got it. ask away ◇', `${files.length > 1 ? `${files.length} things` : 'a delivery'}. what am i looking at? ◇`])
    : /^https?:\/\//.test(text.trim()) ? 'a link? ask about it, or just hit send ⌕' : 'what about it? ✎')
}

// the Android back button: close the topmost thing; false when there's nothing left to close
window.lilithBack = () => {
  const dlg = document.querySelector('dialog[open]')
  if (dlg) { dlg.close(); return true }
  if (!$('#lightbox').hidden) { $('#lightbox').hidden = true; return true }
  if (!$('#searchView').hidden) { if (!$('#svReader').hidden) { $('#svReader').hidden = true; $('#svResults').hidden = false } else closeSearch(); return true }
  if (!$('#mapView').hidden) { closeMap(); return true }
  if (!$('#ctxMenu').hidden) { $('#ctxMenu').hidden = true; return true }
  if (!selMenu.hidden || !$('#modelMenu').hidden) { selMenu.hidden = true; $('#modelMenu').hidden = true; return true }
  if (document.body.classList.contains('side-open')) { setSide(false); return true }
  if (!$('#noteView').hidden && !$('#drawer').hidden) { $('#noteView').hidden = true; return true }
  if (!$('#drawer').hidden) { $('#drawerClose').click(); return true }
  return false
}
