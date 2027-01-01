// your sources: sites and saved pages
import { vars, $, S, confirmIt, drawTop, esc, getJ, icon, kfmt, postJ, say, setMood, toast } from './index.js'

const busySrc = e => e.status === 'reading' || e.status === 'crawling'
function srcInfo(e) {
  if (e.status === 'reading') return { cls: 'busy', text: 'reading the page…' }
  if (e.status === 'crawling') return { cls: 'busy', text: `crawling… ${e.progress?.done || 0}/${e.progress?.max || '?'} pages` }
  if (e.status === 'error' && !e.pages) return { cls: 'err', text: e.error || "couldn't read it" }
  const saved = e.pages ? `${e.pages} page${e.pages === 1 ? '' : 's'} saved · ${kfmt(e.chars)} chars${e.vectors ? ' · indexed by meaning' : ''}` : ''
  if (e.kind === 'site') return { cls: '', text: [S.settings.webcfg?.siteMode === 'only' ? 'searches stick to this site' : S.settings.webcfg?.siteMode === 'off' ? 'not used in searches' : 'searches rank this site first', saved, e.error && e.error !== 'stopped' ? `last crawl: ${e.error}` : ''].filter(Boolean).join(' · ') }
  return { cls: '', text: saved || 'not read yet' }
}
function drawSources() {
  $('#srcList').innerHTML = vars.sources.map(e => {
    const inf = srcInfo(e)
    const acts = e.kind === 'site'
      ? (e.status === 'crawling' ? `<button type="button" data-act="stop">stop</button>`
        : `<select data-max title="how many pages to read"><option>10</option><option selected>25</option><option>50</option><option>100</option></select><button type="button" data-act="crawl" title="read this site's pages into your library">${e.pages ? 'recrawl' : 'crawl'}</button>`)
      : `<button type="button" data-act="refresh" title="read it again"${busySrc(e) ? ' disabled' : ''}>refresh</button>`
    return `<div class="src${e.on ? '' : ' off'}" data-id="${e.id}">
      <button type="button" class="kind ${e.kind}" data-act="kind" title="click to switch: a site is searched, a page is read and saved">${e.kind}</button>
      <div class="what"><b>${esc(e.title || e.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</b><a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.url)}</a></div>
      <div class="acts">${acts}<input type="checkbox" data-act="on" title="use this source"${e.on ? ' checked' : ''}><button type="button" class="del" data-act="del" title="remove">${icon('x')}</button></div>
      <div class="info ${inf.cls}">${esc(inf.text)}</div></div>`
  }).join('')
  drawSrcBtn()
  clearTimeout(vars.srcPoll)
  if (vars.sources.some(busySrc)) vars.srcPoll = setTimeout(loadSources, 1500) // reading or crawling: keep the list live
}
function drawSrcBtn() {
  const sites = vars.sources.filter(e => e.kind === 'site' && e.on).length, pages = vars.sources.reduce((a, e) => a + (e.on ? e.pages : 0), 0)
  $('#srcCount').innerHTML = vars.sources.length ? `sources <span class="n">${[sites && `${sites} site${sites === 1 ? '' : 's'}`, pages && `${pages} page${pages === 1 ? '' : 's'}`].filter(Boolean).join(' · ') || vars.sources.length}</span>` : 'sources'
}
export async function loadSources() {
  try {
    const r = await getJ('/api/sources')
    vars.sources = r.entries
    $('#srcEmbed').textContent = r.embedModel ? `ranking by meaning with ${r.embedModel}` : 'tip: ollama pull nomic-embed-text and it ranks by meaning too'
    drawSources(); drawTop()
  } catch (e) { toast(e.message, true) }
}
export function openSources() {
  if ($('#settings').open) $('#settings').close('cancel')
  $('#srcMsg').textContent = ''
  $('#sources').showModal(); loadSources()
  setTimeout(() => $('#srcPaste').focus(), 30)
}
$('#srcBtn').onclick = openSources
$('#sources').addEventListener('close', () => clearTimeout(vars.srcPoll))
async function addSources() {
  const text = $('#srcPaste').value.trim()
  if (!text) return $('#srcPaste').focus()
  try {
    const r = await postJ('/api/sources', { text })
    vars.sources = r.entries; drawSources()
    $('#srcMsg').textContent = !r.found ? "no links in there. try harder." : [r.added.length && `added ${r.added.length}`, r.dupes.length && `${r.dupes.length} already saved`].filter(Boolean).join(' · ')
    if (r.added.length) { $('#srcPaste').value = ''; say(r.added.length > 1 ? `${r.added.length} new sources. look at you, doing research ♱` : 'saved. i\'ll actually read it, unlike you'); setMood('happy', 4000) }
  } catch (e) { toast(e.message, true) }
}
$('#srcAdd').onclick = addSources
$('#srcPaste').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addSources() } })
$('#srcList').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'), row = e.target.closest('.src')
  if (!b || !row || b.tagName === 'SELECT' || b.type === 'checkbox') return
  const id = row.dataset.id, src = vars.sources.find(x => x.id === id), act = b.dataset.act
  try {
    let r
    if (act === 'del') r = await getJ(`/api/sources/${id}`, { method: 'DELETE' })
    else if (act === 'kind') r = await getJ(`/api/sources/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: src.kind === 'site' ? 'page' : 'site' }) })
    else if (act === 'crawl') r = await postJ(`/api/sources/${id}/crawl`, { max: +row.querySelector('[data-max]').value })
    else r = await postJ(`/api/sources/${id}/${act}`, {})
    vars.sources = r.entries; drawSources()
  } catch (err) { toast(err.message, true) }
})
$('#srcList').addEventListener('change', async e => {
  if (e.target.dataset.act !== 'on') return
  const id = e.target.closest('.src').dataset.id
  try { vars.sources = (await getJ(`/api/sources/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: e.target.checked }) })).entries; drawSources() } catch (err) { toast(err.message, true) }
})
$('#srcClear').onclick = async () => {
  if (!vars.sources.length || !await confirmIt(`remove all ${vars.sources.length} sources?`, { help: 'and everything saved from them.', yes: 'remove all' })) return
  try { vars.sources = (await getJ('/api/sources', { method: 'DELETE' })).entries; drawSources() } catch (e) { toast(e.message, true) }
}
async function trySources() {
  const query = $('#srcTry').value.trim()
  if (!query) return $('#srcTry').focus()
  $('#srcTryOut').textContent = 'looking…'
  try {
    const r = await postJ('/api/sources/search', { query })
    $('#srcTryOut').innerHTML = r.hits.length ? r.text.split(/\n(?=### )/).map(block => {
      const [head, url, ...rest] = block.replace(/^### /, '').split('\n')
      return `<h4>${esc(head)}</h4><a href="${esc(url)}" target="_blank" rel="noopener" class="hint">${esc(url)}</a>\n${esc(rest.join('\n').slice(0, 1200))}`
    }).join('') : 'nothing in your sources matches that.'
  } catch (e) { $('#srcTryOut').textContent = e.message }
}
$('#srcTryGo').onclick = trySources
$('#srcTry').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); trySources() } })
