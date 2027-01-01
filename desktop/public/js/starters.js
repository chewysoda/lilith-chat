// empty-screen starters, keys
import {
  vars, $, REMOTE, closeMap, closeSearch, doSnip, drawCard, grade, listenCtrl, makeMap, newChat, openDone, openDrawer, openSearch, openTranslateTab,
  rv, selMenu, send, snipCtrl, stop, toggleFocus,
} from './index.js'

$('#empty').onclick = e => {
  const b = e.target.closest('[data-start]'); if (!b) return
  const v = b.dataset.start
  if (v === 'snip') return doSnip()
  if (v === 'tutor') { openDrawer('tutor'); return $('#studyTopic').focus() }
  send(v)
}
addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (document.querySelector('dialog[open]')) return
    if (!$('#lightbox').hidden) return ($('#lightbox').hidden = true)
    if (!$('#searchView').hidden) { if (!$('#svReader').hidden) { $('#svReader').hidden = true; $('#svResults').hidden = false; return $('#svInput').focus() } return closeSearch() }
    if (!$('#mapView').hidden) return closeMap()
    if (listenCtrl) return listenCtrl.abort()
    if (window.speechSynthesis?.speaking) return speechSynthesis.cancel()
    if (snipCtrl) return snipCtrl.abort()
    if (vars.gen) return stop()
    selMenu.hidden = true; $('#modelMenu').hidden = true
  }
  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); return $('#searchView').hidden ? openSearch(getSelection().toString().trim().slice(0, 200)) : closeSearch() }
  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat() }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); doSnip() }
  if (e.ctrlKey && e.key.toLowerCase() === 'j' && !REMOTE) { e.preventDefault(); openTranslateTab() }
  if (e.ctrlKey && e.key.toLowerCase() === 'b') { e.preventDefault(); $('#drawerBtn').click() }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); return makeMap() }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'e') { e.preventDefault(); return openDone() }
  if (e.ctrlKey && e.key.toLowerCase() === 'm') { e.preventDefault(); $('#modelBtn').click() }
  if (e.ctrlKey && e.key === '.') { e.preventDefault(); toggleFocus() }
  if (e.ctrlKey && e.key === '/') { e.preventDefault(); $('#helpDlg').showModal() }
  if (rv && !$('#review').hidden && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
    if (e.key === ' ') { e.preventDefault(); rv.flipped = !rv.flipped; drawCard() }
    if (rv.flipped && /^[1-4]$/.test(e.key)) grade(+e.key)
  }
})
