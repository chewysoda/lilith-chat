// study drawer
import {
  vars, $, $$, HER, S, askText, bump, confirmIt, download, drawMaps, esc, getJ, hydrate, icon, newId, openTranslate, pick, postJ, putJ, renderMd,
  saveChat, saveSettings, say, send, setMood, shortModel, toast,
} from './index.js'

export function openDrawer(tab) {
  $('#drawer').hidden = false; $('#drawerBtn').classList.add('on')
  if (tab) for (const b of $$('.tabs button')) { b.classList.toggle('on', b.dataset.tab === tab) }
  const on = $('.tabs button.on').dataset.tab
  for (const p of $$('#drawer section')) p.hidden = p.dataset.pane !== on
  if (on === 'cards') drawDecks()
  if (on === 'notes') drawNotes()
  if (on === 'map') drawMaps()
  if (on === 'translate') openTranslate()
}
// on a phone the study tools are a sheet over everything: let it slide away instead of vanishing
export function closeDrawer() {
  const d = $('#drawer')
  $('#drawerBtn').classList.remove('on')
  if (d.hidden) return
  if (!matchMedia('(max-width: 860px)').matches) { d.hidden = true; return }
  d.classList.add('closing')
  setTimeout(() => { d.hidden = true; d.classList.remove('closing') }, 190)
}
$('#drawerBtn').onclick = () => { if ($('#drawer').hidden) openDrawer(); else closeDrawer() }
export const openTranslateTab = () => { openDrawer('translate'); $('#trText').focus() }
$('#translateBtn').onclick = openTranslateTab
$('.tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) openDrawer(b.dataset.tab) }

// tutor
const STYLE_HELP = {
  tutor: 'one idea at a time with examples, hints instead of answers, a check question at the end.',
  socratic: "i only ask questions and make you work it out. annoying, but it sticks.",
  eli5: 'dumbest-possible words and an analogy for everything. no shame. ok, some shame.',
  cram: 'exam in two days? high-yield facts, traps, mnemonics, practice questions. no fluff.',
  feynman: "you explain it to me, i rip your explanation apart. the fastest way to find your gaps.",
}
let pickStyle = 'tutor'
export function drawStudy() {
  const st = S.settings.study || {}
  pickStyle = st.style || pickStyle
  $('#studyTopic').value = st.topic || $('#studyTopic').value
  for (const b of $$('#styles button')) b.classList.toggle('on', b.dataset.style === pickStyle)
  $('#styleHelp').textContent = STYLE_HELP[pickStyle]
}
$('#styles').onclick = e => {
  const b = e.target.closest('[data-style]'); if (!b) return
  pickStyle = b.dataset.style
  if (S.settings.study?.topic) saveSettings({ study: { ...S.settings.study, style: pickStyle } })
  $('#styleHelp').textContent = STYLE_HELP[pickStyle]
  for (const x of $$('#styles button')) x.classList.toggle('on', x.dataset.style === pickStyle)
}
$('#studyOn').onclick = () => {
  const topic = $('#studyTopic').value.trim()
  if (!topic) return $('#studyTopic').focus()
  saveSettings({ study: { topic, style: pickStyle } })
  say(pick(HER.study(topic))); setMood('happy')
}
$('#studyOff').onclick = () => { saveSettings({ study: { topic: '', style: pickStyle } }); $('#studyTopic').value = ''; say(pick(HER.studyOff)) }
$('.quick').onclick = e => {
  const k = e.target.closest('[data-quick]')?.dataset.quick
  if (!k) return
  if (vars.gen) return toast('still answering. esc stops it')
  const topic = S.settings.study?.topic || $('#studyTopic').value.trim()
  const has = vars.chat?.messages.some(m => m.role === 'assistant' && m.content)
  const about = topic || (has ? 'what we have been talking about' : '')
  if (!about && k !== 'summary') { $('#studyTopic').focus(); return toast('type a topic first (or chat about something)') }
  if (k === 'summary' && !has) return toast('nothing to summarize yet')
  send({
    teach: `Teach me ${about} from zero. Start with the single most important idea, explain it simply with an example, then stop and ask me one question to check I understood before moving on.`,
    practice: `Give me 3 practice problems on ${about}, easy to hard. Don't give the answers yet: wait for my attempts, then mark them and show the worked solutions.`,
    summary: `Summarize this conversation as a short study recap: the key ideas, the bits I struggled with, and what to review next.`,
    cheat: `Make me a one-page cheat sheet for ${about}: the key definitions, formulas (in LaTeX), rules of thumb, and a tiny worked example. Dense but readable.`,
    mistakes: `What are the most common mistakes and misconceptions students have with ${about}? For each: the mistake, why it's tempting, and how to avoid it.`,
    visual: `Explain ${about} visually: use pictures from the internet ([[pic …]]) for the key structures or diagrams and walk me through what each part shows.${vars.chat?.messages.some(m => m.images?.length) ? ' Point at parts of my images with [[snip …]] or [[mark …]] too.' : ''}`,
  }[k])
}

// study material: the open chat as plain text
export function chatSource() {
  if (!vars.chat) return ''
  return vars.chat.messages.filter(m => (m.role === 'user' || m.role === 'assistant') && m.content && !m.error)
    .map(m => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content.replace(/\[\[(snip|mark|pic|side|gallery)[^\]]*\]\]/g, '')}${(m.files || []).map(f => `\n[file ${f.name}]\n${f.text.slice(0, 20000)}`).join('')}`).join('\n\n')
}
export async function task(kind, { topic = '', source = '', count = 10, ...extra }, busyEl, name = kind) {
  if (!S.settings.model) throw new Error('pick a model first')
  if (!topic && !source) throw new Error('give it a topic, or chat about something first')
  busyEl.innerHTML = `<div class="busy-note">${esc(shortModel(S.settings.model))} is writing your ${kind}…</div>`
  setMood('thinking', 60000)
  try { return await postJ('/api/task', { task: name, model: S.settings.model, topic, source, count, ...extra }) }
  finally { busyEl.innerHTML = ''; setMood('calm', 0) }
}

// ---- flashcards, with spaced repetition (SM-2, simplified)
export async function loadDecks() { try { vars.decks = await getJ('/api/decks') } catch { vars.decks = [] } }
export const saveDecks = () => putJ('/api/decks', vars.decks).catch(e => toast(e.message, true))
export const dueCards = d => d.cards.filter(c => (c.due || 0) <= Date.now())
function drawDecks() {
  const el = $('#decks')
  if (!vars.decks.length) { el.innerHTML = '<div class="empty-note">no decks yet. make one from this chat, a topic, or select text in an answer → + flashcard</div>'; return }
  el.innerHTML = vars.decks.map((d, i) => `<div class="deck"><div class="dt">${esc(d.title)}</div><div class="ds">${d.cards.length} cards · <span class="due">${dueCards(d).length} due</span>${d.topic ? ` · ${esc(d.topic)}` : ''}</div>
    <div class="row"><button data-study="${i}" class="primary"${dueCards(d).length ? '' : ' disabled'}>review</button><button data-cram="${i}">all cards</button><button data-del="${i}" class="del">delete</button></div></div>`).join('')
}
$('#decks').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return
  if (b.dataset.study) startReview(vars.decks[+b.dataset.study], false)
  if (b.dataset.cram) startReview(vars.decks[+b.dataset.cram], true)
  if (b.dataset.del && await confirmIt(`delete "${vars.decks[+b.dataset.del].title}"?`, { help: `${vars.decks[+b.dataset.del].cards.length} cards and their review history.`, yes: 'delete deck' })) { vars.decks.splice(+b.dataset.del, 1); saveDecks(); drawDecks() }
}
export async function makeCards({ topic = '', source = '' } = {}) {
  openDrawer('cards')
  topic ||= $('#cardsTopic').value.trim()
  source ||= topic ? '' : chatSource()
  try {
    const r = await task('flashcards', { topic, source, count: +$('#cardsCount').value }, $('#review'))
    $('#review').hidden = true
    const cards = (r.cards || []).filter(c => c.q && c.a).map(c => ({ q: String(c.q), a: String(c.a), due: 0, ivl: 0, ease: 2.5, reps: 0 }))
    if (!cards.length) throw new Error('no cards came back')
    const d = { id: newId(), title: r.title || topic || vars.chat?.title || 'deck', topic, cards, created: Date.now(), chat: vars.chat?.messages.length ? vars.chat.id : null }
    vars.decks.unshift(d); saveDecks(); drawDecks(); startReview(d, false)
    say(pick(HER.cards(cards.length)))
  } catch (e) { $('#review').hidden = true; toast(e.message, true) }
}
$('#cardsMake').onclick = () => makeCards()
export async function addCardFromSelection(text) {
  let d = vars.decks.find(x => x.id === 'picked')
  if (!d) { d = { id: 'picked', title: 'picked from answers', cards: [], created: Date.now() }; vars.decks.push(d) }
  const q = await askText('new flashcard', { help: 'Front of the card (the question). The back is the text you picked.', value: `What is: ${text.split(/[.:\n]/)[0].slice(0, 80)}?` })
  if (!q) return
  d.cards.push({ q, a: text, due: 0, ivl: 0, ease: 2.5, reps: 0 }); saveDecks()
  toast('card added to "picked from answers"'); if (!$('#drawer').hidden) drawDecks()
}
export let rv = null
function startReview(deck, all) {
  const queue = (all ? [...deck.cards] : dueCards(deck)).sort(() => Math.random() - 0.5)
  if (!queue.length) return toast('nothing due. come back later')
  rv = { deck, queue, all, done: 0, flipped: false }
  $('#review').hidden = false
  drawCard()
}
export function drawCard() {
  const el = $('#review')
  if (!rv) { el.hidden = true; return }
  const c = rv.queue[0]
  if (!c) { el.innerHTML = `<div class="score"><div class="big">✓</div><div>${rv.done} cards reviewed</div></div><div class="actions"><button id="rvClose">done</button></div>`; $('#rvClose').onclick = () => { rv = null; drawCard(); drawDecks() }; say(pick(HER.cardsDone)); setMood('happy'); return }
  const next = g => { const i = { 1: 0, 2: 1, 3: 2, 4: 3 }[g]; return ['1m', fmtIvl(sm2(c, 2, true)), fmtIvl(sm2(c, 3, true)), fmtIvl(sm2(c, 4, true))][i] }
  el.innerHTML = `<div class="review-head"><span>${esc(rv.deck.title)} · ${rv.queue.length} left</span><button id="rvQuit">stop</button></div>
    <div class="flash${rv.flipped ? ' flipped' : ''}" id="flash"><div class="inner"><div class="face front"><div class="md">${renderMd(c.q, {})}</div></div><div class="face back"><div class="md">${renderMd(c.a, {})}</div></div></div></div>
    ${rv.flipped ? `<div class="card-actions">${[['again', 1], ['hard', 2], ['good', 3], ['easy', 4]].map(([t, g]) => `<button class="a${g}" data-g="${g}">${t}<small>${next(g)}</small></button>`).join('')}</div>` : '<div class="flip-hint">click or space to flip · 1–4 to grade</div>'}`
  $('#flash').onclick = () => { rv.flipped = !rv.flipped; drawCard() }
  $('#rvQuit').onclick = () => { rv = null; drawCard(); drawDecks() }
  for (const b of $$('[data-g]', el)) b.onclick = () => grade(+b.dataset.g)
}
function sm2(c, g, dry = false) { // returns the next interval in days; g: 1 again, 2 hard, 3 good, 4 easy
  let { ivl = 0, ease = 2.5, reps = 0 } = c
  if (g === 1) { reps = 0; ivl = 0; ease = Math.max(1.3, ease - 0.2) }
  else {
    ivl = reps === 0 ? (g === 4 ? 3 : 1) : reps === 1 ? (g === 2 ? 2 : g === 4 ? 6 : 4) : Math.round(ivl * (g === 2 ? 1.2 : g === 4 ? ease * 1.3 : ease))
    ease = Math.max(1.3, ease + (g === 2 ? -0.15 : g === 4 ? 0.15 : 0)); reps++
  }
  if (!dry) Object.assign(c, { ivl, ease, reps, due: g === 1 ? Date.now() + 60000 : Date.now() + ivl * 864e5 })
  return ivl
}
const fmtIvl = d => d >= 30 ? `${Math.round(d / 30)}mo` : `${d}d`
export function grade(g) {
  const c = rv.queue.shift()
  sm2(c, g)
  if (g === 1) rv.queue.push(c) // again: see it again this session
  rv.done++; rv.flipped = false
  bump({ cards: 1 })
  saveDecks(); drawCard()
}

// ---- quiz
let qz = null
$('#quizMake').onclick = async () => {
  const topic = $('#quizTopic').value.trim()
  try {
    const r = await task('quiz', { topic, source: topic ? '' : chatSource(), count: +$('#quizCount').value }, $('#quizBox'))
    const qs = (r.questions || []).filter(q => q.q && Array.isArray(q.options) && q.options.length >= 2)
    if (!qs.length) throw new Error('no questions came back')
    qz = { title: r.title || topic || 'quiz', qs, i: 0, picks: [] }
    drawQuiz()
  } catch (e) { toast(e.message, true) }
}
export function drawQuiz() {
  const el = $('#quizBox')
  if (!qz) { el.innerHTML = '<div class="empty-note">multiple choice, made from this chat or any topic. you get explanations as you go.</div>'; return }
  if (qz.i >= qz.qs.length) {
    const right = qz.picks.filter((p, i) => p === +qz.qs[i].answer).length, n = qz.qs.length
    if (!qz.saved) {
      qz.saved = true
      bump({ quizzes: 1, qright: right, qtotal: n })
      if (vars.chat?.messages.length) {
        vars.chat.quizzes = [...(vars.chat.quizzes || []), { title: qz.title, right, n, time: Date.now(),
          wrong: qz.qs.map((q, i) => ({ q: q.q, mine: q.options[qz.picks[i]], correct: q.options[+q.answer], why: q.why })).filter((x, i) => qz.picks[i] !== +qz.qs[i].answer) }]
        saveChat()
      }
    }
    const s = `${right}/${n}`
    say(pick(right / n >= 0.8 ? HER.quizGood(s) : HER.quizBad(s))); setMood(right / n >= 0.8 ? 'happy' : 'worried', 3000)
    el.innerHTML = `<div class="score"><div class="big">${s}</div><div>${esc(qz.title)}</div></div><div class="qnav">${right < n ? '<button id="qzExplain" class="primary">go over my mistakes</button>' : ''}<button id="qzAgain">new quiz</button></div>`
    $('#qzAgain').onclick = () => { qz = null; drawQuiz() }
    const ex = $('#qzExplain')
    if (ex) ex.onclick = () => {
      const wrong = qz.qs.map((q, i) => ({ q, p: qz.picks[i] })).filter(x => x.p !== +x.q.answer)
      send(`I just took a quiz on ${qz.title} and got these wrong. For each, explain why the right answer is right and why mine was wrong, then give me one similar question to try:\n\n` +
        wrong.map((x, k) => `${k + 1}. ${x.q.q}\n   my answer: ${x.q.options[x.p]}\n   correct: ${x.q.options[+x.q.answer]}`).join('\n\n'))
    }
    return
  }
  const q = qz.qs[qz.i], p = qz.picks[qz.i], answered = p !== undefined
  el.innerHTML = `<div class="q"><div class="qn"><span>${esc(qz.title)}</span><span>${qz.i + 1}/${qz.qs.length}</span></div><div class="qt md">${renderMd(q.q, {})}</div>
    <div class="q-opts">${q.options.map((o, k) => `<button data-o="${k}"${answered ? ' disabled' : ''} class="${answered && k === +q.answer ? 'right' : answered && k === p ? 'wrong' : ''}">${'ABCD'[k] || k + 1}. ${renderMd(String(o).replace(/^\s*\(?[A-Da-d][.):]\s+/, ''), {}).replace(/^<p>|<\/p>\s*$/g, '')}</button>`).join('')}</div>
    ${answered ? `<div class="why md">${p === +q.answer ? '<b style="color:var(--teal)">right.</b> ' : '<b style="color:var(--blood)">nope.</b> '}${renderMd(q.why || '', {}).replace(/^<p>|<\/p>\s*$/g, '')}</div><div class="qnav"><button id="qzNext" class="primary">${qz.i + 1 < qz.qs.length ? 'next' : 'see score'}</button></div>` : ''}</div>`
  for (const b of $$('[data-o]', el)) b.onclick = () => { qz.picks[qz.i] = +b.dataset.o; drawQuiz() }
  if (answered) $('#qzNext').onclick = () => { qz.i++; drawQuiz() }
}

// ---- notes
export async function loadNotes() { try { vars.notes = await getJ('/api/notes') } catch { vars.notes = [] } }
export const saveNotes = () => putJ('/api/notes', vars.notes).catch(e => toast(e.message, true))
export function saveNote(n) { vars.notes.unshift({ id: newId(), created: Date.now(), ...n }); saveNotes(); toast('saved to notes') ; viewNote(vars.notes[0]) }
export function drawNotes() {
  $('#notesList').innerHTML = vars.notes.length ? vars.notes.map((n, i) => `<div class="note-row" data-n="${i}"><span class="t">${esc(n.title)}</span><span class="d">${new Date(n.created).toLocaleDateString()}</span></div>`).join('')
    : '<div class="empty-note">no notes yet. make them from a chat, or "save as note" under any answer</div>'
}
$('#notesList').onclick = e => { const r = e.target.closest('[data-n]'); if (r) viewNote(vars.notes[+r.dataset.n]) }
export function viewNote(n) {
  openDrawer('notes')
  const v = $('#noteView')
  v.hidden = false
  v.innerHTML = `<div class="bar"><button id="nvClose" aria-label="close">${icon('x')}</button><button id="nvCopy">copy</button><button id="nvSave">export .md</button><button id="nvCards">flashcards</button><button id="nvDel" style="margin-left:auto;color:var(--blood)">delete</button></div><div class="md">${renderMd(n.markdown, {})}</div>`
  hydrate(v)
  $('#nvClose').onclick = () => { v.hidden = true }
  $('#nvCopy').onclick = () => { navigator.clipboard.writeText(n.markdown); toast('copied') }
  $('#nvSave').onclick = () => download(new Blob([`# ${n.title}\n\n${n.markdown}`], { type: 'text/markdown' }), n.title.replace(/[^\w -]+/g, '').slice(0, 60) + '.md')
  $('#nvCards').onclick = () => makeCards({ source: n.markdown })
  $('#nvDel').onclick = async () => { if (!await confirmIt(`delete "${n.title}"?`, { yes: 'delete note' })) return; vars.notes.splice(vars.notes.indexOf(n), 1); saveNotes(); v.hidden = true; drawNotes() }
  drawNotes()
}
$('#notesMake').onclick = async () => {
  const src = chatSource()
  if (!src) return toast('chat about something first')
  const focus = $('#notesTopic').value.trim()
  try {
    const r = await task('notes', { topic: focus ? `${focus}, as covered in the study material below` : '', source: src }, $('#noteView'))
    $('#noteView').hidden = false
    saveNote({ title: r.title || vars.chat.title || 'notes', markdown: String(r.markdown || ''), chat: vars.chat.id })
    say(pick(HER.notes))
  } catch (e) { toast(e.message, true) }
}
