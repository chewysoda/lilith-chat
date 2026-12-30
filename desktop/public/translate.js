// the translate tab: plain words to checked terms and a full prompt, through jargon_core (desktop/jargon.mjs)
const NAMES = { game_design: 'game design', code: 'code', ui_ux: 'UI/UX', engineering: 'engineering' }
const OK_URL = /^https?:\/\//i

export function setupTranslate({ $, $$, esc, getJ, postJ, icon, toast, confirmIt, addDeck, useInChat }) {
  const api = (name, body) => body === undefined ? getJ('/api/jargon/' + name) : postJ('/api/jargon/' + name, body)
  const out = $('#trOut')
  let status = null, view = 'translate', result = null, busy = false, evalTimer = 0

  const name = f => f.split('+').map(x => NAMES[x] || x).join(' + ')
  const fail = e => toast(e.message, true)
  const note = text => { out.innerHTML = `<div class="empty-note">${esc(text)}</div>` }
  const options = (pairs, on) => pairs.map(([v, l]) => `<option value="${esc(v)}"${v === on ? ' selected' : ''}>${esc(l)}</option>`).join('')
  const fieldPairs = () => Object.entries(NAMES)

  async function copy(text) {
    try { await navigator.clipboard.writeText(text) }
    catch { // the phone's page is plain http, where the clipboard API is missing
      const t = document.createElement('textarea')
      t.value = text; document.body.append(t); t.select()
      const ok = document.execCommand('copy'); t.remove()
      if (!ok) return toast("couldn't copy. select the text instead", true)
    }
    toast('copied')
  }

  async function during(label, work) {
    if (busy) return
    busy = true; $('#trGo').disabled = true
    out.innerHTML = `<div class="busy-note">${esc(label)}</div>`
    try { await work() } catch (e) { note(e.message) }
    finally { busy = false; $('#trGo').disabled = false }
  }

  // ---- translate
  const field = () => {
    const a = $('#trField').value, b = $('#trField2').value
    return a === 'auto' || !b || a === b ? a : `${a}+${b}`
  }
  const shape = () => ({ target: $('#trTarget')?.value || result?.target || 'chat', length: $('#trLength')?.value || result?.length || 'full' })
  const picksOf = r => r.terms.map(t => ({ id: t.id, matched_text: t.matched_text, why: t.why, runner_up: t.twin?.id || '' }))
  const keep = (r, s) => { result = { ...r, ...s }; drawResult() }

  function translate(extra = {}) {
    const s = shape(), text = extra.text ?? $('#trText').value
    return during('finding the right words… this can take a minute or two', async () => keep(await api('translate', { text, field: field(), ...s, ...extra }), { ...s, answer: extra.answer }))
  }
  const again = extra => translate({ text: result.text, field: result.field, picks: picksOf(result), ...extra })

  function termRow(t, canSwap) {
    const source = OK_URL.test(t.source_url) ? `<a href="${esc(t.source_url)}" target="_blank" rel="noreferrer">${esc(t.source_title || t.source_url)}</a>` : esc(t.source_title || 'no source')
    return `<details class="trTerm" data-id="${esc(t.id)}"><summary><b>${esc(t.term)}</b>${t.verified ? '' : ' <i class="trWarn">unverified</i>'}${t.tier === 'extended' ? ' <i class="trTier">extended</i>' : ''}
      <span>${esc(t.plain)}</span>${t.matched_text ? `<small>you said “${esc(t.matched_text)}”</small>` : ''}</summary>
      <div class="trMore">
        ${t.why ? `<p>${esc(t.why)}</p>` : ''}
        ${t.use_when ? `<p>use it when: ${esc(t.use_when)}</p>` : ''}
        ${t.not_when ? `<p>not when: ${esc(t.not_when)}</p>` : ''}
        <p>source: ${source}${t.verified_on ? `, checked ${esc(t.verified_on)}` : ', not checked yet'} <code>${esc(t.id)}</code></p>
        ${(t.confused_with || []).map(c => `<p>not the same as <b>${esc(c.term)}</b>: ${esc(c.plain)}</p>`).join('')}
        ${canSwap ? `<div class="row"><button type="button" data-tr="swap">wrong term?</button><button type="button" data-tr="drop">remove</button></div><div class="trSwap"></div>` : ''}
      </div></details>${canSwap && t.twin ? twinCard(t) : ''}`
  }
  const twinCard = t => {
    const side = (x, act) => `<div><b>${esc(x.term)}</b><p>${esc(x.use_when || x.plain)}</p><button type="button" data-tr="${act}" data-twin="${esc(t.twin.id)}">this one</button></div>`
    return `<div class="trTwin" data-id="${esc(t.id)}"><p>these two are close. which did you mean?</p><div class="row">${side(t, 'keepTwin')}${side(t.twin, 'takeTwin')}</div></div>`
  }

  // the prompt, with words the glossary doesn't know marked. Offsets count code points, and refer to the Task paragraph.
  function marked(prompt, task, flags) {
    const at = task ? prompt.indexOf(task) : -1
    if (at < 0 || !flags.length) return esc(prompt)
    const chars = [...task]
    let html = '', last = 0
    for (const f of flags) {
      if (f.start < last) continue
      html += esc(chars.slice(last, f.start).join(''))
      html += `<mark title="${f.kind === 'number' ? "a number you didn't give" : 'not in the glossary'}">${esc(chars.slice(f.start, f.end).join(''))}</mark>`
      last = f.end
    }
    return esc(prompt.slice(0, at)) + html + esc(chars.slice(last).join('')) + esc(prompt.slice(at + task.length))
  }

  function drawResult() {
    const r = result
    if (!r) return note('type an idea the way you\'d say it out loud. you get the real terms, with sources, and a prompt to paste.')
    const guess = r.field_guess ? `<div class="trGuess">i read this as <b>${esc(name(r.field))}</b>. <span class="seg">${fieldPairs().filter(([f]) => f !== r.field).map(([f, l]) => `<button type="button" data-tr="field" data-field="${f}">${esc(l)}</button>`).join('')}</span></div>` : ''
    const terms = r.terms.length ? `<label>terms</label>${r.terms.map(t => termRow(t, true)).join('')}` : '<div class="empty-note">no glossary term fits, so your own words stay as they are.</div>'
    let rest = ''
    if (r.status === 'question') {
      rest = `<label>one question</label><p class="trQ">${esc(r.question)}</p><div class="seg">${r.options.map(o => `<button type="button" data-tr="answer" data-answer="${esc(o)}">${esc(o)}</button>`).join('')}</div>
        <form class="gen trAnswer"><input id="trAnswer" placeholder="or type it" aria-label="your answer"><button class="primary">answer</button><button type="button" data-tr="skip">skip</button></form>`
    } else if (r.prompt) {
      const flags = r.flags || []
      rest = `<label>prompt</label>
        <div class="trShape"><select id="trTarget" aria-label="where the prompt goes">${options(Object.entries(status.targets), r.target)}</select><select id="trLength" aria-label="how long">${options(Object.entries(status.lengths), r.length)}</select></div>
        <pre class="trPrompt">${marked(r.prompt, r.task, flags)}</pre>
        ${flags.length ? `<p class="trWarn">check the marked ${flags.length === 1 ? 'word' : 'words'}: not in the glossary, or a number you didn't give.</p>` : ''}
        <div class="actions"><button type="button" data-tr="chat">use in chat</button><button type="button" data-tr="copy" class="primary">copy</button></div>`
    }
    out.innerHTML = guess + terms + rest
  }

  async function drawSwap(box, oldId) {
    const old = result.terms.find(t => t.id === oldId), taken = new Set(result.terms.map(t => t.id))
    const lists = await Promise.all(result.field.split('+').map(f => api('entries?field=' + f)))
    const near = new Set((old.confused_with || []).map(c => c.id))
    const all = lists.flatMap(l => l.entries).filter(e => !taken.has(e.id)).sort((a, b) => near.has(b.id) - near.has(a.id))
    box.innerHTML = `<select aria-label="the right term">${options(all.map(e => [e.id, e.term]))}</select><button type="button" data-tr="swapGo" class="primary">swap</button>`
  }
  const correct = (old_id, new_id) => {
    const s = shape(), r = result
    return during('rewriting the prompt…', async () => {
      keep(await api('correct', { text: r.text, field: r.field, picks: picksOf(r), old_id, new_id, answer: r.answer, skip: !r.answer, ...s }), { ...s, answer: r.answer })
      if (new_id) toast('swapped. your phrase is waiting in the glossary for you to approve')
    })
  }

  // ---- reverse
  const drawReverse = r => {
    out.innerHTML = `${r.plain ? `<label>in plain words</label><p class="trPlain">${esc(r.plain)}</p>` : '<div class="empty-note">no glossary term in there, so there is nothing i can explain safely.</div>'}
      ${r.unknown.length ? `<label>not in the glossary</label><p class="trWarn">${r.unknown.map(esc).join(', ')}</p>` : ''}
      ${r.terms.length ? `<label>terms</label>${r.terms.map(t => termRow(t, false)).join('')}` : ''}
      ${r.plain ? '<div class="actions"><button type="button" data-tr="copyPlain" class="primary">copy</button></div>' : ''}`
    result = { plain: r.plain }
  }

  // ---- history
  async function drawHistory(q = '') {
    const { items } = await api('history?q=' + encodeURIComponent(q))
    if (view !== 'history') return
    $('#trList').innerHTML = items.map(h => `<div class="trItem"><button type="button" data-tr="open" data-id="${h.id}"><b>${esc(h.input.slice(0, 120))}</b><small>${h.kind === 'reverse' ? 'explained' : esc(name(h.field))} · ${new Date(h.created).toLocaleString()}</small></button>
      <button type="button" class="icon" data-tr="forget" data-id="${h.id}" aria-label="delete">${icon('x')}</button></div>`).join('') || '<div class="empty-note">nothing here yet</div>'
  }

  // ---- glossary
  async function drawGlossary() {
    const q = $('#trFind').value.trim(), f = $('#trGField').value
    const [{ entries }, { items }] = await Promise.all([api(`entries?q=${encodeURIComponent(q)}&field=${f}`), api('pending')])
    if (view !== 'glossary') return
    const pending = items.length ? `<label>phrases to approve</label>${items.map(p => `<div class="trItem"><span>“${esc(p.phrase)}” means <b>${esc(p.term)}</b></span><button type="button" data-tr="approve" data-id="${p.id}">yes</button><button type="button" data-tr="reject" data-id="${p.id}">no</button></div>`).join('')}` : ''
    $('#trList').innerHTML = `${pending}<label>${entries.length} terms, ${entries.filter(e => !e.verified).length} unverified</label>${entries.map(e => termRow(e, false).replace('</div></details>', `<div class="row"><button type="button" data-tr="edit">edit</button><button type="button" data-tr="verify" data-on="${e.verified ? '' : 1}">${e.verified ? 'mark unverified' : 'i checked the source'}</button></div></div></details>`)).join('')}`
  }
  const FORM = [['id', 'id, like ui.progressive-disclosure'], ['term', 'term'], ['subfield', 'subfield'], ['plain', 'plain meaning', 1], ['technical', 'technical meaning', 1], ['use_when', 'use it when', 1], ['not_when', 'not when', 1],
    ['aliases', 'ways you\'d say it, one per line (3 or more)', 1], ['related', 'related ids, one per line', 1], ['not_to_confuse_with', 'not to confuse with: ids, one per line', 1],
    ['example', 'example', 1], ['applies_to', 'applies to'], ['source_title', 'source title'], ['source_url', 'source link']]
  const LISTS = ['aliases', 'related', 'not_to_confuse_with']
  let editing = null
  function drawForm(e) {
    editing = e
    out.innerHTML = `<form id="trForm"><label>field<select name="field"${e.id ? ' disabled' : ''}>${options(fieldPairs(), e.field)}</select></label>
      ${FORM.map(([k, l, big]) => { const v = esc(LISTS.includes(k) ? (e[k] || []).join('\n') : e[k] ?? ''); return `<label>${esc(l)}${big ? `<textarea name="${k}" rows="3">${v}</textarea>` : `<input name="${k}" value="${v}"${k === 'id' && e.id ? ' readonly' : ''}>`}</label>` }).join('')}
      <div class="actions"><button type="button" data-tr="cancel">cancel</button><button class="primary">save</button></div></form>`
  }
  function readForm(form) {
    const d = Object.fromEntries(new FormData(form))
    for (const k of LISTS) d[k] = d[k].split('\n').map(s => s.trim()).filter(Boolean)
    return { ...editing, ...d, field: editing.id ? editing.field : d.field }
  }

  // ---- your setup
  async function drawProfile() {
    const { keys, profiles } = await api('profile')
    if (view !== 'setup') return
    out.innerHTML = `<p class="help">goes into Context on every prompt, so you only say it once.</p>${Object.entries(keys).map(([f, ks]) => `<form class="trProfile" data-field="${f}"><h4>${esc(NAMES[f])}</h4>
      ${Object.entries(ks).map(([k, l]) => `<label>${esc(l)}<input name="${k}" value="${esc(profiles[f][k])}"></label>`).join('')}<div class="actions"><button class="primary">save</button></div></form>`).join('')}`
  }

  // ---- accuracy
  async function drawScores() {
    clearTimeout(evalTimer)
    const e = await api('eval')
    if (view !== 'accuracy' || $('#drawer').hidden) return
    const pct = s => `${(100 * s.rate).toFixed(0)}%`
    const rows = e.last ? Object.entries(e.metrics).filter(([m]) => e.last.scores.all[m]).map(([m, label]) => {
      const s = e.last.scores.all[m], b = e.before?.scores.all?.[m], d = b ? Math.round(100 * (s.rate - b.rate)) : 0
      return `<tr><td>${esc(label)}</td><td><b>${pct(s)}</b>${b && d ? ` <small>${d > 0 ? '+' : ''}${d}</small>` : ''}</td><td><small>${(100 * s.ci[0]).toFixed(0)} to ${(100 * s.ci[1]).toFixed(0)}</small></td></tr>`
    }).join('') : ''
    out.innerHTML = `<p class="help">runs the test set through the real model. it works the GPU hard for several minutes.</p>
      ${e.running ? `<div class="busy-note">testing… ${e.done} of ${e.total || '?'}</div>` : '<div class="actions"><button type="button" data-tr="evalFull">with prompts (slower)</button><button type="button" data-tr="eval" class="primary">run the test</button></div>'}
      ${e.error ? `<p class="trWarn">${esc(e.error)}</p>` : ''}
      ${rows ? `<label>last run, ${new Date(e.last.at).toLocaleString()}</label><table class="trScores"><tr><th></th><th>score</th><th>95% range</th></tr>${rows}</table><p class="help">small changes between runs are usually chance: compare the ranges.</p>` : e.running ? '' : '<div class="empty-note">no test run yet</div>'}
      ${e.misses.length ? `<details><summary>${e.misses.length} misses</summary>${e.misses.map(m => `<div class="trMiss">${esc(m.input)}<small>expected ${esc(m.expected.join(', ') || 'nothing')}<br>got ${esc(m.got.join(', ') || 'nothing')}</small></div>`).join('')}</details>` : ''}
      ${e.untested.length ? `<details><summary>${e.untested.length} terms no test covers</summary><p class="help">${e.untested.map(esc).join(', ')}</p></details>` : ''}`
    if (e.running) evalTimer = setTimeout(() => drawScores().catch(fail), 2500)
  }

  // ---- views
  async function show(v) {
    view = v
    clearTimeout(evalTimer)
    for (const b of $$('#trViews button')) b.classList.toggle('on', b.dataset.view === v)
    const typing = v === 'translate' || v === 'reverse'
    $('#trAsk').hidden = !typing; $('#trFields').hidden = v !== 'translate'
    $('#trText').placeholder = v === 'reverse' ? 'paste the jargon' : 'say it messy. “when you land a hit the screen should kind of pause”'
    $('#trGo').textContent = v === 'reverse' ? 'explain' : 'translate'
    if (typing) { if (v === 'reverse' || result?.plain !== undefined) result = null; if (v === 'reverse') out.innerHTML = ''; else drawResult(); return }
    note('loading…')
    try {
      if (v === 'history') { out.innerHTML = '<input id="trHFind" type="search" placeholder="search history" aria-label="search history"><div id="trList"></div>'; await drawHistory() }
      if (v === 'glossary') {
        out.innerHTML = `<div class="trShape"><input id="trFind" type="search" placeholder="search terms" aria-label="search terms"><select id="trGField" aria-label="field">${options([['', 'every field'], ...fieldPairs()], '')}</select></div>
          <div class="quick"><button type="button" data-tr="new">add a term</button><button type="button" data-tr="csv">import CSV</button><button type="button" data-tr="cards">make flashcards</button></div><input id="trCsv" type="file" accept=".csv" hidden><div id="trList"></div>`
        await drawGlossary()
      }
      if (v === 'setup') await drawProfile()
      if (v === 'accuracy') await drawScores()
    } catch (e) { note(e.message) }
  }
  $('#trViews').onclick = e => { const b = e.target.closest('[data-view]'); if (b && !busy) show(b.dataset.view) }
  $('#trField').onchange = () => { $('#trField2').hidden = $('#trField').value === 'auto' }
  $('#trAsk').onsubmit = e => {
    e.preventDefault()
    if (!$('#trText').value.trim()) return $('#trText').focus()
    if (view === 'reverse') during('untangling it…', async () => drawReverse(await api('reverse', { text: $('#trText').value })))
    else translate()
  }
  $('#trText').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#trAsk').requestSubmit() } }

  const ACTIONS = {
    field: b => { $('#trField').value = b.dataset.field; $('#trField').onchange(); return translate({ text: result.text, field: b.dataset.field }) },
    answer: b => again({ answer: b.dataset.answer }),
    skip: () => again({ skip: true }),
    copy: () => copy(result.prompt),
    copyPlain: () => copy(result.plain),
    chat: () => useInChat(result.prompt),
    swap: (b, id) => drawSwap(b.closest('.trMore').querySelector('.trSwap'), id),
    swapGo: (b, id) => correct(id, b.previousElementSibling.value),
    drop: (b, id) => correct(id, null),
    keepTwin: (b, id) => { result.terms.find(t => t.id === id).twin = null; drawResult() },
    takeTwin: (b, id) => correct(id, b.dataset.twin),
    open: async b => {
      const h = await api('history?id=' + b.dataset.id)
      await show(h.kind === 'reverse' ? 'reverse' : 'translate')
      $('#trText').value = h.input
      if (h.kind === 'reverse') drawReverse(h.result); else {
        const s = { target: 'chat', length: 'full' }
        keep(h.result.parts ? { ...h.result, ...await api('render', { result: h.result, ...s }) } : h.result, s)
      }
    },
    forget: async b => { await api('history/delete', { id: +b.dataset.id }); await drawHistory($('#trHFind').value) },
    approve: async b => { await api('pending/decide', { id: +b.dataset.id, approve: true }); await drawGlossary() },
    reject: async b => { await api('pending/decide', { id: +b.dataset.id, approve: false }); await drawGlossary() },
    verify: async (b, id) => { await api('entry/verify', { id, verified: !!b.dataset.on }); await drawGlossary() },
    edit: async (b, id) => drawForm(await api('entry?id=' + id)),
    new: () => drawForm({ field: $('#trGField').value || 'code', applies_to: 'any', verified: false }),
    cancel: () => show('glossary'),
    csv: () => $('#trCsv').click(),
    cards: async () => {
      const f = $('#trGField').value, { cards } = await api('cards?field=' + f)
      addDeck(`jargon: ${f ? NAMES[f] : 'every field'}`, cards)
    },
    eval: () => startEval(false),
    evalFull: () => startEval(true),
  }
  async function startEval(full) {
    if (!await confirmIt('run the accuracy test?', { help: 'It keeps the GPU busy for several minutes. Plug the laptop in and give it air.', yes: 'run it', danger: false })) return
    await api('eval/start', { full }); await drawScores()
  }
  out.onclick = async e => {
    const b = e.target.closest('[data-tr]'); if (!b || busy) return
    b.disabled = true
    try { await ACTIONS[b.dataset.tr](b, b.closest('[data-id]')?.dataset.id) } catch (err) { fail(err) } finally { b.disabled = false }
  }
  out.onchange = async e => {
    try {
      if (e.target.id === 'trTarget' || e.target.id === 'trLength') {
        const s = shape(), r = await api('render', { result, ...s })
        keep({ ...result, prompt: r.prompt }, s)
      }
      if (e.target.id === 'trGField') await drawGlossary()
      if (e.target.id === 'trCsv' && e.target.files[0]) {
        const r = await api('entries/import', { csv: await e.target.files[0].text() })
        toast(`${r.imported} terms imported, all unverified`); await drawGlossary()
      }
    } catch (err) { fail(err) }
  }
  let typed = 0
  out.oninput = e => {
    if (e.target.id !== 'trHFind' && e.target.id !== 'trFind') return
    clearTimeout(typed)
    typed = setTimeout(() => (view === 'history' ? drawHistory(e.target.value) : drawGlossary()).catch(fail), 200)
  }
  out.onsubmit = async e => {
    e.preventDefault()
    const form = e.target
    try {
      if (form.classList.contains('trAnswer')) { const a = $('#trAnswer').value.trim(); if (a) await again({ answer: a }) }
      if (form.matches('#trForm')) { await api('entry/save', { entry: readForm(form) }); toast('saved'); await show('glossary') }
      if (form.classList.contains('trProfile')) { await api('profile/save', { field: form.dataset.field, values: Object.fromEntries(new FormData(form)) }); toast('saved') }
    } catch (err) { fail(err) }
  }

  return async function open() {
    if (status?.health.ok) return
    if (!status) note('waking the translator…')
    try {
      status = await api('status')
      if (status.health.ok) await show(view)
      else note(status.health.error)
    } catch (e) { status = null; note(e.message) }
  }
}
