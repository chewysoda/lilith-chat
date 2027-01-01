// the log
import { vars, $, $$, editFrom, esc, hydrate, icon, lightbox, makeCards, openDrawer, renderMd, retry, saveNote, shortModel, speak, toast } from './index.js'

export const log = $('#log')
const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80
const toBottom = () => { log.scrollTop = log.scrollHeight }
function stepIcon(s) { return icon(s.status === 'running' ? 'spin' : s.status === 'error' ? 'x' : { web_search: 'search', fetch_url: 'link', image_search: 'image', read: 'eye', search_sources: 'book', read_file: 'eye', list_files: 'tree', file_graph: 'tree', search_code: 'search', run_command: 'code', remember: 'book' }[s.name] || 'file') }
function stepText(s) { return ({ web_search: 'searched', fetch_url: 'read', image_search: 'pictures of', read: 'looked at', search_sources: 'your sources:', read_file: 'read', write_file: 'wrote', edit_file: 'edited', list_files: 'listed', search_code: 'searched code for', file_graph: 'traced', run_command: 'ran', remember: 'noted' }[s.name] || s.name) }
function msgHtml(m, i) {
  if (m.role === 'note') return `<div class="msg note${m.error ? ' err' : ''}">${esc(m.content)}</div>`
  if (m.role === 'user') {
    const thumbs = (m.images || []).map(im => `<div class="thumb" data-src="/img/${esc(im.id)}" data-cap="${esc(im.label + (im.note ? ' · ' + im.note : ''))}"><img src="/img/${esc(im.id)}" alt=""><span class="lbl">${esc(im.label)}</span></div>`).join('')
    const files = (m.files || []).map(f => `<span class="fileTag">${icon('file')}${esc(f.name)}${f.pages ? ` · ${f.pages} pages` : ''}</span>`).join('')
    return `<div class="msg user" data-i="${i}"><div class="who"><span class="name">you</span></div>${thumbs ? `<div class="thumbs">${thumbs}</div>` : ''}${files ? `<div>${files}</div>` : ''}${m.content ? `<div class="body">${esc(m.content)}</div>` : ''}
      <div class="tools"><button data-act="edit">edit</button><button data-act="copy">copy</button></div></div>`
  }
  return `<div class="msg assistant" data-i="${i}">${assistantInner(m)}</div>`
}
function assistantInner(m) {
  const st = m.stats
  const speed = st?.eval_count && st.eval_duration ? `${(st.eval_count / (st.eval_duration / 1e9)).toFixed(1)} tok/s · ` : ''
  const meta = m.ms ? `${speed}${(m.ms / 1000).toFixed(1)}s` : ''
  const think = m.thinking ? `<details class="think"${m.thinkOpen ? ' open' : ''}><summary>${m.thinkMs ? `thought for ${(m.thinkMs / 1000).toFixed(0)}s` : vars.gen?.msg === m ? 'thinking…' : 'thoughts'}</summary><div class="tt">${esc(m.thinking)}</div></details>` : ''
  const steps = (m.steps || []).length ? `<div class="steps">${m.steps.map(s => `<div class="step ${s.status}"><span class="ic">${stepIcon(s)}</span><span>${stepText(s)}</span><span class="arg">${esc(s.arg)}</span><span class="inf">${esc(s.info || '')}</span></div>`).join('')}</div>` : ''
  const live = vars.gen?.msg === m
  const body = m.content ? `<div class="body md${live ? ' cursor' : ''}">${renderMd(m.content)}</div>` : live && !m.thinking ? `<div class="waiting">${esc(vars.gen.phase === 'tool' ? 'looking things up…' : 'thinking…')}</div>` : ''
  const err = m.error ? `<div class="err">✗ ${esc(m.error)}</div>` : m.stopped ? `<div class="err" style="color:var(--mute)">■ stopped</div>` : ''
  const changed = m.changed?.length ? `<div class="changed">${icon('code')}changed ${m.changed.slice(0, 20).map(f => `<code>${esc(f)}</code>`).join('')}${m.changed.length > 20 ? ` +${m.changed.length - 20}` : ''}</div>` : ''
  const tools = live ? '' : `<div class="tools"><button data-act="copy">copy</button><button data-act="retry">retry</button><button data-act="speak">read aloud</button><button data-act="note">save as note</button><button data-act="cards">flashcards from this</button></div>`
  return `<div class="who"><span class="name">✦ ${esc(shortModel(m.model))}${m.code ? ' · code' : ''}</span><span class="meta">${meta}</span></div>${think}${steps}${body}${changed}${err}${tools}`
}
export function renderLog() {
  $('#empty').hidden = !!vars.chat?.messages.length
  $$('.msg', log).forEach(e => e.remove())
  if (!vars.chat) return
  log.insertAdjacentHTML('beforeend', vars.chat.messages.map(msgHtml).join(''))
  $$('.msg.assistant', log).forEach(hydrate)
  toBottom()
}
let raf = 0
export function renderLive() {
  if (raf) return
  raf = requestAnimationFrame(() => {
    raf = 0
    if (!vars.gen) return
    const el = log.querySelector(`.msg[data-i="${vars.chat.messages.indexOf(vars.gen.msg)}"]`)
    if (!el) return
    const stick = atBottom()
    const tt = el.querySelector('.think .tt'), keep = tt ? tt.scrollTop : 0
    el.innerHTML = assistantInner(vars.gen.msg)
    const tt2 = el.querySelector('.think .tt'); if (tt2) tt2.scrollTop = vars.gen.phase === 'think' ? tt2.scrollHeight : keep
    el.querySelector('.think')?.addEventListener('toggle', e => { vars.gen && (vars.gen.msg.thinkOpen = e.target.open) })
    hydrate(el)
    if (stick) toBottom()
  })
}
log.addEventListener('click', e => {
  const th = e.target.closest('.thumb')
  if (th) return lightbox(th.dataset.src, th.dataset.cap)
  const b = e.target.closest('[data-act]')
  if (!b) return
  const i = +b.closest('.msg').dataset.i, m = vars.chat.messages[i]
  const act = b.dataset.act
  if (act === 'copy') { navigator.clipboard.writeText(m.content || ''); toast('copied') }
  if (act === 'retry') retry(i)
  if (act === 'edit') editFrom(i)
  if (act === 'note') { saveNote({ title: (vars.chat.title || 'note').slice(0, 60), markdown: m.content, chat: vars.chat.id }); openDrawer('notes') }
  if (act === 'cards') makeCards({ source: m.content })
  if (act === 'speak') speak(m.content, b)
})
log.addEventListener('toggle', e => { const d = e.target; if (d.classList?.contains('think')) { const i = +d.closest('.msg').dataset.i; if (vars.chat.messages[i]) vars.chat.messages[i].thinkOpen = d.open } }, true)
