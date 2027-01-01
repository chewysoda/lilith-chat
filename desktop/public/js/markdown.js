// markdown with math, snips and pictures
import { vars, $, $$, esc, getJ, toast } from './index.js'

marked.use({ gfm: true, breaks: false })
export const picCache = new Map() // query -> { images, i } | 'loading' | { error }
export function labelMap() {
  const m = {}
  for (const msg of vars.chat?.messages || []) for (const im of msg.images || []) m[im.label] = im
  return m
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
function parseBox(s) {
  let n = (s.match(/-?\d+(\.\d+)?/g) || []).map(Number)
  if (n.length < 4) return null
  if (n.slice(0, 4).every(v => v <= 1)) n = n.map(v => v * 1000) // 0-1 fractions
  let [x1, y1, x2, y2] = n.map(v => clamp(v, 0, 1000) / 1000)
  if (x2 < x1) [x1, x2] = [x2, x1]
  if (y2 < y1) [y1, y2] = [y2, y1]
  if (x2 - x1 < 0.02) x2 = Math.min(1, x1 + 0.02)
  if (y2 - y1 < 0.02) y2 = Math.min(1, y1 + 0.02)
  return { x1, y1, x2, y2 }
}
// web pictures the model points at: their size once loaded, so a snip of one can be laid out
const webSize = new Map() // proxied url -> { w, h } | 'loading' | 'bad'
export const proxied = u => '/api/proxy?u=' + encodeURIComponent(u)
// small models copy the example's placeholder ("search words") instead of naming the thing: search the caption then
const PLACEHOLDER = /^(search[ _-]?(words|terms|query)|query|keywords?|words|image|picture|photo|\.\.\.|…)$/i
const searchFor = (q, caption) => { q = q.trim(); return !q || PLACEHOLDER.test(q) ? (caption || '').trim() || 'photo' : q }
function directive(kind, rest, caption, labels) {
  const cap = caption ? esc(caption.trim()) : ''
  const web = /^(https?:\/\/\S+)\s*(.*)$/i.exec(rest.trim())
  if (kind === 'gallery') {
    const q = searchFor(web ? '' : rest, caption)
    return `<figure class="gallery" data-q="${esc(q)}"><div class="tiles"><div class="wait">finding pictures of “${esc(q)}”…</div></div>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>`
  }
  if (kind === 'side') {
    if (web) return `<figure class="pic side" data-src="${esc(proxied(web[1]))}" data-cap="${cap}"><div class="frame"><img src="${esc(proxied(web[1]))}" alt="${cap}"></div><figcaption>${cap}</figcaption></figure>`
    return `<figure class="pic side" data-q="${esc(searchFor(rest, caption))}"><div class="frame"><div class="wait">finding a picture…</div></div><figcaption>${cap}</figcaption></figure>`
  }
  if (kind === 'pic') {
    if (web) return `<figure class="pic" data-src="${esc(proxied(web[1]))}" data-cap="${cap}"><div class="frame"><img src="${esc(proxied(web[1]))}" alt="${cap}"></div><figcaption>${cap}</figcaption></figure>`
    const q = searchFor(rest, caption)
    return `<figure class="pic" data-q="${esc(q)}"><div class="frame"><div class="wait">finding a picture of “${esc(q)}”…</div></div><figcaption>${cap}</figcaption></figure>`
  }
  let im, b
  if (web) {
    const src = proxied(web[1])
    b = parseBox(web[2]) || { x1: 0, y1: 0, x2: 1, y2: 1 }
    const size = webSize.get(src)
    // not measured yet: a placeholder that hydrate() swaps for the real thing
    if (!size || size === 'loading') return `<figure class="websnip" data-src="${esc(src)}" data-raw="${esc(JSON.stringify([kind, rest, caption || '']))}"><div class="frame pending"><div class="wait">loading the picture…</div></div><figcaption>${cap}</figcaption></figure>`
    if (size === 'bad') return `<figure class="pic" data-q="${esc((caption || '').trim() || 'diagram')}"><div class="frame"><div class="wait">finding a picture…</div></div><figcaption>${cap}</figcaption></figure>`
    im = { src, w: size.w, h: size.h, label: 'web' }
  } else {
    const m = /^(img\d+)\s*[:,]?\s*(.*)$/i.exec(rest.trim())
    im = m && labels[m[1].toLowerCase()]
    b = m && parseBox(m[2])
    if (!im || !b) return `<span class="bad-ref">[${esc(kind)} ${esc(rest)}${im ? '' : ' · no such image'}]</span>`
    im = { ...im, src: `/img/${im.id}` }
  }
  const data = `data-src="${esc(im.src)}" data-box="${b.x1},${b.y1},${b.x2},${b.y2}" data-cap="${cap}" data-label="${esc(im.label)}"`
  const lb = `<span class="lb">${esc(im.label)}</span>`
  if (kind === 'mark') {
    return `<figure class="mark" ${data}><div class="wrap"><img src="${esc(im.src)}" alt=""><div class="box" style="left:${b.x1 * 100}%;top:${b.y1 * 100}%;width:${(b.x2 - b.x1) * 100}%;height:${(b.y2 - b.y1) * 100}%"></div></div><figcaption>${lb}${cap}</figcaption></figure>`
  }
  // models' boxes run tight (and small ones are off by a bit): give the cut-out some room
  const padX = 0.04 + (b.x2 - b.x1) * 0.08, padY = 0.04 + (b.y2 - b.y1) * 0.08
  b.x1 = Math.max(0, b.x1 - padX); b.x2 = Math.min(1, b.x2 + padX); b.y1 = Math.max(0, b.y1 - padY); b.y2 = Math.min(1, b.y2 + padY)
  const bw = b.x2 - b.x1, bh = b.y2 - b.y1
  const aspect = (bw * im.w) / (bh * im.h)
  // its real pixel size (small cut-outs scaled up a bit), no taller than 360px, no wider than 620px
  const width = Math.round(Math.max(160, Math.min(620, Math.max(240, bw * im.w), 360 * aspect)))
  const pos = (a, w) => w >= 0.999 ? 0 : (a / (1 - w)) * 100
  return `<figure class="snip" ${data}><div class="crop" style="width:${width}px;aspect-ratio:${aspect.toFixed(4)};background-image:url('${esc(im.src)}');background-size:${100 / bw}% ${100 / bh}%;background-position:${pos(b.x1, bw)}% ${pos(b.y1, bh)}%"></div><figcaption>${lb}${cap}</figcaption></figure>`
}
export function renderMd(text, labels = labelMap()) {
  const slots = []
  const slot = html => `@@L${slots.push(html) - 1}@@`
  const fig = html => `@@F${slots.push(html) - 1}@@`
  const math = (tex, display) => { try { return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore' }) } catch { return esc(tex) } }
  // only outside code: math, and [[snip|mark|pic|side|gallery …]]
  const parts = String(text).split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/g)
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i]
      .replace(/\[\[\s*(snip|mark|pic|side|gallery)\s+([^\]|]+?)\s*(?:\|\s*([^\]]*?))?\s*\]\]/gi, (_, k, r, c) => fig(directive(k.toLowerCase(), r, c, labels)))
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => slot(math(t, true)))
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => slot(math(t, true)))
      .replace(/\\\((.+?)\\\)/g, (_, t) => slot(math(t, false)))
      // "$ \text{a} + b $": spaced dollars are usually money, but not with a LaTeX command inside
      .replace(/(?<![\\$\w])\$\s+([^$\n]*\\[a-zA-Z]+[^$\n]*?)\s+\$(?![\w$])/g, (_, t) => slot(math(t, false)))
      .replace(/(?<![\\$\w])\$(?![\s$])([^$\n]+?)(?<![\s\\])\$(?![\w$])/g, (all, t) => /^\d+([.,]\d+)?$/.test(t.trim()) ? all : slot(math(t, false)))
  }
  let html = DOMPurify.sanitize(marked.parse(parts.join('')), { ADD_ATTR: ['target'] })
  html = html.replace(/<p>\s*((?:@@F\d+@@\s*)+)/g, '$1<p>').replace(/<p>\s*<\/p>/g, '').replace(/@@[LF](\d+)@@/g, (_, n) => slots[+n] ?? '')
  return html
}
export function hydrate(el) {
  for (const pre of $$('pre', el)) {
    if (pre.querySelector('.head')) continue
    const code = pre.querySelector('code')
    const lang = (/language-([\w+#-]+)/.exec(code?.className || '') || [])[1] || ''
    if (code && !code.dataset.hl) { try { hljs.highlightElement(code) } catch {} code.dataset.hl = 1 }
    const head = document.createElement('div')
    head.className = 'head'; head.innerHTML = `<span>${esc(lang || 'code')}</span><button>copy</button>`
    head.querySelector('button').onclick = () => { navigator.clipboard.writeText(code?.innerText || ''); toast('copied') }
    pre.prepend(head)
  }
  for (const t of $$('table', el)) if (!t.parentElement.classList.contains('tablewrap')) { const w = document.createElement('div'); w.className = 'tablewrap'; t.replaceWith(w); w.append(t) }
  for (const a of $$('a', el)) { a.target = '_blank'; a.rel = 'noreferrer' }
  for (const img of $$('img', el)) {
    const src = img.getAttribute('src') || ''
    if (/^https?:/.test(src)) img.src = '/api/proxy?u=' + encodeURIComponent(src)
    if (!img.closest('figure')) {
      img.onclick = () => lightbox(img.src, img.alt)
      // models make up image links: a dead one becomes a picture search for its description
      if (/^https?:/.test(src) && img.alt.trim()) img.onerror = () => { const f = picFigure(img.alt); img.replaceWith(f); hydratePic(f) }
    }
  }
  for (const f of $$('figure.snip, figure.mark', el)) f.onclick = () => lightbox(f.dataset.src, f.dataset.label === 'web' ? f.dataset.cap : `${f.dataset.label} · ${f.dataset.cap}`, f.dataset.box.split(',').map(Number))
  for (const f of $$('figure.websnip', el)) measureWeb(f)
  for (const f of $$('figure.pic', el)) hydratePic(f)
  for (const f of $$('figure.gallery', el)) hydrateGallery(f)
}
// a web picture a snip or mark points at: measure it, then draw the real figure (a dead link becomes a picture search)
function measureWeb(f) {
  const src = f.dataset.src
  const redraw = () => {
    for (const x of $$('figure.websnip').filter(x => x.dataset.src === src)) {
      const [kind, rest, cap] = JSON.parse(x.dataset.raw)
      const tmp = document.createElement('div')
      tmp.innerHTML = directive(kind, rest, cap, {})
      const nf = tmp.firstElementChild
      x.replaceWith(nf); if (nf.parentElement) hydrate(nf.parentElement)
    }
  }
  if (webSize.get(src) && webSize.get(src) !== 'loading') return redraw()
  if (webSize.get(src) === 'loading') return
  webSize.set(src, 'loading')
  const img = new Image()
  img.onload = () => { webSize.set(src, { w: img.naturalWidth, h: img.naturalHeight }); redraw() }
  img.onerror = () => { webSize.set(src, 'bad'); redraw() }
  img.src = src
}
// for the PDF: every web picture measured before the page is laid out
export async function settleWeb(root) {
  for (let i = 0; i < 3 && $$('figure.websnip', root).length; i++) {
    await Promise.all($$('figure.websnip', root).map(f => new Promise(done => {
      const src = f.dataset.src, s = webSize.get(src)
      const swap = () => { const [k, r, c] = JSON.parse(f.dataset.raw); const t = document.createElement('div'); t.innerHTML = directive(k, r, c, {}); f.replaceWith(t.firstElementChild); done() }
      if (s && s !== 'loading') return swap()
      const img = new Image()
      img.onload = () => { webSize.set(src, { w: img.naturalWidth, h: img.naturalHeight }); swap() }
      img.onerror = () => { webSize.set(src, 'bad'); swap() }
      img.src = src
    })))
  }
}
export function picFigure(q, cap = q) {
  const f = document.createElement('figure')
  f.className = 'pic'; f.dataset.q = q.trim().slice(0, 120)
  f.innerHTML = `<div class="frame"><div class="wait">finding a picture…</div></div><figcaption>${esc(cap)}</figcaption>`
  return f
}
function lookup(q) {
  picCache.set(q, 'loading')
  getJ('/api/imagesearch?q=' + encodeURIComponent(q))
    .then(j => picCache.set(q, j.images?.length ? { images: j.images, i: 0 } : { error: j.error || 'no pictures found' }))
    .catch(e => picCache.set(q, { error: e.message }))
    .finally(() => rehydrate(q))
}
function rehydrate(q) {
  $$('figure.pic').filter(x => x.dataset.q === q).forEach(hydratePic)
  $$('figure.gallery').filter(x => x.dataset.q === q).forEach(hydrateGallery)
}
// a row of photos from one search; a gallery with nothing to show disappears instead of showing an error
function hydrateGallery(f) {
  const q = f.dataset.q, c = picCache.get(q), tiles = f.querySelector('.tiles')
  if (!c) return lookup(q)
  if (c === 'loading' || f.dataset.done) return
  if (c.error) { f.hidden = true; return }
  f.dataset.done = 1
  const ims = c.images.slice(0, 4)
  const count = () => { const n = $$('.tile:not([hidden])', tiles).length; tiles.className = `tiles n${n}`; f.hidden = !n }
  tiles.innerHTML = ims.map(im => `<button type="button" class="tile"><img src="/api/proxy?u=${encodeURIComponent(im.image)}" alt="${esc(im.title || '')}"></button>`).join('')
  $$('.tile', tiles).forEach((b, i) => {
    const img = b.querySelector('img'), im = ims[i]
    img.onerror = () => { b.hidden = true; count() }
    b.onclick = () => lightbox(img.src, im.title || f.querySelector('figcaption')?.textContent || '')
  })
  count()
}
function hydratePic(f) {
  if (f.dataset.src) {
    const img = f.querySelector('img')
    if (img && !img.dataset.ok) {
      img.dataset.ok = 1
      img.onclick = () => lightbox(img.src, f.dataset.cap)
      img.onerror = () => { const n = picFigure(f.dataset.cap || 'diagram', f.dataset.cap || ''); f.replaceWith(n); hydratePic(n) }
    }
    return
  }
  const q = f.dataset.q, c = picCache.get(q)
  const frame = f.querySelector('.frame')
  if (!c) return lookup(q)
  if (c === 'loading') return
  if (c.error) { frame.innerHTML = `<div class="wait">no picture: ${esc(c.error)}</div>`; return }
  const im = c.images[c.i]
  frame.innerHTML = `<img src="/api/proxy?u=${encodeURIComponent(im.image)}" alt="${esc(im.title)}"><div class="nav">${c.images.length > 1 ? `<button data-d="-1" title="another picture">‹</button><button data-d="1" title="another picture">›</button>` : ''}</div>`
  const img = frame.querySelector('img')
  img.onerror = () => { if (c.images.length > 1 && !img.dataset.skip) { img.dataset.skip = 1; c.images.splice(c.i, 1); c.i %= c.images.length; rehydrate(q) } else frame.innerHTML = `<div class="wait">picture wouldn't load</div>` }
  img.onclick = () => lightbox(img.src, im.title)
  for (const b of $$('.nav button', frame)) b.onclick = e => { e.stopPropagation(); c.i = (c.i + +b.dataset.d + c.images.length) % c.images.length; rehydrate(q) }
  let cap = f.querySelector('figcaption')
  cap.querySelector('a')?.remove()
  if (im.page) { const a = document.createElement('a'); a.href = im.page; a.target = '_blank'; a.rel = 'noreferrer'; try { a.textContent = new URL(im.page).hostname.replace(/^www\./, '') } catch { a.textContent = 'source' } cap.append(a) }
}
export function lightbox(src, cap = '', box = null) {
  const lb = $('#lightbox'), inner = lb.querySelector('.lb-inner')
  inner.innerHTML = `<div class="wrap"><img src="${esc(src)}" alt="">${box ? `<div class="box" style="left:${box[0] * 100}%;top:${box[1] * 100}%;width:${(box[2] - box[0]) * 100}%;height:${(box[3] - box[1]) * 100}%"></div>` : ''}</div>${cap ? `<div class="cap">${esc(cap)}</div>` : ''}`
  lb.hidden = false
}
$('#lightbox').onclick = () => { $('#lightbox').hidden = true }
