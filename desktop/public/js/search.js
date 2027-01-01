// direct search: the web, pictures, and your own stuff
import {
  vars, $, $$, HER, TEXT_MAX, addImageBlob, closeMap, drawChips, esc, getJ, icon, kfmt, lightbox, makeCards, makeMap, maps, openChat, openDrawer,
  openMap, pick, proxied, saveNote, say, send, task, toast, viewNote,
} from './index.js'

const sv = { kind: 'web', results: [], i: -1, ctrl: null, page: null, ran: '', engine: '' }
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } }
const hostPathOf = u => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, '') } catch { return u } }
const svQ = () => $('#svInput').value.trim()
export function openSearch(q = '', kind = '') {
  if (kind) sv.kind = kind
  $('#searchView').hidden = false
  $('#svReader').hidden = true; $('#svResults').hidden = false
  if (q) $('#svInput').value = q
  drawKinds(); drawActs()
  $('#svInput').focus(); $('#svInput').select()
  if (q) runSearch()
  else if (!sv.results.length) drawResults()
}
export function closeSearch() { sv.ctrl?.abort(); $('#searchView').hidden = true }
function drawKinds() {
  for (const b of $$('#svKinds button')) b.classList.toggle('on', b.dataset.k === sv.kind)
  $('#svInput').placeholder = { web: 'search the web…', images: 'search for pictures and diagrams…', local: 'search your chats, notes, flashcards and mind maps…' }[sv.kind]
}
function drawActs() {
  const q = svQ()
  $('#svActs').innerHTML = q ? `<button data-x="ask" class="primary" title="Ctrl Enter">${icon('send')} ask lilith</button><button data-x="map">${icon('tree')} researched mind map</button><button data-x="cards">${icon('quiz')} flashcards</button><button data-x="notes">${icon('file')} notes</button><span class="sv-q-echo">“${esc(q.slice(0, 80))}”</span>` : ''
}
$('#svKinds').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; sv.kind = b.dataset.k; drawKinds(); $('#svInput').focus(); if (svQ()) runSearch(); else drawResults() }
let svT = 0
$('#svInput').addEventListener('input', () => { drawActs(); if (sv.kind === 'local') { clearTimeout(svT); svT = setTimeout(runSearch, 160) } })
$('#svInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); return svAct('ask') }
  if (e.key === 'Enter') { e.preventDefault(); if (sv.ran === sv.kind + '\n' + svQ() && sv.results.length) return openResult(Math.max(0, sv.i)); return runSearch() }
  if (e.key === 'Tab') {
    e.preventDefault()
    const ks = ['web', 'images', 'local']
    sv.kind = ks[(ks.indexOf(sv.kind) + (e.shiftKey ? 2 : 1)) % 3]; drawKinds()
    if (svQ()) runSearch(); else drawResults()
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    if (!sv.results.length) return
    const step = sv.kind === 'images' ? 4 : 1
    sv.i = Math.max(0, Math.min(sv.results.length - 1, sv.i + (e.key === 'ArrowDown' ? step : -step)))
    for (const el of $$('#svResults [data-r]')) el.classList.toggle('cur', +el.dataset.r === sv.i)
    $(`#svResults [data-r="${sv.i}"]`)?.scrollIntoView({ block: 'nearest' })
  }
})
$('#svClose').onclick = closeSearch
$('#searchView').addEventListener('mousedown', e => { if (e.target.id === 'searchView') closeSearch() })
$('#searchBtn').onclick = () => openSearch(getSelection().toString().trim().slice(0, 200))
async function runSearch() {
  const q = svQ(), kind = sv.kind
  if (!q) return drawResults()
  sv.ctrl?.abort()
  const ctrl = sv.ctrl = new AbortController()
  $('#svReader').hidden = true; $('#svResults').hidden = false
  if (kind !== 'local') $('#svResults').innerHTML = `<div class="busy-note">${kind === 'images' ? 'finding pictures of' : 'searching the web for'} “${esc(q)}”…</div>`
  try {
    const j = await getJ(`/api/search?kind=${kind}&q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
    if (ctrl !== sv.ctrl) return
    sv.results = j.results || []; sv.i = -1; sv.ran = kind + '\n' + q; sv.engine = j.engine || ''
    drawResults()
  } catch (e) {
    if (e.name === 'AbortError' || ctrl !== sv.ctrl) return
    sv.results = []; sv.ran = ''
    $('#svResults').innerHTML = `<div class="empty-note err">${esc(e.message)}</div>`
  }
}
function markTerms(html, q) {
  const ws = (q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'+#.-]*/gu) || []).filter(w => w.length > 1).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return ws.length ? html.replace(new RegExp(`<[^>]*>|&#?\\w+;|(${ws.join('|')})`, 'gi'), (m, term) => term ? `<mark>${term}</mark>` : m) : html
}
const LOCAL_KIND = { chat: 'chat', note: 'note', card: 'flashcard', map: 'mind map' }
function drawResults() {
  const el = $('#svResults'), q = svQ(), rs = sv.results
  if (!q || sv.ran !== sv.kind + '\n' + q) {
    el.innerHTML = `<div class="sv-empty">${{
      web: 'type, then <kbd>Enter</kbd>. results come straight from the search engine: read a page right here, or hand it to lilith.',
      images: 'diagrams, figures, photos. click one to see it big, or add it to your message so the model can look at it.',
      local: 'everything you\'ve made in here: chats, notes, flashcards and mind map nodes. results show up as you type.' }[sv.kind]}</div>`
    return
  }
  if (!rs.length) { el.innerHTML = `<div class="empty-note">nothing for “${esc(q)}”${sv.kind === 'local' ? ' in your stuff. try the web (Tab)' : ''}</div>`; return }
  if (sv.kind === 'web') {
    el.innerHTML = `<div class="sv-meta">${rs.length} results · ${esc(sv.engine)}</div>` + rs.map((r, i) => !r.url
      ? `<div class="sv-r sv-answer" data-r="${i}"><div class="sv-t">${esc(r.title)}</div><div class="sv-s">${esc(r.snippet)}</div></div>`
      : `<div class="sv-r" data-r="${i}"><div class="sv-u"><img src="https://icons.duckduckgo.com/ip3/${esc(hostOf(r.url))}.ico" alt="" loading="lazy" referrerpolicy="no-referrer">${esc(hostPathOf(r.url).slice(0, 90))}${r.date ? ` · ${esc(r.date)}` : ''}</div>
        <div class="sv-t">${markTerms(esc(r.title), q)}</div><div class="sv-s">${markTerms(esc(r.snippet.slice(0, 320)), q)}</div>
        <div class="sv-ra"><button data-a="read">read here</button><button data-a="ask">ask about it</button><button data-a="map">map it</button><button data-a="open">open ${icon('link')}</button></div></div>`).join('')
  } else if (sv.kind === 'images') {
    el.innerHTML = `<div class="sv-meta">${rs.length} pictures · ${esc(sv.engine)}</div><div class="sv-grid">` + rs.map((r, i) => `<figure class="sv-img" data-r="${i}"><div class="sv-imgf"><img src="${proxied(r.image)}" alt="${esc(r.title)}" loading="lazy"></div><figcaption>${esc(r.title || hostOf(r.page))}</figcaption>
      <div class="sv-ra"><button data-a="add">add to message</button>${r.page ? `<button data-a="open">source ${icon('link')}</button>` : ''}</div></figure>`).join('') + '</div>'
  } else {
    el.innerHTML = rs.map((r, i) => `<div class="sv-r sv-local" data-r="${i}"><div class="sv-u"><span class="sv-kind k-${r.kind}">${LOCAL_KIND[r.kind]}</span>${esc(r.kind === 'card' ? r.deck : r.kind === 'map' ? r.map : r.date ? new Date(r.date).toLocaleDateString() : '')}</div>
      <div class="sv-t">${markTerms(esc(r.title), q)}</div>${r.snippet ? `<div class="sv-s">${markTerms(esc(r.snippet), q)}</div>` : ''}</div>`).join('')
  }
  for (const x of $$('[data-r]', el)) x.classList.toggle('cur', +x.dataset.r === sv.i)
}
$('#svResults').addEventListener('error', e => { if (e.target.tagName === 'IMG') { if (e.target.closest('.sv-img')) e.target.closest('.sv-img').remove(); else e.target.remove() } }, true)
$('#svResults').onclick = e => {
  const r = e.target.closest('[data-r]'); if (!r) return
  sv.i = +r.dataset.r
  openResult(sv.i, e.target.closest('[data-a]')?.dataset.a)
}
async function openResult(i, act) {
  const r = sv.results[i]; if (!r) return
  if (sv.kind === 'web') {
    if (!r.url) return
    act ||= 'read'
    if (act === 'open') return window.open(r.url, '_blank', 'noopener')
    if (act === 'read') return readPage(r)
    const p = await pageFor(r); if (!p) return
    if (act === 'ask') return askAboutPage(p)
    if (act === 'map') return pageTo('map', p)
  }
  if (sv.kind === 'images') {
    if (act === 'open') return window.open(r.page, '_blank', 'noopener')
    if (act === 'add') {
      try { const b = await (await fetch(proxied(r.image))).blob(); await addImageBlob(b, r.title.slice(0, 60)); toast('added to your message. ask away') } catch (e) { toast(`couldn't add it: ${e.message}`, true) }
      return
    }
    return lightbox(proxied(r.image), r.title || hostOf(r.page))
  }
  if (sv.kind === 'local') {
    closeSearch()
    if (r.kind === 'chat') {
      closeMap(); await openChat(r.id)
      if (r.at != null) { const m = $(`#log .msg[data-i="${r.at}"]`); if (m) { m.scrollIntoView({ block: 'center' }); m.classList.add('flash'); setTimeout(() => m.classList.remove('flash'), 1800) } }
      return
    }
    if (r.kind === 'note') { closeMap(); const n = vars.notes.find(x => x.id === r.id); return n ? viewNote(n) : toast('that note is gone', true) }
    if (r.kind === 'map') return openMap(maps.find(m => m.id === r.id), { select: r.path })
    if (r.kind === 'card') {
      closeMap(); openDrawer('cards')
      const d = vars.decks.find(x => (x.id || x.title) === r.id)
      toast(d ? `in "${d.title}": ${r.title}` : 'that deck is gone', !d)
    }
  }
}
// the reader: a page's text inside the app, and what to do with it
async function pageFor(r) {
  if (sv.page?.src === r.url) return sv.page
  try { toast(`reading ${hostOf(r.url)}…`); const p = await getJ('/api/read?url=' + encodeURIComponent(r.url)); return (sv.page = { ...p, title: p.title || r.title, src: r.url }) }
  catch (e) { toast(`couldn't read it: ${e.message}`, true); return null }
}
async function readPage(r) {
  const el = $('#svReader')
  el.hidden = false; $('#svResults').hidden = true
  el.innerHTML = `<div class="sv-rbar"><button data-p="back">‹ results</button></div><div class="busy-note">reading ${esc(hostOf(r.url))}…</div>`
  let p
  try { p = sv.page?.src === r.url ? sv.page : (sv.page = { ...(await getJ('/api/read?url=' + encodeURIComponent(r.url))), src: r.url }); p.title ||= r.title }
  catch (e) { el.innerHTML = `<div class="sv-rbar"><button data-p="back">‹ results</button><span class="grow"></span><button data-p="open">open in browser ${icon('link')}</button></div><div class="empty-note err">couldn't read it here: ${esc(e.message)}</div>`; sv.page = { src: r.url, url: r.url, failed: true }; return }
  const paras = p.text.split(/\n+/).map(s => s.trim()).filter(s => /[\p{L}\p{N}]{2}/u.test(s))
  el.innerHTML = `<div class="sv-rbar"><button data-p="back">‹ results</button><span class="grow"></span><button data-p="ask" class="primary">ask about this page</button><button data-p="map">mind map</button><button data-p="cards">flashcards</button><button data-p="notes">notes</button><button data-p="open">open ${icon('link')}</button></div>
    <h3 class="sv-rt">${esc(p.title)}</h3><div class="sv-ru">${esc(p.url)} · ${kfmt(p.length)} chars${p.length > p.text.length ? ' (showing the start)' : ''}</div>
    <article class="sv-text">${paras.map(s => `<p>${markTerms(esc(s), svQ())}</p>`).join('')}</article>`
  el.scrollTop = 0
}
$('#svReader').onclick = e => {
  const b = e.target.closest('[data-p]'); if (!b) return
  const a = b.dataset.p, p = sv.page
  if (a === 'back') { $('#svReader').hidden = true; $('#svResults').hidden = false; return $('#svInput').focus() }
  if (a === 'open') return window.open(p.url, '_blank', 'noopener')
  if (a === 'ask') return askAboutPage(p)
  pageTo(a, p)
}
const pageText = p => `${p.title}\n${p.url}\n\n${p.text}`
function askAboutPage(p) {
  if (vars.gen) return toast('still answering. esc stops it')
  const text = p.text.slice(0, TEXT_MAX())
  vars.pending.push({ kind: 'file', name: hostPathOf(p.url).slice(0, 60), text, cut: p.text.length > text.length }); drawChips()
  const q = svQ()
  closeSearch(); closeMap()
  send(q ? `Using the attached page ("${p.title}"): ${q}` : `Go through the attached page ("${p.title}"): what are its key points, and what should I take away from it?`)
}
async function pageTo(what, p) {
  closeSearch()
  if (what === 'map') { closeMap(); return makeMap({ topic: '', source: pageText(p), web: false }) }
  if (what === 'cards') return makeCards({ source: pageText(p) })
  if (what === 'notes') {
    openDrawer('notes')
    try { const r = await task('notes', { source: pageText(p) }, $('#noteView')); saveNote({ title: r.title || p.title, markdown: `${String(r.markdown || '')}\n\n*source: [${p.title}](${p.url})*` }); say(pick(HER.notes)) }
    catch (e) { toast(e.message, true) }
  }
}
// the buttons over the results: send the query on to lilith or the study tools
function svAct(x) {
  const q = svQ(); if (!q) return
  if (x === 'ask') { if (vars.gen) return toast('still answering. esc stops it'); closeSearch(); closeMap(); return send(q) }
  closeSearch(); closeMap()
  if (x === 'map') return makeMap({ topic: q, web: true })
  if (x === 'cards') return makeCards({ topic: q })
  if (x === 'notes') {
    openDrawer('notes')
    task('notes', { topic: q }, $('#noteView')).then(r => { saveNote({ title: r.title || q, markdown: String(r.markdown || '') }); say(pick(HER.notes)) }).catch(e => toast(e.message, true))
  }
}
$('#svActs').onclick = e => { const b = e.target.closest('[data-x]'); if (b) svAct(b.dataset.x) }
