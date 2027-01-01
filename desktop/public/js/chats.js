// chats
import { vars, $, S, askText, confirmIt, esc, getJ, icon, newId, putJ, toast, touch } from './index.js'

export const blankChat = () => ({ id: newId(), title: '', model: S.settings.model, created: Date.now(), messages: [], imgCount: 0, claude: null })
let saveT = 0
export function saveChat(now = false) {
  if (!vars.chat || !vars.chat.messages.length) return
  clearTimeout(saveT)
  const go = () => {
    const c = { ...vars.chat, messages: vars.chat.messages.map(({ thinkOpen, ...m }) => m) }
    putJ(`/api/chats/${vars.chat.id}`, c).then(refreshChats).catch(e => toast(`couldn't save the chat: ${e.message}`, true))
  }
  now ? go() : (saveT = setTimeout(go, 400))
}
export async function refreshChats() { S.chats = await getJ('/api/chats'); drawChats() }
// folders and your own order: { folders: [{ id, name, open, chats: [ids] }], order: [ids of loose chats, top first] }
export let org = { folders: [], order: [] }
export async function loadOrg() { try { const o = await getJ('/api/folders'); if (o && !Array.isArray(o)) org = { folders: o.folders || [], order: o.order || [] } } catch {} }
export const saveOrg = () => putJ('/api/folders', org).catch(e => toast(e.message, true))
const chatRow = c => `<button class="chatItem${vars.chat?.id === c.id ? ' on' : ''}" data-id="${c.id}"><span class="t">${esc(c.title)}</span><span class="x" data-del="${c.id}" title="delete" aria-label="delete chat">${icon('x')}</span></button>`
const dayOf = t => { const d = new Date(t), now = new Date(), diff = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5); return diff === 0 ? 'today' : diff === 1 ? 'yesterday' : diff < 7 ? 'this week' : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) }
// the loose chats as shown: new ones (not placed yet) on top by date, then the ones you've arranged
export function looseOrder() {
  const inFolder = new Set(org.folders.flatMap(f => f.chats)), have = new Set(S.chats.map(c => c.id)), placed = new Set(org.order)
  return [...S.chats.filter(c => !inFolder.has(c.id) && !placed.has(c.id)).map(c => c.id), ...org.order.filter(id => have.has(id) && !inFolder.has(id))]
}
export function drawChats() {
  const q = $('#chatSearch').value.trim().toLowerCase()
  const byId = new Map(S.chats.map(c => [c.id, c]))
  const byDay = cs => { let last = '', h = ''; for (const c of cs) { const d = dayOf(c.updated); if (d !== last) { h += `<div class="day">${d}</div>`; last = d } h += chatRow(c) } return h }
  if (q) { $('#chatList').innerHTML = byDay(S.chats.filter(c => c.title.toLowerCase().includes(q))) || '<div class="empty-note">nothing matches</div>'; return }
  let html = ''
  for (const f of org.folders) {
    const rows = f.chats.map(id => byId.get(id)).filter(Boolean)
    html += `<div class="folder${f.open ? ' open' : ''}" data-folder="${f.id}"><div class="fhead" data-fid="${f.id}" role="button" tabindex="0">${icon('chev', 'caret')}${icon('folder')}<span class="fname">${esc(f.name)}</span><span class="fcount">${rows.length || ''}</span><span class="fmore" data-fmenu="${f.id}" title="folder options" aria-label="folder options">${icon('dots')}</span></div><div class="fbody"><div class="fin">${rows.map(chatRow).join('') || '<div class="fempty">drag chats here</div>'}</div></div></div>`
  }
  const loose = looseOrder().map(id => byId.get(id))
  if (org.order.length) html += (org.folders.length && loose.length ? '<div class="day">chats</div>' : '') + loose.map(chatRow).join('')
  else html += byDay(loose)
  $('#chatList').innerHTML = html || '<div class="empty-note">no chats yet</div>'
}
// re-render the list and glide everything from where it was to where it is now
export function flipChats(change) {
  const list = $('#chatList'), key = el => el.dataset.id || 'f' + el.dataset.fid, before = new Map()
  for (const el of list.querySelectorAll('[data-id], .fhead')) before.set(key(el), el.getBoundingClientRect().top)
  change(); drawChats()
  for (const el of list.querySelectorAll('[data-id], .fhead')) {
    const was = before.get(key(el))
    if (was == null) { el.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.16,1,.3,1)' }); continue }
    const dy = was - el.getBoundingClientRect().top
    if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.16,1,.3,1)' })
  }
}
export function takeOut(id) {
  for (const f of org.folders) f.chats = f.chats.filter(x => x !== id)
  org.order = org.order.filter(x => x !== id)
}
async function newFolder() {
  const name = await askText('new folder', { help: touch ? 'long-press a chat, then drag it onto the folder.' : 'drag chats onto it to file them.' })
  if (!name) return
  flipChats(() => org.folders.unshift({ id: newId(), name: name.slice(0, 60), open: true, chats: [] }))
  saveOrg()
}
$('#newFolder').onclick = newFolder
export function folderMenu(fid, at) {
  const f = org.folders.find(f => f.id === fid); if (!f) return
  const m = $('#ctxMenu')
  m.innerHTML = `<button data-fa="rename">${icon('edit')} rename</button><button data-fa="delete" class="del">${icon('x')} delete folder <small>keeps the chats</small></button>`
  m.hidden = false
  const r = at.getBoundingClientRect()
  m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + 'px'
  m.style.top = Math.min(innerHeight - m.offsetHeight - 8, r.bottom + 4) + 'px'
  m.onclick = async e => {
    const a = e.target.closest('[data-fa]')?.dataset.fa; if (!a) return
    m.hidden = true
    if (a === 'rename') { const n = await askText('rename folder', { value: f.name }); if (n) { f.name = n.slice(0, 60); drawChats(); saveOrg() } }
    if (a === 'delete') {
      if (!await confirmIt(`delete "${f.name}"?`, { help: 'the folder goes; its chats move back to the list.', yes: 'delete folder' })) return
      flipChats(() => { if (org.order.length) org.order.unshift(...f.chats); org.folders.splice(org.folders.indexOf(f), 1) })
      saveOrg()
    }
  }
}
addEventListener('pointerdown', e => { if (!e.target.closest('#ctxMenu')) $('#ctxMenu').hidden = true })
