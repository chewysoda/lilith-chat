// done studying: recap + study pack PDF
import {
  vars, $, $$, S, chatSource, download, drawMaps, drawNotes, esc, fileName, getJ, labelMap, layoutMap, mapOutline, mapSvg, maps, newId, picCache,
  picFigure, postJ, proxied, renderMd, saveMaps, saveNotes, say, setMood, settleWeb, shortModel, toast,
} from './index.js'

const linked = () => ({
  notes: vars.notes.filter(n => n.chat && n.chat === vars.chat?.id),
  decks: vars.decks.filter(d => d.chat && d.chat === vars.chat?.id),
  map: maps.find(m => m.chat && m.chat === vars.chat?.id),
  quizzes: vars.chat?.quizzes || [],
})
function sessionStats() {
  const ms = vars.chat.messages.filter(m => m.time)
  const mins = ms.length > 1 ? Math.max(1, Math.round((ms.at(-1).time + (ms.at(-1).ms || 0) - ms[0].time) / 60000)) : 0
  const L = linked()
  return {
    mins, asked: vars.chat.messages.filter(m => m.role === 'user').length,
    snips: vars.chat.messages.reduce((a, m) => a + (m.images?.length || 0), 0),
    cards: L.decks.reduce((a, d) => a + d.cards.length, 0),
    quiz: L.quizzes.length ? `${L.quizzes.reduce((a, q) => a + q.right, 0)}/${L.quizzes.reduce((a, q) => a + q.n, 0)}` : '–',
  }
}
export function openDone() {
  if (!vars.chat?.messages.some(m => m.role === 'assistant' && m.content)) return toast('nothing to wrap up yet. study something first')
  const st = sessionStats(), L = linked()
  $('#doneStats').innerHTML = [[st.mins ? `${st.mins}m` : '–', 'studied'], [st.asked, 'questions'], [st.snips, 'snips'], [st.quiz, 'quiz score']]
    .map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join('')
  $('#xMapInfo').textContent = L.map ? `(${L.map.title})` : "(none yet: i'll make one)"
  $('#xNotesInfo').textContent = L.notes.length ? `(${L.notes.length})` : "(none yet: i'll write them)"
  $('#xCardsInfo').textContent = L.decks.length ? `(${st.cards} cards)` : '(none from this chat)'
  $('#xCards').disabled = !L.decks.length; $('#xCards').checked = !!L.decks.length
  $('#xQuizInfo').textContent = L.quizzes.length ? `(${L.quizzes.length} taken)` : '(none taken)'
  $('#xQuiz').disabled = !L.quizzes.length; $('#xQuiz').checked = !!L.quizzes.length
  $('#doneBusy').innerHTML = ''; $('#doneGo').disabled = false
  $('#doneDlg').showModal()
  say("done already? fine. let's pack up what you learned ✓")
}
$('#doneBtn').onclick = openDone
$('#doneGo').onclick = e => { e.preventDefault(); exportPack() }

const PRINT_CSS = `
@page { size: A4; }
@font-face { font-family: "Cormorant"; src: url(/vendor/fonts/cormorant-600-italic.woff2) format("woff2"); font-weight: 600; font-style: italic; }
@font-face { font-family: "Cormorant"; src: url(/vendor/fonts/cormorant-700-normal.woff2) format("woff2"); font-weight: 700; font-style: normal; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 11pt/1.55 "Segoe UI", system-ui, sans-serif; color: #1d1424; margin: 0; }
h1, h2, h3 { font-family: Cormorant, Georgia, serif; color: #12091a; line-height: 1.15; break-after: avoid; text-wrap: balance; }
.cover { border-bottom: 3px solid #e8336f; padding-bottom: 14px; margin-bottom: 18px; }
.cover h1 { font-size: 34pt; font-style: italic; font-weight: 600; margin: 0 0 6px; letter-spacing: -0.01em; }
.cover .sub { color: #6b5d75; font-size: 10pt; }
.statrow { display: flex; gap: 10px; margin-top: 14px; }
.statrow div { flex: 1; border: 1px solid #e6dcea; border-radius: 8px; padding: 6px 10px; }
.statrow b { display: block; font: 700 18pt Cormorant, Georgia, serif; font-variant-numeric: lining-nums tabular-nums; }
.statrow span { font-size: 8pt; color: #6b5d75; font-variant: all-small-caps; letter-spacing: .04em; }
section { margin-bottom: 18px; }
section.page { break-before: page; }
header.cover + section.page { break-before: auto; }
section > h2 { font-size: 21pt; border-bottom: 1px solid #eadfee; padding-bottom: 4px; margin: 0 0 10px; }
section > h2::before { content: "† "; color: #e8336f; font-weight: normal; }
.md p { margin: 0 0 .7em; } .md ul, .md ol { margin: 0 0 .7em; padding-left: 1.3em; } .md li::marker { color: #e8336f; }
.md h1 { font-size: 15pt; } .md h2 { font-size: 13pt; } .md h3 { font-size: 11.5pt; }
.md code { font: 9pt Consolas, monospace; background: #f4eef7; padding: 1px 4px; border-radius: 4px; color: #5b2a86; }
.md pre { background: #f8f4fa; border: 1px solid #eadfee; border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; break-inside: avoid; }
.md pre code { background: none; padding: 0; color: #2a2030; }
.md pre .head { display: none; }
.md blockquote { margin: 0 0 .7em; padding: 6px 12px; color: #4f4258; background: #faf6fb; border-radius: 6px; font-style: italic; }
.md table, table.grid { border-collapse: collapse; margin: 0 0 .8em; font-size: 10pt; width: 100%; }
.md th, .md td, table.grid th, table.grid td { border: 1px solid #e3d8e8; padding: 4px 8px; text-align: left; vertical-align: top; }
.md th, table.grid th { background: #f6f0f8; }
table.grid tr { break-inside: avoid; }
.md a { color: #0e7490; text-decoration: none; }
.md img { max-width: 100%; }
.hljs-keyword, .hljs-built_in { color: #c0265b; } .hljs-string { color: #08795a; } .hljs-number, .hljs-literal { color: #a15c00; } .hljs-comment { color: #8a7b96; font-style: italic; } .hljs-title, .hljs-function { color: #5b2a86; }
figure { margin: .4em 0 .9em; break-inside: avoid; }
figcaption { font-size: 9pt; color: #6b5d75; margin-top: 3px; }
figcaption .lb { font-family: monospace; color: #e8336f; margin-right: 5px; }
figcaption a { display: none; }
.snip .crop { background-repeat: no-repeat; border-radius: 6px; border: 1.5px solid #e8336f; max-width: 100%; background-color: #fff; }
.mark .wrap { position: relative; display: inline-block; max-width: 100%; line-height: 0; overflow: hidden; border-radius: 6px; }
.mark img { max-width: 100%; max-height: 330px; }
.box { position: absolute; border: 2.5px solid #e8336f; border-radius: 8px; box-shadow: 0 0 0 9999px rgba(0,0,0,.35); }
.pic .frame img { max-width: 100%; max-height: 320px; display: block; }
.pic .nav, .bad-ref { display: none; }
.md { display: flow-root; }
.md h1, .md h2, .md h3, .md hr, .md pre, .md table, .gallery, .pic:not(.side) { clear: both; }
.pic.side { float: right; width: 40%; margin: .2em 0 .6em 1em; }
.pic.side .frame img { width: 100%; max-height: 200px; object-fit: cover; }
.gallery .tiles { display: grid; grid-template-columns: repeat(var(--n, 3), 1fr); gap: 4px; height: 150px; border-radius: 6px; overflow: hidden; }
.gallery .tiles img { width: 100%; height: 100%; object-fit: cover; display: block; }
.turn { margin-bottom: 12px; break-inside: auto; }
.turn .who { font-size: 8.5pt; font-weight: 600; color: #c0265b; font-variant: all-small-caps; letter-spacing: .05em; margin-bottom: 2px; }
.turn.user .who { color: #7c5cc4; }
.turn.user .q { background: #f6f0f8; border-radius: 8px; padding: 6px 10px; white-space: pre-wrap; }
.thumbs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.thumbs figure { margin: 0; } .thumbs img { max-height: 170px; max-width: 300px; border: 1px solid #e3d8e8; border-radius: 6px; display: block; }
.ftag { font: 8.5pt monospace; color: #6b5d75; }
.mapbox { border: 1px solid #eadfee; border-radius: 10px; padding: 6px; break-inside: avoid; }
.mapbox svg { width: 100%; height: auto; max-height: 245mm; display: block; }
.cards { display: grid; grid-template-columns: 1fr 1fr; gap: 0; }
.card { border: 1px dashed #cdbfd4; padding: 8px 10px; min-height: 26mm; break-inside: avoid; }
.card .side { font-size: 7.5pt; color: #8a7b96; font-variant: all-small-caps; letter-spacing: .06em; }
.quiz { margin-bottom: 10px; break-inside: avoid; }
.quiz .score { font: 700 15pt Cormorant, Georgia, serif; }
.wrong { border: 1px solid #f6d3dc; border-radius: 8px; padding: 6px 12px; margin: 6px 0; background: #fff7f9; break-inside: avoid; }
.wrong .ok { color: #08795a; } .wrong .no { color: #c0265b; }
.muted { color: #8a7b96; font-size: 9.5pt; }
`
async function exportPack() {
  const busy = $('#doneBusy'), go = $('#doneGo')
  const step = t => { busy.innerHTML = `<div class="busy-note">${esc(t)}</div>` }
  go.disabled = true
  const want = id => $('#' + id).checked && !$('#' + id).disabled
  const L = linked(), st = sessionStats()
  const src = chatSource()
  const parts = []
  try {
    if (want('xRecap')) {
      step(`${shortModel(S.settings.model)} is writing your recap…`)
      const r = await postJ('/api/task', { task: 'recap', model: S.settings.model, source: src })
      parts.push(`<section><h2>Recap</h2><div class="md">${renderMd(String(r.markdown || ''), {})}</div></section>`)
    }
    if (want('xMap')) {
      let m = L.map
      if (!m) { step('drawing a mind map…'); const r = await postJ('/api/task', { task: 'mindmap', model: S.settings.model, source: src }); m = { id: newId(), title: r.title || r.root?.label, root: r.root, chat: vars.chat.id, created: Date.now() }; if (m.root?.label) { maps.unshift(m); saveMaps() } else m = null }
      if (m) {
        const lay = layoutMap(m.root, new Set()), pad = 20
        parts.push(`<section class="page"><h2>Mind map · ${esc(m.title)}</h2><div class="mapbox"><svg viewBox="${-pad} ${-pad} ${lay.width + pad * 2} ${lay.height + pad * 2}" xmlns="http://www.w3.org/2000/svg">${mapSvg(lay, { theme: 'light', links: m.links })}</svg></div></section>`)
        parts.push(`<section class="page"><h2>Mind map, in detail</h2>${renderMd(mapOutline(m, { h1: false }), {})}</section>`)
      }
    }
    if (want('xNotes')) {
      let ns = L.notes
      if (!ns.length) { step('writing your notes…'); const r = await postJ('/api/task', { task: 'notes', model: S.settings.model, source: src }); const n = { id: newId(), created: Date.now(), title: r.title || vars.chat.title, markdown: String(r.markdown || ''), chat: vars.chat.id }; vars.notes.unshift(n); saveNotes(); ns = [n] }
      parts.push(`<section class="page"><h2>Notes</h2>${ns.map(n => `<h3>${esc(n.title)}</h3><div class="md">${renderMd(n.markdown, {})}</div>`).join('')}</section>`)
    }
    if (want('xGloss')) {
      step('collecting key terms…')
      const r = await postJ('/api/task', { task: 'glossary', model: S.settings.model, source: src, count: 25 })
      parts.push(`<section><h2>Glossary</h2><table class="grid"><tr><th>term</th><th>meaning</th></tr>${(r.terms || []).sort((a, b) => String(a.term).localeCompare(b.term)).map(t => `<tr><td><b>${esc(t.term)}</b></td><td>${renderMd(String(t.def), {}).replace(/^<p>|<\/p>\s*$/g, '')}</td></tr>`).join('')}</table></section>`)
    }
    if (want('xCards')) {
      parts.push(`<section class="page"><h2>Flashcards</h2><p class="muted">cut along the dashes, fold down the middle: question on the front, answer on the back.</p>${L.decks.map(d => `<h3>${esc(d.title)}</h3><div class="cards">${d.cards.map(c => `<div class="card"><div class="side">q</div>${renderMd(c.q, {})}</div><div class="card"><div class="side">a</div>${renderMd(c.a, {})}</div>`).join('')}</div>`).join('')}</section>`)
    }
    if (want('xQuiz')) {
      parts.push(`<section><h2>Quiz results</h2>${L.quizzes.map(q => `<div class="quiz"><div class="score">${esc(q.title)} · ${q.right}/${q.n}</div>${q.wrong.map(w => `<div class="wrong"><div>${esc(w.q)}</div><div class="no">you said: ${esc(w.mine ?? '–')}</div><div class="ok">answer: ${esc(w.correct)}</div><div class="muted">${esc(w.why || '')}</div></div>`).join('') || '<div class="muted">all right. show-off.</div>'}</div>`).join('')}</section>`)
    }
    if (want('xChat')) {
      step('laying out the conversation…')
      const labels = labelMap()
      // web pictures: settle each [[pic]] on the image that's showing (or the first result)
      const qs = new Set()
      for (const m of vars.chat.messages) if (m.role === 'assistant') for (const x of String(m.content).matchAll(/\[\[\s*(?:pic|side|gallery)\s+([^\]|]+?)\s*(?:\|[^\]]*)?\]\]/gi)) qs.add(x[1].trim())
      await Promise.all([...qs].filter(q => !picCache.get(q)?.images).map(q => getJ('/api/imagesearch?q=' + encodeURIComponent(q)).then(j => j.images?.length && picCache.set(q, { images: j.images, i: 0 })).catch(() => {})))
      const dead = []
      const turns = vars.chat.messages.filter(m => (m.role === 'user' || m.role === 'assistant') && !m.error && (m.content || m.images?.length)).map(m => {
        if (m.role === 'user') return `<div class="turn user"><div class="who">you</div>${m.images?.length ? `<div class="thumbs">${m.images.map(im => `<figure><img src="/img/${esc(im.id)}"><figcaption><span class="lb">${esc(im.label)}</span>${esc(im.note || '')}</figcaption></figure>`).join('')}</div>` : ''}${(m.files || []).map(f => `<div class="ftag">▤ ${esc(f.name)}</div>`).join('')}${m.content ? `<div class="q">${esc(m.content)}</div>` : ''}</div>`
        const div = document.createElement('div')
        div.className = 'md'; div.innerHTML = renderMd(m.content, labels)
        for (const code of $$('pre code', div)) { try { hljs.highlightElement(code) } catch {} }
        for (const f of $$('figure.pic', div)) {
          if (f.dataset.src) continue
          const c = picCache.get(f.dataset.q)
          if (c?.images) f.querySelector('.frame').innerHTML = `<img src="/api/proxy?u=${encodeURIComponent(c.images[c.i].image)}">`
          else f.remove()
        }
        for (const img of $$('img', div)) {
          const s = img.getAttribute('src') || ''
          if (!/^https?:/.test(s)) continue
          img.src = '/api/proxy?u=' + encodeURIComponent(s)
          dead.push(img)
        }
        return { m, div }
      })
      // snips and marks of web pictures: measure them; any that died become a picture search
      for (const t of turns) {
        if (!t.div) continue
        await settleWeb(t.div)
        for (const f of $$('figure.gallery', t.div)) {
          const q = f.dataset.q
          const j = picCache.get(q)?.images ? { images: picCache.get(q).images } : await getJ('/api/imagesearch?q=' + encodeURIComponent(q)).catch(() => ({}))
          const ims = (j.images || []).slice(0, 3)
          if (!ims.length) { f.replaceWith(document.createTextNode('')); continue }
          const tiles = f.querySelector('.tiles')
          tiles.style.setProperty('--n', ims.length)
          tiles.innerHTML = ims.map(im => `<img src="${proxied(im.image)}">`).join('')
          dead.push(...$$('img', tiles))
        }
        for (const f of $$('figure.pic', t.div)) {
          if (f.dataset.src || f.querySelector('.frame img')) continue
          const q = f.dataset.q
          const j = picCache.get(q)?.images ? { images: picCache.get(q).images } : await getJ('/api/imagesearch?q=' + encodeURIComponent(q)).catch(() => ({}))
          if (j.images?.length) f.querySelector('.frame').innerHTML = `<img src="${proxied(j.images[0].image)}">`
          else f.replaceWith(document.createTextNode(''))
        }
      }
      // links the model made up: swap in a picture search for the description, or leave them out
      await Promise.all(dead.map(async img => {
        if ((await fetch(img.src).catch(() => null))?.ok) return
        const q = img.alt.trim()
        const j = q ? await getJ('/api/imagesearch?q=' + encodeURIComponent(q)).catch(() => ({})) : {}
        if (j.images?.length) { const f = picFigure(q); f.querySelector('.frame').innerHTML = `<img src="/api/proxy?u=${encodeURIComponent(j.images[0].image)}">`; img.replaceWith(f) }
        else img.replaceWith(document.createTextNode(''))
      }))
      const html = turns.map(t => typeof t === 'string' ? t : `<div class="turn"><div class="who">✦ ${esc(shortModel(t.m.model))}</div>${t.div.outerHTML}</div>`)
      parts.push(`<section class="page"><h2>The conversation</h2>${html.join('')}</section>`)
    }
    step('printing the PDF…')
    const title = vars.chat.title || 'study session'
    const date = new Date().toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
    const topic = S.settings.study?.topic
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><link rel="stylesheet" href="/vendor/katex.min.css"><style>${PRINT_CSS}</style></head><body>
      <header class="cover"><h1>${esc(title)}</h1><div class="sub">study pack · ${esc(date)}${topic ? ` · ${esc(topic)}` : ''} · with ${esc(shortModel(S.settings.model))}</div>
      <div class="statrow">${[[st.mins ? `${st.mins} min` : '–', 'studied'], [st.asked, 'questions'], [st.snips, 'snips'], [st.cards || '–', 'flashcards'], [st.quiz, 'quiz score']].map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('')}</div></header>
      ${parts.join('\n')}</body></html>`
    const res = await fetch('/api/pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ html }) })
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`)
    download(await res.blob(), `${fileName(title)} - study pack.pdf`)
    $('#doneDlg').close()
    say('study pack exported. now actually read it ✓'); setMood('happy', 5000)
    toast('PDF saved to your Downloads')
    drawMaps(); drawNotes()
  } catch (e) { console.error(e); toast(`export failed: ${e.message}`, true); busy.innerHTML = "" }
  finally { go.disabled = false }
}
