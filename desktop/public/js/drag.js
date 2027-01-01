// drag a chat (or a folder) to move it: mouse drag, or long-press on a phone
import {
  vars, $, S, blankChat, confirmIt, drawChats, drawChips, flipChats, folderMenu, getJ, looseOrder, org, refreshChats, renderLog, saveOrg, say,
  setModel, stop, takeOut, toast,
} from './index.js'

export let drag = null, dropClick = false
const chatList = $('#chatList')
chatList.addEventListener('contextmenu', e => { if (e.target.closest('.chatItem, .fhead')) e.preventDefault() })
chatList.addEventListener('pointerdown', e => {
  const it = e.target.closest('.chatItem, .fhead')
  if (!it || e.button > 0 || e.target.closest('[data-del], [data-fmenu]') || $('#chatSearch').value.trim()) return
  const mouse = e.pointerType === 'mouse'
  drag = { it, x: e.clientX, y: e.clientY, mouse, on: false, timer: mouse ? 0 : setTimeout(startDrag, 380) }
})
function startDrag() {
  if (!drag || drag.on) return
  const { it } = drag, r = it.getBoundingClientRect()
  Object.assign(drag, { on: true, left: r.left, top: r.top, dx: drag.x - r.left, dy: drag.y - r.top, kind: it.classList.contains('fhead') ? 'folder' : 'chat' })
  drag.ghost = it.cloneNode(true)
  drag.ghost.classList.add('drag-ghost')
  Object.assign(drag.ghost.style, { width: r.width + 'px', left: r.left + 'px', top: r.top + 'px' })
  document.body.append(drag.ghost)
  it.classList.add('dragging'); document.body.classList.add('dragging-chat')
  navigator.vibrate?.(12)
  getSelection().removeAllRanges()
}
const clearMarks = () => { for (const el of chatList.querySelectorAll('.drop-before, .drop-after, .drop-into')) el.classList.remove('drop-before', 'drop-after', 'drop-into') }
function moveDrag(x, y) {
  drag.x = x; drag.y = y
  drag.ghost.style.transform = `translate(${x - drag.dx - drag.left}px, ${y - drag.dy - drag.top}px) scale(1.03)`
  clearMarks()
  const lr = chatList.getBoundingClientRect()
  drag.scroll = y < lr.top + 44 ? -1 : y > lr.bottom - 44 ? 1 : 0
  if (drag.scroll && !drag.raf) {
    const step = () => { if (!drag?.scroll) { if (drag) drag.raf = 0; return } chatList.scrollTop += drag.scroll * 7; drag.raf = requestAnimationFrame(step) }
    drag.raf = requestAnimationFrame(step)
  }
  drag.target = null
  const el = document.elementFromPoint(x, y)
  if (!el || !chatList.contains(el)) return
  if (drag.kind === 'folder') {
    const h = el.closest('.folder')?.querySelector('.fhead')
    if (!h || h === drag.it) return
    const r = h.getBoundingClientRect(), after = y > r.top + r.height / 2
    h.classList.add(after ? 'drop-after' : 'drop-before'); drag.target = { folder: h.dataset.fid, after }
    return
  }
  const head = el.closest('.fhead'), empty = el.closest('.fempty')
  if (head || empty) { const h = head || empty.closest('.folder').querySelector('.fhead'); h.classList.add('drop-into'); drag.target = { into: h.dataset.fid }; return }
  // over a row, a label or a gap: the nearest chat decides, so a drop never lands somewhere surprising
  let row = el.closest('.chatItem'), best = Infinity
  if (!row) for (const r of chatList.querySelectorAll('.chatItem')) {
    if (r === drag.it || r.closest('.folder:not(.open)')) continue
    const b = r.getBoundingClientRect(), d = Math.abs(y - (b.top + b.height / 2))
    if (d < best) { best = d; row = r }
  }
  if (!row || row === drag.it) return
  const r = row.getBoundingClientRect(), after = y > r.top + r.height / 2
  row.classList.add(after ? 'drop-after' : 'drop-before'); drag.target = { id: row.dataset.id, after }
}
function endDrag(drop) {
  clearTimeout(drag.timer)
  const d = drag
  drag = null
  if (!d.on) return
  cancelAnimationFrame(d.raf); clearMarks()
  d.ghost.remove(); d.it.classList.remove('dragging'); document.body.classList.remove('dragging-chat')
  dropClick = true; setTimeout(() => { dropClick = false }, 0) // the click that ends a drag isn't a tap on the chat
  const t = d.target
  if (!drop || !t) return
  if (d.kind === 'folder') {
    const f = org.folders.find(f => f.id === d.it.dataset.fid)
    flipChats(() => { org.folders.splice(org.folders.indexOf(f), 1); const i = org.folders.findIndex(g => g.id === t.folder); org.folders.splice(i + (t.after ? 1 : 0), 0, f) })
  } else {
    const id = d.it.dataset.id
    flipChats(() => {
      if (!org.order.length) org.order = looseOrder() // the first rearrange keeps everything else where it was
      takeOut(id)
      if (t.into) { const f = org.folders.find(f => f.id === t.into); f.chats.unshift(id); f.open = true }
      else { const f = org.folders.find(f => f.chats.includes(t.id)), list = f ? f.chats : org.order; list.splice(list.indexOf(t.id) + (t.after ? 1 : 0), 0, id) }
    })
    if (t.into) say(`filed under ${org.folders.find(f => f.id === t.into).name}. look at you, organised ✧`)
  }
  saveOrg()
}
addEventListener('pointermove', e => {
  if (!drag) return
  if (!drag.on) {
    const far = Math.hypot(e.clientX - drag.x, e.clientY - drag.y)
    if (!drag.mouse) { if (far > 8) { clearTimeout(drag.timer); drag = null } return } // moved before the long-press: it's a scroll
    if (far < 5) return
    startDrag()
  }
  moveDrag(e.clientX, e.clientY)
})
addEventListener('touchmove', e => { if (drag?.on) e.preventDefault() }, { passive: false })
addEventListener('pointerup', () => { if (drag) endDrag(true) })
addEventListener('pointercancel', () => { if (drag) endDrag(false) })
$('#chatList').addEventListener('click', async e => {
  const del = e.target.closest('[data-del]')
  if (del) {
    e.stopPropagation()
    if (!await confirmIt('delete this chat?', { help: `"${S.chats.find(c => c.id === del.dataset.del)?.title || 'this chat'}" goes for good, on every device.` })) return
    await getJ(`/api/chats/${del.dataset.del}`, { method: 'DELETE' })
    if (vars.chat?.id === del.dataset.del) newChat()
    takeOut(del.dataset.del); saveOrg()
    return refreshChats()
  }
  if (dropClick) return
  const more = e.target.closest('[data-fmenu]')
  if (more) return folderMenu(more.dataset.fmenu, more)
  const h = e.target.closest('.fhead')
  if (h) { const f = org.folders.find(f => f.id === h.dataset.fid); f.open = !f.open; h.parentElement.classList.toggle('open', f.open); return saveOrg() }
  const b = e.target.closest('.chatItem')
  if (b) openChat(b.dataset.id)
})
$('#chatSearch').addEventListener('input', drawChats)
export async function openChat(id) {
  if (vars.gen) stop()
  try { vars.chat = await getJ(`/api/chats/${id}`) } catch (e) { return toast(e.message, true) }
  vars.chat.messages ||= []
  if (vars.chat.model && S.models.some(m => m.name === vars.chat.model)) setModel(vars.chat.model, false)
  renderLog(); drawChats(); $('#input').focus()
}
export function newChat() {
  if (vars.gen) stop()
  vars.chat = blankChat(); vars.pending = []; drawChips(); renderLog(); drawChats(); $('#input').focus()
}
$('#newChat').onclick = newChat
