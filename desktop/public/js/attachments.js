// attachments: paste, drop, pick, snip, PDFs
import { vars, $, HER, REMOTE, S, askText, esc, getJ, icon, kfmt, pick, postJ, say, setMood, toast, touch } from './index.js'

export const input = $('#input')
if (touch) input.focus = () => {} // on a phone the keyboard comes up when you tap the box, not every time a chat opens
export function drawChips() {
  $('#chips').innerHTML = vars.pending.map((a, i) => a.kind === 'image'
    ? `<div class="chip${a.loading ? ' loading' : ''}"><img src="${esc(a.url)}" alt=""><span class="lbl">${a.note ? esc(a.note) : 'image'}</span><button type="button" class="rm" data-rm="${i}" aria-label="remove">${icon('x')}</button></div>`
    : `<div class="chip${a.loading ? ' loading' : ''}"><div class="fn"><b>${icon('file')}${esc(a.name)}</b>${a.loading ? 'reading…' : a.pdf ? `${a.pdf.pages} pages · ${kfmt(a.text.length)} chars` : `${kfmt(a.text.length)} chars${a.cut ? ' (cut)' : ''}`}</div>${a.pdf ? `<button type="button" class="pg" data-pages="${i}" title="send pages as pictures, so the model can see diagrams and snip them">${icon('image')}pages</button>` : ''}<button type="button" class="rm" data-rm="${i}" aria-label="remove">${icon('x')}</button></div>`).join('')
}
$('#chips').addEventListener('click', e => {
  const rm = e.target.closest('[data-rm]')
  if (rm) { vars.pending.splice(+rm.dataset.rm, 1); drawChips() }
  const pg = e.target.closest('[data-pages]')
  if (pg) pdfPages(vars.pending[+pg.dataset.pages])
})
const imgSize = url => new Promise((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = rej; i.src = url })
export async function addImageBlob(blob, note = '') {
  const a = { kind: 'image', url: URL.createObjectURL(blob), loading: true, note }
  vars.pending.push(a); drawChips()
  try {
    let type = blob.type
    if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) { blob = await toPng(blob); type = 'image/png' } // bmp etc.
    const [{ id }, size] = await Promise.all([getJ('/api/images', { method: 'POST', headers: { 'content-type': type }, body: blob }), imgSize(a.url)])
    Object.assign(a, { id, ...size, loading: false })
  } catch (e) { vars.pending.splice(vars.pending.indexOf(a), 1); toast(`couldn't add the image: ${e.message}`, true) }
  drawChips()
}
async function toPng(blob) {
  const bmp = await createImageBitmap(blob), c = document.createElement('canvas')
  c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0)
  return new Promise(r => c.toBlob(r, 'image/png'))
}
export const TEXT_MAX = () => Math.max(8000, Math.min(150000, (S.settings.ctx || 16384) * 4 * 0.5))
export async function addFile(file) {
  if (file.type.startsWith('image/')) return addImageBlob(file)
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return addPdf(file)
  let text = await file.text()
  if (text.slice(0, 4000).includes('\0')) return toast(`${file.name} is a binary file. I can read text, PDFs and images.`, true)
  const cut = text.length > TEXT_MAX()
  if (cut) text = text.slice(0, TEXT_MAX())
  vars.pending.push({ kind: 'file', name: file.name, text, cut }); drawChips()
}
let pdfjs = null
async function loadPdfjs() {
  if (!pdfjs) { pdfjs = await import('/vendor/pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs' }
  return pdfjs
}
async function addPdf(file) {
  const a = { kind: 'file', name: file.name, text: '', loading: true }
  vars.pending.push(a); drawChips()
  try {
    const lib = await loadPdfjs()
    const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise
    let text = ''
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent()
      text += `\n[page ${p}]\n` + tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' ').trim() + '\n'
      if (text.length > TEXT_MAX()) { a.cut = true; break }
    }
    Object.assign(a, { text: text.slice(0, TEXT_MAX()).trim(), pdf: { pages: doc.numPages, doc }, loading: false })
    if (text.replace(/\[page \d+\]|\s/g, '').length < 50 * doc.numPages) {
      toast(`${file.name} is mostly pictures (scanned?). Sending its first pages as images instead.`)
      await pdfPages(a, `1-${Math.min(doc.numPages, 4)}`)
    }
  } catch (e) { vars.pending.splice(vars.pending.indexOf(a), 1); toast(`couldn't read ${file.name}: ${e.message}`, true) }
  drawChips()
}
async function pdfPages(a, range) {
  const n = a.pdf.pages
  range ??= await askText('pages as pictures', { help: `Which pages of ${a.name} should go as pictures? (1-${n}, e.g. "3" or "2-5")`, value: n <= 3 ? `1-${n}` : '1-3' })
  if (!range) return
  const want = new Set()
  for (const part of range.split(/[,\s]+/)) {
    const [x, y] = part.split('-').map(Number)
    if (x) for (let p = x; p <= Math.min(n, y || x); p++) want.add(p)
  }
  const pages = [...want].filter(p => p >= 1 && p <= n).slice(0, 12)
  for (const p of pages) {
    const page = await a.pdf.doc.getPage(p)
    const vp = page.getViewport({ scale: Math.min(2, 1600 / page.getViewport({ scale: 1 }).width) })
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise
    await addImageBlob(await new Promise(r => c.toBlob(r, 'image/png')), `page ${p} of ${a.name}`)
  }
}
document.addEventListener('paste', e => {
  const files = [...(e.clipboardData?.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean)
  if (!files.length) return
  e.preventDefault()
  files.forEach(addFile)
  say(pick(HER.snipped))
})
export const composer = $('#composer')
addEventListener('dragover', e => { e.preventDefault(); composer.classList.add('drag') })
addEventListener('dragleave', e => { if (!e.relatedTarget) composer.classList.remove('drag') })
addEventListener('drop', e => { e.preventDefault(); composer.classList.remove('drag'); [...(e.dataTransfer?.files || [])].forEach(addFile) })
$('#attachBtn').onclick = () => $('#fileInput').click()
$('#fileInput').onchange = e => { [...e.target.files].forEach(addFile); e.target.value = '' }
export let snipCtrl = null
export async function doSnip() {
  if (REMOTE) return $('#fileInput').click() // the phone's camera and gallery stand in for snipping the PC's screen
  if (snipCtrl) { snipCtrl.abort(); return }
  snipCtrl = new AbortController()
  $('#snipBtn').classList.add('busy')
  say('drag a box around it. esc cancels ✂')
  try {
    const r = await postJ('/api/snip', {}, snipCtrl.signal)
    vars.pending.push({ kind: 'image', id: r.id, w: r.w, h: r.h, url: `/img/${r.id}` }); drawChips()
    say(pick(HER.snipped)); setMood('happy')
  } catch (e) { if (e.name !== 'AbortError') toast(e.message === 'no snip taken' ? 'no snip taken' : `snip failed: ${e.message}`, e.message !== 'no snip taken') }
  finally { snipCtrl = null; $('#snipBtn').classList.remove('busy'); focus(); input.focus() }
}
$('#snipBtn').onclick = doSnip
