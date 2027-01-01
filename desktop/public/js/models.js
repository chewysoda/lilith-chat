// models
import { vars, $, S, esc, saveSettings, say, shortModel } from './index.js'

const capBadges = caps => `<span class="caps">${caps.includes('vision') ? '<span class="cap v" title="sees images">eyes</span>' : ''}${caps.includes('tools') ? '<span class="cap t" title="can search the web">web</span>' : ''}${caps.includes('thinking') ? '<span class="cap k" title="thinks first">think</span>' : ''}</span>`
export const modelOf = n => S.models.find(m => m.name === n)
export function drawModel() {
  const m = modelOf(S.settings.model)
  $('#modelName').textContent = shortModel(S.settings.model) || 'no model'
  $('#modelCaps').innerHTML = m ? capBadges(m.caps) : ''
  document.body.classList.toggle('claude', m?.kind === 'claude')
}
export function setModel(name, persist = true) {
  S.settings.model = name
  if (vars.chat) vars.chat.model = name
  drawModel()
  if (persist) saveSettings({ model: name })
}
$('#modelBtn').onclick = e => {
  e.stopPropagation()
  const menu = $('#modelMenu')
  if (!menu.hidden) return (menu.hidden = true)
  const groups = [['ollama', 'ollama · local'], ['llama', 'llama.cpp · local'], ['claude', 'claude · your claude code login']]
  menu.innerHTML = groups.map(([k, t]) => {
    const ms = S.models.filter(m => m.kind === k)
    return ms.length ? `<h4>${t}</h4>` + ms.map(m => `<button data-m="${esc(m.name)}" class="${m.name === S.settings.model ? 'cur' : ''}"><span class="n">${esc(shortModel(m.name))}</span>${capBadges(m.caps)}<span class="p">${esc([m.params, m.quant].filter(Boolean).join(' '))}</span></button>`).join('') : ''
  }).join('') + (S.ollama ? '' : '<h4 style="color:var(--blood)">ollama isn\'t answering. starting it… reopen this list in a bit</h4>')
  menu.hidden = false
}
$('#modelMenu').onclick = e => {
  const b = e.target.closest('[data-m]')
  if (!b) return
  setModel(b.dataset.m)
  $('#modelMenu').hidden = true
  const m = modelOf(b.dataset.m)
  say(m?.caps.includes('vision') ? `${shortModel(b.dataset.m)} now. it can see your snips ✂` : `${shortModel(b.dataset.m)} now. heads up: it can't see images`)
}
document.addEventListener('click', e => { if (!e.target.closest('#modelMenu')) $('#modelMenu').hidden = true })
