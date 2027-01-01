// settings
import {
  vars, $, REMOTE, S, confirmIt, drawCode, esc, getJ, icon, kfmt, modelOf, openDrawer, openSources, pomo, pomoReset, postJ, streakLine, toast,
} from './index.js'

export async function saveSettings(patch) {
  Object.assign(S.settings, patch)
  try { S.settings = await postJ('/api/settings', patch) } catch (e) { toast(e.message, true) }
  drawTop()
}
const WEB_LABEL = { auto: 'web: auto', always: 'web: always', off: 'web: off' }
export function drawTop() {
  const w = S.settings.webcfg || {}, onlyMine = w.siteMode === 'only' && vars.sources.some(e => e.kind === 'site' && e.on)
  const extra = [onlyMine && 'your sites', w.fresh && `past ${w.fresh}`, w.depth && w.depth !== 'normal' && w.depth].filter(Boolean)
  $('#webBtn').innerHTML = icon('globe') + esc(WEB_LABEL[S.settings.web] || WEB_LABEL.auto) + (S.settings.web !== 'off' && extra.length ? `<span class="sub">${esc(extra.join(' · '))}</span>` : '')
  $('#webBtn').classList.toggle('off', S.settings.web === 'off')
  const st = S.settings.study || {}
  drawCode()
  $('#studyChip').hidden = !st.topic
  $('#studyChip').innerHTML = `${icon('cap')}<span class="lbl">${esc(st.topic)}</span> <span class="sub">${esc(st.style || 'tutor')}</span>`
  drawStatus()
}
$('#webBtn').onclick = () => { const order = ['auto', 'always', 'off']; saveSettings({ web: order[(order.indexOf(S.settings.web) + 1) % 3] }) }
$('#studyChip').onclick = () => openDrawer('tutor')
export function drawStatus() {
  const m = modelOf(S.settings.model)
  const c = vars.chat?.claude
  $('#status').innerHTML = `<div><span class="dot ${S.ollama ? 'ok' : 'bad'}"></span>ollama ${S.ollama ? 'up' : 'down'}</div>
    <div><b>search</b> ${esc(S.engine || '…')}</div>
    ${m?.kind === 'claude' && c?.window ? `<div><b>context</b> ${kfmt(c.ctx || 0)}/${kfmt(c.window)} · $${(c.cost || 0).toFixed(2)}</div>` : ''}
    ${m && m.kind !== 'claude' ? `<div><b>context</b> ${kfmt(S.settings.ctx || 0)} tokens</div>` : ''}
    ${streakLine()}`
}
// ---- the phone section of settings: a switch, and a QR code the phone app scans
async function drawPair(change) {
  if (REMOTE) return
  let r
  try { r = change ? await postJ('/api/remote', change) : await getJ('/api/remote') } catch (e) { return toast(e.message, true) }
  $('#sRemote').checked = r.enabled
  $('#sRemoteHint').textContent = r.enabled ? (r.running ? `on, port ${r.port}` : `couldn't open port ${r.port}`) : ''
  $('#pairBox').hidden = !r.enabled
  if (!r.enabled) return
  const q = qrcode(0, 'M'); q.addData(r.link); q.make()
  $('#pairQr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 16, scalable: true })
  $('#pairAddrs').innerHTML = r.addresses.length ? r.addresses.map(a => `<div><code>${esc(a.ip)}:${r.port}</code> <small>${a.tailscale ? 'Tailscale: works anywhere' : 'this Wi-Fi only'}</small></div>`).join('')
    : '<div class="hint">no network found. connect this PC to Wi-Fi first</div>'
  $('#pairTok').textContent = r.token
  $('#pairFw').onclick = () => { navigator.clipboard.writeText(`New-NetFirewallRule -DisplayName "lilith remote" -Direction Inbound -Protocol TCP -LocalPort ${r.port} -Action Allow -RemoteAddress 100.64.0.0/10,LocalSubnet`); toast('copied. paste it into PowerShell (run as admin)') }
}
$('#sRemote').onchange = async e => { await drawPair({ enabled: e.target.checked }); $('#phoneSet').scrollIntoView({ block: 'center' }) }
$('#pairNew').onclick = async () => { if (await confirmIt('make a new token?', { help: 'phones paired with the old one stop working until they scan the new code.', yes: 'new token' })) drawPair({ newToken: true }) }
if (REMOTE) { $('#phoneSet').remove(); $('#pairBtn').remove() }

function openSettings() {
  const pairDrawn = drawPair()
  const s = S.settings
  $('#sSass').checked = !!s.sass; $('#sWeb').value = s.web || 'auto'
  $('#sThink').value = s.think === true ? 'on' : s.think === false ? 'off' : 'auto'
  $('#sShowThink').checked = !!s.showThinking; $('#sCtx').value = String(s.ctx || 16384)
  $('#sTemp').value = s.temperature ?? ''; $('#sSystem').value = s.system || ''
  $('#sWork').value = s.pomodoro?.work || 25; $('#sRest').value = s.pomodoro?.rest || 5
  const w = s.webcfg || {}
  $('#sDepth').value = w.depth || 'normal'; $('#sFresh').value = w.fresh || ''; $('#sSiteMode').value = w.siteMode || 'prefer'
  $('#sBlocked').value = (w.blocked || []).join(', '); $('#sLibrary').checked = w.library !== false; $('#sEmbed').checked = w.embed !== 'off'
  $('#sEmbedHint').textContent = ''
  getJ('/api/sources').then(r => { $('#sEmbedHint').textContent = r.embedModel ? `using ${r.embedModel}` : 'needs an embedding model: ollama pull nomic-embed-text' }).catch(() => {})
  $('#settings').showModal()
  return pairDrawn
}
$('#settingsBtn').onclick = openSettings
$('#pairBtn')?.addEventListener('click', async () => {
  await openSettings()
  $('#phoneSet').scrollIntoView({ block: 'center' })
  if (!$('#sRemote').checked) $('#sRemote').focus()
})
$('#sSources').onclick = () => openSources()
$('#settings').addEventListener('close', () => {
  if ($('#settings').returnValue !== 'ok') return
  const t = $('#sThink').value
  saveSettings({
    sass: $('#sSass').checked, web: $('#sWeb').value, think: t === 'on' ? true : t === 'off' ? false : null, showThinking: $('#sShowThink').checked,
    ctx: +$('#sCtx').value || S.settings.ctx, temperature: $('#sTemp').value === '' ? null : +$('#sTemp').value, system: $('#sSystem').value.trim(),
    pomodoro: { work: Math.max(1, +$('#sWork').value || 25), rest: Math.max(1, +$('#sRest').value || 5) },
    webcfg: { ...(S.settings.webcfg || {}), depth: $('#sDepth').value, fresh: $('#sFresh').value, siteMode: $('#sSiteMode').value,
      blocked: $('#sBlocked').value, library: $('#sLibrary').checked, embed: $('#sEmbed').checked ? 'auto' : 'off' },
  })
  if (!pomo.running) pomoReset()
})
