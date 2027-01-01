// are you sure?
import { $ } from './index.js'

export function confirmIt(title, { help = '', yes = 'delete', danger = true } = {}) {
  const d = $('#yesDlg')
  $('#yesTitle').textContent = title
  $('#yesHelp').textContent = help; $('#yesHelp').hidden = !help
  $('#yesOk').textContent = yes; $('#yesOk').classList.toggle('danger', danger)
  d.returnValue = ''
  d.showModal(); $('#yesOk').focus()
  return new Promise(res => d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true }))
}
$('#yesDlg').addEventListener('click', e => { if (e.target === $('#yesDlg')) $('#yesDlg').close('no') })

// ---- a text box in a dialog (the standalone app has no prompt())
export function askText(title, { help = '', value = '' } = {}) {
  const d = $('#askDlg'), inp = $('#askInput')
  $('#askTitle').textContent = title
  $('#askHelp').textContent = help; $('#askHelp').hidden = !help
  inp.value = value
  d.returnValue = ''
  d.showModal(); inp.focus(); inp.select()
  return new Promise(res => d.addEventListener('close', () => res(d.returnValue === 'ok' ? inp.value.trim() || null : null), { once: true }))
}
$('#askInput').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#askDlg').close('ok') } }
