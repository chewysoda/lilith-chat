// code mode: a project folder with its own memory
import { vars, $, $$, REMOTE, S, confirmIt, esc, getJ, input, kfmt, modelOf, newChat, postJ, saveSettings, say, setMood, shortModel, toast } from './index.js'

export const CODE_SAY = { read_file: a => `reading ${a}…`, write_file: a => `writing ${a}…`, edit_file: a => `fixing ${a}…`, run_command: a => `running ${a.slice(0, 40)}…`, search_code: () => 'digging through your code…', list_files: () => 'looking around…', remember: () => 'noting that down ✎' }
const folderName = r => String(r || '').split(/[\\/]/).filter(Boolean).pop() || r
let codeTab = 'history', codeInfo = null
export function drawCode() {
  const c = S.settings.code || {}
  const on = !!(c.on && c.root)
  document.body.classList.toggle('coding', on)
  $('#codeBtn').classList.toggle('on', on)
  $('#codeLabel').innerHTML = on ? `code <span class="sub">${esc(folderName(c.root))}</span>` : 'code'
  input.placeholder = on ? `tell me what to build or change in ${folderName(c.root)}` : REMOTE ? 'ask anything, or attach a photo' : 'ask anything, or paste a screenshot'
}
const ago = t => { const s = (Date.now() - t) / 1000; return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString() }
function drawCodePane() {
  const p = $('#codePane'), info = codeInfo
  for (const b of $$('#codeTabs button')) b.classList.toggle('on', b.dataset.ct === codeTab)
  if (!info) { p.innerHTML = ''; return }
  if (codeTab === 'history') {
    p.innerHTML = info.history.length ? info.history.map(h => `<div class="h"><span class="t">${esc(ago(h.t))}</span><div class="q">${esc(h.request || '(no message)')}</div>${h.summary ? `<div class="s">${esc(h.summary)}</div>` : ''}${h.files?.length ? `<div class="f">${h.files.map(f => `<code>${esc(f)}</code>`).join('')}</div>` : ''}</div>`).join('')
      + `<div class="bar"><span class="hint">${info.history.length} task${info.history.length === 1 ? '' : 's'} remembered</span><button type="button" id="codeForget">forget history</button></div>`
      : `<div class="empty">no tasks yet. whatever you ask for in code mode lands here, so the next request knows what happened.</div>`
  } else if (codeTab === 'map') {
    const files = info.files
    p.innerHTML = files.length ? `<p class="hint">${files.length} files${info.truncated ? ' (cut short)' : ''}. this is what lilith sees before every task.</p>` + files.map(n => `<div class="node"><b>${esc(n.path)}</b> <span class="m">${n.lines ? `${n.lines} lines` : kfmt(n.size) + 'B'}</span>${n.defs.length ? `<div class="d">defines ${esc(n.defs.join(', '))}</div>` : ''}${n.deps.length ? `<div class="d">→ uses ${esc(n.deps.join(', '))}</div>` : ''}${n.usedBy.length ? `<div class="d">← used by ${esc(n.usedBy.join(', '))}</div>` : ''}</div>`).join('')
      : `<div class="empty">the folder is empty. ask for something and i'll build it from scratch.</div>`
  } else {
    p.innerHTML = `<textarea id="codeNotes" spellcheck="false" placeholder="- built with vite + react&#10;- run it with npm run dev&#10;- keep the colours in src/theme.css">${esc(info.notes)}</textarea>
      <div class="bar"><span class="hint">lilith reads these before every task, and adds to them when she learns something lasting</span><button type="button" id="codeSaveNotes">save notes</button></div>`
  }
}
async function loadCodeProject(root) {
  $('#codeMsg').textContent = ''
  codeInfo = null
  $('#codeProj').hidden = true; $('#codePreview').hidden = true
  if (!root) return
  try {
    codeInfo = await getJ('/api/code/project?root=' + encodeURIComponent(root))
    $('#codeRoot').value = codeInfo.root
    $('#codeProj').hidden = false
    $('#codePreview').hidden = !(codeInfo.preview && S.settings.code?.on && S.settings.code.root === codeInfo.root)
    drawCodePane()
  } catch (e) { $('#codeMsg').textContent = e.message }
}
function openCode() {
  const c = S.settings.code || {}
  $('#codeRoot').value = c.root || ''
  $('#codeRun').checked = !!c.run
  $('#codeRecent').innerHTML = (c.recent || []).filter(r => r !== c.root).slice(0, 6).map(r => `<button type="button" data-root="${esc(r)}" title="${esc(r)}">${esc(folderName(r))}</button>`).join('')
  $('#codeOff').hidden = !c.on
  $('#codeOn').textContent = c.on ? 'save' : 'start coding'
  $('#codeDlg').showModal()
  loadCodeProject(c.root)
}
$('#codeBtn').onclick = openCode
$('#codeRecent').onclick = e => { const b = e.target.closest('[data-root]'); if (b) { $('#codeRoot').value = b.dataset.root; loadCodeProject(b.dataset.root) } }
$('#codeRoot').addEventListener('change', () => loadCodeProject($('#codeRoot').value.trim()))
$('#codePick').onclick = async () => {
  $('#codeMsg').textContent = 'pick a folder in the window that opened…'
  try { const r = await postJ('/api/code/pick', {}); $('#codeMsg').textContent = ''; if (r.root) { $('#codeRoot').value = r.root; loadCodeProject(r.root) } }
  catch (e) { $('#codeMsg').textContent = e.message }
}
$('#codeTabs').onclick = e => { const b = e.target.closest('[data-ct]'); if (b) { codeTab = b.dataset.ct; drawCodePane() } }
$('#codePane').addEventListener('click', async e => {
  const root = codeInfo?.root
  if (!root) return
  if (e.target.id === 'codeForget') {
    if (!await confirmIt(`forget ${folderName(root)}'s history?`, { help: 'every task lilith remembers for this project. the files and notes stay.', yes: 'forget it' })) return
    codeInfo = await getJ('/api/code/project?root=' + encodeURIComponent(root), { method: 'DELETE' }); drawCodePane()
  }
  if (e.target.id === 'codeSaveNotes') {
    try { codeInfo = await postJ('/api/code/project?root=' + encodeURIComponent(root), { notes: $('#codeNotes').value }); toast('notes saved'); drawCodePane() } catch (err) { toast(err.message, true) }
  }
})
$('#codeOn').onclick = async () => {
  const root = $('#codeRoot').value.trim()
  if (!root) return ($('#codeMsg').textContent = 'pick a project folder first')
  try { codeInfo = await getJ('/api/code/project?root=' + encodeURIComponent(root)) } catch (e) { return ($('#codeMsg').textContent = e.message) }
  const recent = [codeInfo.root, ...(S.settings.code?.recent || []).filter(r => r !== codeInfo.root)].slice(0, 8)
  const was = S.settings.code?.on && S.settings.code.root === codeInfo.root
  await saveSettings({ code: { on: true, root: codeInfo.root, run: $('#codeRun').checked, recent } })
  $('#codeDlg').close()
  const m = modelOf(S.settings.model)
  if (m && m.kind !== 'claude' && !m.caps.includes('tools')) toast(`${shortModel(m.name)} can't use tools, so it can't edit files. Pick one with the "web" badge, or Claude.`, true)
  if (!was) {
    say(`code mode: ${folderName(codeInfo.root)}. tell me what to build ⌨`); setMood('happy')
    if (vars.chat?.messages.length) newChat()
  }
}
$('#codeOff').onclick = async () => {
  await saveSettings({ code: { ...(S.settings.code || {}), on: false } })
  $('#codeDlg').close()
  say('back to normal chat. the code can wait')
}
$('#codePreview').onclick = () => window.open('/preview/' + (codeInfo?.preview || ''), '_blank')
