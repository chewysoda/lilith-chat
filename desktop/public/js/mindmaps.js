// mind maps
import {
  vars, $, PHONE, S, askText, chatSource, confirmIt, esc, getJ, hydrate, icon, newId, openDrawer, postJ, putJ, renderMd, saveNote, say, send,
  setMood, shortModel, toast,
} from './index.js'

// A map is { id, title, root, links, detail, web, chat, created }; a node is { label, note?, detail?, kind?, children? }.
export let maps = []
export async function loadMaps() { try { maps = await getJ('/api/maps') } catch { maps = [] } }
export const saveMaps = () => putJ('/api/maps', maps).catch(e => toast(e.message, true))
const countNodes = n => n ? 1 + (n.children || []).reduce((a, c) => a + countNodes(c), 0) : 0
export function drawMaps() {
  $('#mapsList').innerHTML = maps.length ? maps.map((m, i) => `<div class="map-row" data-map="${i}"><span class="t">${icon('tree')}${esc(m.title)}</span><span class="d">${countNodes(m.root)} nodes · ${new Date(m.created).toLocaleDateString()}</span><span class="x" data-delmap="${i}" title="delete" aria-label="delete map">${icon('x')}</span></div>`).join('')
    : '<div class="empty-note">no mind maps yet. make one from this chat or any topic (Ctrl Shift M)</div>'
}
$('#mapsList').onclick = async e => {
  const d = e.target.closest('[data-delmap]')
  if (d) { e.stopPropagation(); if (await confirmIt(`delete "${maps[+d.dataset.delmap].title}"?`, { help: `the whole mind map, ${countNodes(maps[+d.dataset.delmap].root)} nodes.`, yes: 'delete map' })) { maps.splice(+d.dataset.delmap, 1); saveMaps(); drawMaps() } return }
  const r = e.target.closest('[data-map]')
  if (r) openMap(maps[+r.dataset.map])
}
const KINDS = { concept: '◆', process: '⟳', example: '✎', formula: '∑', fact: '•', person: '☺', date: '◷', cause: '↣', effect: '⇒', warning: '⚠' }
// what the model sent, made safe: labels are text, unknown kinds dropped, empty nodes gone
function cleanNode(n, depth = 0) {
  if (!n || typeof n !== 'object') return null
  const label = String(n.label ?? '').replace(/\s+/g, ' ').trim()
  if (!label) return null
  const out = { label: label.slice(0, 90) }
  const note = String(n.note ?? '').trim(), detail = String(n.detail ?? '').trim()
  if (note) out.note = note
  if (detail && detail !== note) out.detail = detail
  if (KINDS[n.kind]) out.kind = n.kind
  const kids = Array.isArray(n.children) && depth < 10 ? n.children.map(c => cleanNode(c, depth + 1)).filter(Boolean) : []
  if (kids.length) out.children = kids
  return out
}
const cleanLinks = ls => (Array.isArray(ls) ? ls : []).filter(l => l && l.from && l.to && String(l.from).trim().toLowerCase() !== String(l.to).trim().toLowerCase())
  .map(l => ({ from: String(l.from).trim(), to: String(l.to).trim(), ...(l.label ? { label: String(l.label).trim().slice(0, 40) } : {}) })).slice(0, 16)
// any model builds the map in small steps on the server (outline, each branch, links, details); it streams in,
// so the map opens as soon as the outline exists and grows while you look at it
let mapBuilding = null
export async function makeMap({ topic = $('#mapTopic').value.trim(), open = true, web = $('#mapWeb').checked, detail = $('#mapDetail').value, source = '' } = {}) {
  openDrawer('map')
  if (!S.settings.model) return toast('pick a model first', true)
  if (mapBuilding) return toast('already drawing a map. patience')
  const passed = !!source
  source ||= topic ? '' : chatSource()
  if (!topic && !source) return toast('give it a topic, or chat about something first')
  const query = web ? (topic || vars.chat?.title || '') : ''
  const busy = $('#mapBusy'), ctrl = new AbortController()
  let m = null
  const status = text => {
    busy.innerHTML = `<div class="busy-note">${esc(shortModel(S.settings.model))}: ${esc(text)} <button class="mb-stop">stop</button></div>`
    busy.querySelector('.mb-stop').onclick = () => ctrl.abort()
    if (m) { mv.deepening = { map: m, text }; if (mv.map === m) mapCount() }
  }
  mapBuilding = ctrl
  setMood('thinking', 600000); say('drawing your map. one branch at a time ✺')
  status('starting…')
  try {
    const res = await fetch('/api/mapbuild', { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: S.settings.model, topic, source, detail, web: !!query, query }) })
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`)
    const rd = res.body.getReader(), dec = new TextDecoder()
    let buf = '', final = null
    const take = j => {
      if (j.error) throw new Error(j.error)
      const got = j.map || j.done
      if (got) {
        const root = cleanNode(got.root)
        if (root) {
          if (!m) {
            m = { id: newId(), title: String(got.title || root.label), root, links: cleanLinks(got.links), detail, web: !!query,
              chat: vars.chat?.messages.length && !topic && !passed ? vars.chat.id : null, created: Date.now() }
            maps.unshift(m); drawMaps()
            if (open) openMap(m)
          } else {
            m.root = root; m.links = cleanLinks(got.links)
            if (mv.map === m && !$('#mapView').hidden) { drawMap(); mapCount(); if (!mv.touched) fitMap(); if (mv.sel && nodeAt(mv.sel)) showNodePanel() }
          }
          saveMaps(); drawMaps()
        }
      }
      if (j.text) status(j.text)
      if (j.done) final = j.done
    }
    for (;;) {
      const { value, done } = await rd.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let k
      while ((k = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, k); buf = buf.slice(k + 1); if (line.trim()) take(JSON.parse(line)) }
    }
    if (!final && !m) throw new Error('no map came back. Try again, or a bigger model.')
    say(`mind map done. ${countNodes(m.root)} nodes of pure knowledge ✺`); setMood('happy')
    return m
  } catch (e) {
    if (e.name === 'AbortError') toast(m ? `stopped. kept what was drawn (${countNodes(m.root)} nodes)` : 'stopped')
    else toast(m ? `${e.message} (kept ${countNodes(m.root)} nodes)` : e.message, true)
    setMood('calm', 0)
    return m
  } finally {
    mapBuilding = null; busy.innerHTML = ''
    if (m) { mv.deepening = null; if (mv.map === m) mapCount() }
  }
}
$('#mapMake').onclick = () => makeMap()
$('#mapTopic').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); makeMap() } }

let measure
function textW(t, font) { measure ||= document.createElement('canvas').getContext('2d'); measure.font = font; return measure.measureText(t).width }
function wrapText(t, max, font) {
  const words = String(t).split(/\s+/), lines = []
  let cur = ''
  for (const w of words) { const next = cur ? cur + ' ' + w : w; if (cur && textW(next, font) > max) { lines.push(cur); cur = w } else cur = next }
  if (cur) lines.push(cur)
  return lines.slice(0, 3)
}
// lay the tree out left to right: leaves stacked, parents centred on their children
// the map's layout, NotebookLM style: a tree read left to right, soft rounded boxes, a ›/‹ knob on the right of every
// box with children, and the lines leaving from that knob
const KNOB = 11
export function layoutMap(root, collapsed) {
  const all = [], colW = []
  const walk = (n, depth, path, branch) => {
    const font = depth === 0 ? '600 17px Segoe UI' : depth === 1 ? '600 14.5px Segoe UI' : '14px Segoe UI'
    const lh = depth === 0 ? 22 : 19
    const lines = wrapText(n.label || '?', depth === 0 ? 220 : 240, font)
    const kids = n.children || []
    const w = Math.ceil(Math.max(...lines.map(l => textW(l, font)))) + 36, h = lines.length * lh + (depth === 0 ? 26 : 20)
    const node = { n, depth, path, branch, lines, font, lh, w, h, glyph: 0, kids: [], hasKids: kids.length > 0, open: !collapsed.has(path) }
    colW[depth] = Math.max(colW[depth] || 0, w)
    all.push(node)
    if (node.open) node.kids = kids.map((c, i) => walk(c, depth + 1, `${path}.${i}`, depth === 0 ? i : branch))
    return node
  }
  const top = walk(root, 0, '0', -1)
  let y = 0
  const place = nd => {
    if (!nd.kids.length) { nd.y = y + nd.h / 2; y += nd.h + 14; return }
    nd.kids.forEach(place)
    nd.y = (nd.kids[0].y + nd.kids.at(-1).y) / 2
  }
  place(top)
  const colX = [0]
  for (let d = 1; d < colW.length; d++) colX[d] = colX[d - 1] + colW[d - 1] + KNOB * 2 + 64
  for (const nd of all) nd.x = colX[nd.depth]
  return { nodes: all, top, width: colX.at(-1) + colW.at(-1) + KNOB * 2, height: Math.max(0, y - 14) }
}
// dashed curves between related nodes in different branches, with what relates them
function linkSvg(layout, links, light, bg, sel = '') {
  if (!links?.length) return { paths: '', labels: '' }
  const selNode = sel && layout.nodes.find(n => n.path === sel)
  const by = new Map()
  for (const nd of layout.nodes) { const k = nd.n.label.toLowerCase(); if (!by.has(k)) by.set(k, nd) }
  let paths = '', labels = ''
  const col = light ? '#7a5cc8' : '#c9b6ff'
  for (const l of links) {
    const a = by.get(l.from.toLowerCase()), b = by.get(l.to.toLowerCase())
    if (!a || !b || a === b) continue
    const ax = a.x + a.w / 2, ay = a.y, bx = b.x + b.w / 2, by2 = b.y
    const dx = bx - ax, dy = by2 - ay, len = Math.hypot(dx, dy) || 1, bend = Math.min(170, len * 0.32)
    const cx = (ax + bx) / 2 - dy / len * bend, cy = (ay + by2) / 2 + dx / len * bend
    // on screen, only the links of the selected node are labelled and bright; exports (no selection given) label them all
    const lit = selNode ? a === selNode || b === selNode : light
    paths += `<path class="xlink" d="M${ax},${ay} Q${cx},${cy} ${bx},${by2}" fill="none" stroke="${col}" stroke-width="${lit ? 2 : 1.4}" stroke-dasharray="5 5" stroke-opacity="${lit ? 0.9 : light ? 0.6 : 0.28}"/>`
    if (l.label && lit) labels += `<text x="${(ax + 2 * cx + bx) / 4}" y="${(ay + 2 * cy + by2) / 4 + 4}" text-anchor="middle" fill="${col}" stroke="${bg}" stroke-width="4" paint-order="stroke" style="font:italic 12px Segoe UI">${esc(l.label)}</text>`
  }
  return { paths, labels }
}
export function mapSvg(layout, { theme = 'dark', sel = '', links = null, hits = null, busy = '', fresh = null } = {}) {
  const light = theme === 'light'
  const C = light
    ? { root: '#f6dbe7', rootLine: '#e8a9c3', l1: '#efe9f7', l2: '#f8f5fb', line: '#d9cfe5', ink: '#1d1424', rootInk: '#3b0d22', wire: '#b8abc6', knob: '#ffffff', knobInk: '#5b4a6b', bg: '#ffffff' }
    : { root: '#3b1a2d', rootLine: '#7a2f52', l1: '#241b2f', l2: '#1a1422', line: '#3a2f47', ink: '#e9e1ee', rootInk: '#fff7fa', wire: '#5d5170', knob: '#2b2236', knobInk: '#d9cfe5', bg: '#0e0a13' }
  const enter = nd => fresh && !fresh.has(nd.path) ? ' enter' : ''
  let tree = '', nodes = ''
  const walk = nd => {
    for (const k of nd.kids) {
      const x1 = nd.x + nd.w + KNOB * 2, y1 = nd.y, x2 = k.x, y2 = k.y, mx = x1 + (x2 - x1) * 0.5
      tree += `<path class="wire${enter(k)}" d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="${C.wire}" stroke-width="1.6"/>`
      walk(k)
    }
  }
  walk(layout.top)
  const hitSet = new Set(hits || [])
  for (const nd of layout.nodes) {
    const root = nd.depth === 0
    const fill = root ? C.root : nd.depth === 1 ? C.l1 : C.l2
    const stroke = root ? C.rootLine : C.line
    const ty = nd.y - (nd.lines.length * nd.lh) / 2 + nd.lh * 0.74
    const text = nd.lines.map((l, i) => `<text x="${nd.x + 18}" y="${ty + i * nd.lh}" fill="${root ? C.rootInk : C.ink}" style="font:${nd.font}">${esc(l)}</text>`).join('')
    const cls = ['node', nd.path === sel && 'sel', hitSet.has(nd.path) && 'hit', nd.path === busy && 'busy'].filter(Boolean).join(' ') + enter(nd)
    const tip = esc([nd.n.kind && nd.n.kind !== 'concept' ? nd.n.kind : '', nd.n.note || nd.n.label].filter(Boolean).join(' · '))
    nodes += `<g class="${cls}" data-path="${nd.path}"><title>${tip}</title><rect x="${nd.x}" y="${nd.y - nd.h / 2}" width="${nd.w}" height="${nd.h}" rx="${Math.min(nd.h / 2, 14)}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>${text}</g>`
    if (nd.hasKids) {
      const kx = nd.x + nd.w + KNOB, a = nd.open ? -1 : 1
      nodes += `<g class="knob${enter(nd)}" data-toggle="${nd.path}"><title>${nd.open ? 'fold' : `unfold ${nd.n.children.length}`}</title><circle cx="${kx}" cy="${nd.y}" r="${KNOB}" fill="${C.knob}" stroke="${C.line}" stroke-width="1"/><path d="M${kx - 2.5 * a},${nd.y - 4.5} L${kx + 2.5 * a},${nd.y} L${kx - 2.5 * a},${nd.y + 4.5}" fill="none" stroke="${C.knobInk}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>`
    }
  }
  const x = linkSvg(layout, links, light, C.bg, sel)
  return tree + x.paths + nodes + x.labels
}
// the map as markdown: main branches as headings, the rest as nested bullets with their details
export function mapOutline(m, { h1 = true } = {}) {
  const r = m.root, out = []
  if (h1) out.push(`# ${m.title}`, '')
  if (r.note) out.push(r.note, '')
  if (r.detail) out.push(r.detail, '')
  const bullets = (n, d) => {
    out.push(`${'  '.repeat(d)}- **${n.label}**${n.kind ? ` _(${n.kind})_` : ''}${n.note ? `: ${n.note}` : ''}${n.detail ? `  \n${'  '.repeat(d + 1)}${n.detail.replace(/\n+/g, ' ')}` : ''}`)
    for (const k of n.children || []) bullets(k, d + 1)
  }
  for (const b of r.children || []) {
    out.push(`## ${b.label}`, '')
    if (b.note) out.push(b.note, '')
    if (b.detail) out.push(b.detail, '')
    for (const k of b.children || []) bullets(k, 0)
    out.push('')
  }
  if (m.links?.length) out.push('## Connections', '', ...m.links.map(l => `- **${l.from}** ↔ **${l.to}**${l.label ? `: ${l.label}` : ''}`), '')
  return out.join('\n')
}

const mv = { map: null, collapsed: new Set(), x: 0, y: 0, k: 1, sel: '', layout: null, hits: [], hitI: -1, links: false, busy: '', busyMap: null, deepening: null }
function nodeAt(path, root = mv.map.root) { let n = root; for (const i of path.split('.').slice(1)) n = n?.children?.[+i]; return n }
function pathLabels(path, root = mv.map.root) { const out = []; let n = root; out.push(n.label); for (const i of path.split('.').slice(1)) { n = n.children[+i]; out.push(n.label) } return out }
const parentPath = p => p.split('.').slice(0, -1).join('.')
function unfoldTo(path) { const parts = path.split('.'); for (let i = 1; i < parts.length; i++) mv.collapsed.delete(parts.slice(0, i).join('.')) }
// fold or unfold a box, keeping it where it is on screen while its children slide in
function toggleNode(p) {
  const before = mv.layout?.nodes.find(n => n.path === p)
  mv.collapsed.has(p) ? mv.collapsed.delete(p) : mv.collapsed.add(p)
  mv.animate = true; drawMap(); mv.animate = false
  const after = mv.layout.nodes.find(n => n.path === p)
  if (before && after) { mv.x -= (after.x - before.x) * mv.k; mv.y -= (after.y - before.y) * mv.k; keepInView(); applyView() }
}
function foldFrom(depth) {
  mv.collapsed = new Set()
  const walk = (n, path, d) => { if (d >= depth && n.children?.length) mv.collapsed.add(path); (n.children || []).forEach((c, i) => walk(c, `${path}.${i}`, d + 1)) }
  walk(mv.map.root, '0', 0)
}
function mapCount() {
  const m = mv.map
  const d = mv.deepening?.map === m ? ` · ${mv.deepening.text}` : ''
  $('#mvCount').textContent = `${countNodes(m.root)} nodes${m.links?.length ? ` · ${m.links.length} links` : ''}${m.web ? ' · researched' : ''}${d}`
}
export function openMap(m, { select = '' } = {}) {
  if (!m) return toast('that map is gone', true)
  mv.map = m; mv.sel = ''; mv.hits = []; mv.hitI = -1; mv.touched = false
  $('#mvFind').value = ''; $('#mvFindN').textContent = ''
  if (countNodes(m.root) > 12) foldFrom(1); else mv.collapsed = new Set()
  $('#mvTitle').textContent = m.title
  mapCount()
  $('#mapView').hidden = false
  $('#mvNote').hidden = true
  drawMap(); fitMap()
  if (select) selectNode(select, { center: true })
  $('#mvSvgEl').focus({ preventScroll: true })
}
export function closeMap() { $('#mapView').hidden = true }
function drawMap() {
  const shown = mv.layout ? new Set(mv.layout.nodes.map(n => n.path)) : null
  mv.layout = layoutMap(mv.map.root, mv.collapsed)
  $('#mvSvgEl').innerHTML = `<g id="mvG" transform="translate(${mv.x},${mv.y}) scale(${mv.k})">${mapSvg(mv.layout, { fresh: mv.animate ? shown : null, sel: mv.sel, links: mv.links ? mv.map.links : null, hits: mv.hits, busy: mv.busyMap === mv.map ? mv.busy : '' })}</g>`
}
const applyView = () => $('#mvG')?.setAttribute('transform', `translate(${mv.x},${mv.y}) scale(${mv.k})`)
function fitMap() {
  const r = $('#mvSvgEl').getBoundingClientRect(), L = mv.layout
  mv.k = Math.max(0.15, Math.min(1.3, (r.width - 80) / L.width, (r.height - 80) / L.height))
  mv.x = (r.width - L.width * mv.k) / 2; mv.y = (r.height - L.height * mv.k) / 2
  applyView()
}
function centerOn(path) {
  const nd = mv.layout?.nodes.find(n => n.path === path)
  if (!nd) return
  const r = $('#mvSvgEl').getBoundingClientRect()
  mv.k = Math.max(mv.k, 0.75)
  mv.x = r.width * 0.6 - (nd.x + nd.w / 2) * mv.k; mv.y = r.height * 0.42 - nd.y * mv.k
  applyView()
}
function selectNode(path, { center = false } = {}) {
  mv.sel = path
  if (!path) { $('#mvNote').hidden = true; return drawMap() }
  unfoldTo(path)
  drawMap(); showNodePanel()
  if (center) centerOn(path)
}
function showNodePanel() {
  const n = nodeAt(mv.sel), el = $('#mvNote')
  if (!n) { el.hidden = true; return }
  const trail = pathLabels(mv.sel)
  el.hidden = false
  el.innerHTML = `${trail.length > 1 ? `<div class="mvn-trail">${trail.slice(0, -1).map(esc).join(' <i>›</i> ')}</div>` : ''}
    <div class="mvn-head"><b>${esc(n.label)}</b>${n.kind ? `<span class="mvn-kind">${KINDS[n.kind]} ${n.kind}</span>` : ''}</div>
    ${n.note ? `<div class="mvn-n md">${renderMd(n.note, {})}</div>` : ''}
    ${n.detail ? `<div class="mvn-d md">${renderMd(n.detail, {})}</div>` : ''}
    ${n.children?.length ? `<div class="mvn-kids">${n.children.length} branch${n.children.length === 1 ? '' : 'es'}: ${n.children.map(c => esc(c.label)).join(' · ')}</div>` : ''}
    <div class="mvn-acts">
      <button data-mv="explain" class="primary" title="Enter">explain</button>
      <button data-mv="ask" title="A: ask lilith your own question about this">ask lilith</button>
      <button data-mv="quiz">quiz me</button>
      <button data-mv="expand" title="E: more branches under this one, written by the model">${mv.busyMap === mv.map && mv.busy === mv.sel ? 'growing…' : '✺ expand'}</button>
      <button data-mv="search" title="search for this in your browser">${icon('search')} look up</button>
      <button data-mv="add" title="add a branch by hand">+ child</button>
      <button data-mv="rename" title="F2">rename</button>
      ${mv.sel !== '0' ? '<button data-mv="del" class="danger" title="Delete">delete</button>' : ''}
    </div>`
  hydrate(el)
}
// fold state is kept by path: after removing child i of a parent, later siblings' paths shift down by one
function shiftFolds(parent, i) {
  const pre = parent + '.', next = new Set()
  for (const p of mv.collapsed) {
    if (!p.startsWith(pre)) { next.add(p); continue }
    const rest = p.slice(pre.length).split('.'), k = +rest[0]
    if (k === i) continue
    if (k > i) rest[0] = String(k - 1)
    next.add(pre + rest.join('.'))
  }
  mv.collapsed = next
}
async function nodeAction(act, path = mv.sel) {
  if (!mv.map || !path) return
  const n = nodeAt(path), trail = pathLabels(path)
  if (act === 'explain' || act === 'quiz') {
    if (vars.gen) return toast('still answering. esc stops it')
    closeMap()
    if (act === 'explain') return send(`From my mind map of ${trail[0]}: explain "${trail.at(-1)}"${trail.length > 2 ? ` (under ${trail.slice(1, -1).join(' → ')})` : ''}. What is it, why does it matter, and how does it connect to the rest? Use an example, and a picture if one helps.`)
    return send(`Ask me one question that checks I understand "${trail.at(-1)}" (part of ${trail[0]}). Wait for my answer, then tell me how I did.`)
  }
  if (act === 'ask') {
    if (vars.gen) return toast('still answering. esc stops it')
    const q = await askText(`ask lilith about "${n.label}"`, { help: trail.length > 1 ? trail.join(' › ') : '' })
    if (!q) return
    closeMap()
    return send(`About "${trail.at(-1)}" from my mind map of ${trail[0]}${trail.length > 2 ? ` (under ${trail.slice(1, -1).join(' → ')})` : ''}: ${q}`)
  }
  if (act === 'expand') return expandNode(path)
  if (act === 'search') {
    const q = trail.length > 1 && !trail.at(-1).toLowerCase().includes(trail[0].toLowerCase()) ? `${trail.at(-1)} ${trail[0]}` : trail.at(-1)
    return window.open('https://www.google.com/search?q=' + encodeURIComponent(q), '_blank', 'noopener')
  }
  if (act === 'add') {
    const label = await askText('new branch', { help: `under "${n.label}"` })
    if (!label) return
    ;(n.children ||= []).push({ label })
    saveMaps(); mapCount(); selectNode(`${path}.${n.children.length - 1}`, { center: true })
  }
  if (act === 'rename') {
    const label = await askText('rename', { value: n.label })
    if (!label || label === n.label) return
    if (path === '0' && mv.map.title === n.label) { mv.map.title = label; $('#mvTitle').textContent = label; drawMaps() }
    for (const l of mv.map.links || []) { if (l.from === n.label) l.from = label; if (l.to === n.label) l.to = label }
    n.label = label; saveMaps(); drawMap(); showNodePanel()
  }
  if (act === 'del' && path !== '0') {
    const kids = countNodes(n) - 1
    if (!await confirmIt(`delete "${n.label}"?`, { help: kids ? `and the ${kids} node${kids === 1 ? '' : 's'} under it.` : '', yes: 'delete' })) return
    const par = parentPath(path), i = +path.split('.').at(-1), p = nodeAt(par)
    p.children.splice(i, 1)
    if (!p.children.length) delete p.children
    mv.collapsed.delete(path); shiftFolds(par, i)
    saveMaps(); mapCount(); selectNode(par)
  }
}
$('#mvNote').onclick = e => { const b = e.target.closest('[data-mv]'); if (b) nodeAction(b.dataset.mv) }
// more branches under a node, written by the model (and researched on the web if the map was)
async function expandNode(path, { map = mv.map, center = true, quiet = false } = {}) {
  if (mv.busy) { if (!quiet) toast('already growing a branch. patience'); return false }
  if (!S.settings.model) { toast('pick a model first', true); return false }
  const m = map, n = nodeAt(path, m.root), trail = pathLabels(path, m.root)
  if (!n) return false
  const shown = () => mv.map === m && !$('#mapView').hidden
  mv.busy = path; mv.busyMap = m
  if (shown()) { drawMap(); if (mv.sel === path) showNodePanel() }
  if (!quiet) { say(`growing "${n.label}"… ✺`); setMood('thinking', 90000) }
  let added = 0
  try {
    const r = await postJ('/api/task', { task: 'mapexpand', model: S.settings.model, topic: m.root.label, trail, existing: (n.children || []).map(c => c.label),
      detail: m.detail || 'normal', web: !!m.web })
    const have = new Set((n.children || []).map(c => c.label.toLowerCase()))
    const kids = (r.children || []).map(c => cleanNode(c)).filter(k => k && !have.has(k.label.toLowerCase()))
    if (!kids.length) throw new Error('nothing new came back. Try again, or a bigger model.')
    n.children = [...(n.children || []), ...kids]
    added = kids.length
    saveMaps(); drawMaps()
    if (!quiet) { say(`+${kids.length} branches under "${n.label}". you're welcome ✺`); setMood('happy') }
    if (mv.map === m) mv.collapsed.delete(path)
  } catch (e) { if (!quiet) { toast(e.message, true); setMood('calm', 0) } }
  finally {
    mv.busy = ''; mv.busyMap = null
    if (shown()) { mapCount(); drawMap(); if (mv.sel) showNodePanel(); if (center) centerOn(path) }
  }
  return added
}
// find in map: every node whose label, note or detail matches; Enter steps through them
function findInMap() {
  const q = $('#mvFind').value.trim().toLowerCase()
  mv.hits = []; mv.hitI = -1
  if (q) {
    const walk = (n, path) => { if ([n.label, n.note, n.detail].some(t => t && t.toLowerCase().includes(q))) mv.hits.push(path); (n.children || []).forEach((c, i) => walk(c, `${path}.${i}`)) }
    walk(mv.map.root, '0')
    for (const p of mv.hits) unfoldTo(p)
  }
  $('#mvFindN').textContent = q ? (mv.hits.length ? `${mv.hits.length}` : 'none') : ''
  drawMap()
}
$('#mvFind').oninput = findInMap
$('#mvFind').onkeydown = e => {
  if (e.key === 'Escape') { e.stopPropagation(); if (e.target.value) { e.target.value = ''; findInMap() } else $('#mvSvgEl').focus(); return }
  if (e.key !== 'Enter' || !mv.hits.length) return
  e.preventDefault()
  mv.hitI = (mv.hitI + (e.shiftKey ? mv.hits.length - 1 : 1)) % mv.hits.length
  $('#mvFindN').textContent = `${mv.hitI + 1}/${mv.hits.length}`
  selectNode(mv.hits[mv.hitI], { center: true })
}
// ask about this map: goes to the chat with the whole map as context
$('#mvAsk').onkeydown = e => {
  if (e.key === 'Escape') { e.stopPropagation(); e.target.blur(); return }
  if (e.key !== 'Enter' || !e.target.value.trim()) return
  e.preventDefault()
  if (vars.gen) return toast('still answering. esc stops it')
  const q = e.target.value.trim(), m = mv.map
  e.target.value = ''
  closeMap()
  send(q, { extraSystem: `The student is looking at their mind map "${m.title}" while asking this. The map, as an outline:\n\n${mapOutline(m)}\n\nAnswer with the map in mind and name the branches you draw on. If the map is missing something important or gets something wrong, say so.` })
}
// moving around the map: drag (with a flick of momentum), pinch or ctrl+scroll to zoom, scroll to move
const clampK = k => Math.max(0.15, Math.min(3, k))
function zoomAt(px, py, k) { k = clampK(k); mv.x = px - (px - mv.x) * (k / mv.k); mv.y = py - (py - mv.y) * (k / mv.k); mv.k = k }
function keepInView() { // always leave a corner of the map on screen, so it can't be flung away and lost
  const r = $('#mvSvgEl').getBoundingClientRect(), L = mv.layout
  if (!L) return
  const m = 80
  mv.x = Math.min(r.width - m, Math.max(m - L.width * mv.k, mv.x))
  mv.y = Math.min(r.height - m, Math.max(m - L.height * mv.k, mv.y))
}
{
  const svg = $('#mvSvgEl')
  const pts = new Map()
  let g = null, glide = 0, moved = false, finger = false
  const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 } }
  const local = (x, y) => { const r = svg.getBoundingClientRect(); return { x: x - r.left, y: y - r.top } }
  const start = () => {
    cancelAnimationFrame(glide)
    if (pts.size === 1) { const [p] = pts.values(); g = { kind: 'drag', x: p.x, y: p.y, ox: mv.x, oy: mv.y, vx: 0, vy: 0, t: performance.now(), lx: p.x, ly: p.y } }
    else if (pts.size === 2) { const m = mid(), l = local(m.x, m.y); g = { kind: 'pinch', d: m.d, k: mv.k, wx: (l.x - mv.x) / mv.k, wy: (l.y - mv.y) / mv.k } }
  }
  svg.addEventListener('pointerdown', e => {
    mv.touched = true
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.size === 1) moved = false
    finger = e.pointerType !== 'mouse'
    start()
  })
  svg.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId) || !g) return
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const hold = () => { for (const id of pts.keys()) try { svg.setPointerCapture(id) } catch {} } // only once it's really a drag, so taps still land on nodes
    if (g.kind === 'pinch' && pts.size === 2) {
      if (!moved) hold()
      const m = mid(), l = local(m.x, m.y)
      mv.k = clampK(g.k * m.d / g.d)
      mv.x = l.x - g.wx * mv.k; mv.y = l.y - g.wy * mv.k
      moved = true
    } else if (g.kind === 'drag') {
      const p = pts.get(e.pointerId), dx = p.x - g.x, dy = p.y - g.y
      if (!moved && Math.abs(dx) + Math.abs(dy) > 5) { moved = true; svg.classList.add('drag'); hold() }
      if (!moved) return
      const now = performance.now(), dt = Math.max(1, now - g.t)
      g.vx = 0.8 * ((p.x - g.lx) / dt) + 0.2 * g.vx; g.vy = 0.8 * ((p.y - g.ly) / dt) + 0.2 * g.vy
      g.t = now; g.lx = p.x; g.ly = p.y
      mv.x = g.ox + dx; mv.y = g.oy + dy
    }
    keepInView(); applyView()
  })
  const lift = e => {
    if (!pts.delete(e.pointerId)) return
    svg.classList.remove('drag')
    const flick = finger && g?.kind === 'drag' && moved && performance.now() - g.t < 80 && Math.hypot(g.vx, g.vy) > 0.25
    if (flick) {
      let vx = g.vx * 16, vy = g.vy * 16
      const step = () => { mv.x += vx; mv.y += vy; vx *= 0.92; vy *= 0.92; keepInView(); applyView(); if (Math.hypot(vx, vy) > 0.4) glide = requestAnimationFrame(step) }
      glide = requestAnimationFrame(step)
    }
    g = null
    if (pts.size) start()
  }
  svg.addEventListener('pointerup', lift)
  svg.addEventListener('pointercancel', lift)
  svg.addEventListener('wheel', e => {
    e.preventDefault(); mv.touched = true; cancelAnimationFrame(glide)
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svg.clientHeight : 1
    if (e.ctrlKey || e.metaKey) { // ctrl+scroll, and a trackpad pinch (which arrives as ctrl+wheel)
      const l = local(e.clientX, e.clientY)
      zoomAt(l.x, l.y, mv.k * Math.exp(-e.deltaY * unit * (e.ctrlKey && Math.abs(e.deltaY) < 50 ? 0.01 : 0.0015)))
    } else {
      mv.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit
      mv.y -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit
    }
    keepInView(); applyView()
  }, { passive: false })
  svg.addEventListener('click', e => {
    if (moved) { moved = false; return }
    const t = e.target.closest('[data-toggle]')
    if (t) return toggleNode(t.dataset.toggle)
    const n = e.target.closest('.node')
    selectNode(n ? n.dataset.path : '')
  })
  svg.addEventListener('dblclick', e => {
    const n = e.target.closest('.node'); if (!n) return
    const p = n.dataset.path
    if (nodeAt(p).children?.length && p !== '0') toggleNode(p)
  })
}
// keys inside the map
addEventListener('keydown', e => {
  if ($('#mapView').hidden || !mv.map || !$('#searchView').hidden || document.querySelector('dialog[open]')) return
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#mvFind').focus(); $('#mvFind').select(); return }
  if ((e.key === '+' || e.key === '=' || e.key === '-') && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
    e.preventDefault(); const r = $('#mvSvgEl').getBoundingClientRect()
    zoomAt(r.width / 2, r.height / 2, mv.k * (e.key === '-' ? 1 / 1.25 : 1.25)); keepInView(); return applyView()
  }
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || e.ctrlKey || e.altKey || e.metaKey) return
  const sel = mv.sel
  if (!sel) { if (/^Arrow/.test(e.key)) { e.preventDefault(); selectNode('0', { center: true }) } return }
  const go = p => { e.preventDefault(); if (p) selectNode(p, { center: true }) }
  if (e.key === 'ArrowLeft') return go(sel === '0' ? '' : parentPath(sel))
  if (e.key === 'ArrowRight') { const n = nodeAt(sel); if (n.children?.length) { mv.collapsed.delete(sel); return go(`${sel}.0`) } return e.preventDefault() }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { // the next node up or down in the same column
    const me = mv.layout.nodes.find(n => n.path === sel)
    const col = mv.layout.nodes.filter(n => n.depth === me.depth).sort((a, b) => a.y - b.y)
    return go(col[col.indexOf(me) + (e.key === 'ArrowUp' ? -1 : 1)]?.path)
  }
  if (e.key === ' ') { e.preventDefault(); if (nodeAt(sel).children?.length) toggleNode(sel); return }
  if (e.key === 'e' || e.key === 'E') { e.preventDefault(); return expandNode(sel) }
  if (e.key === 'f' || e.key === 'F') { e.preventDefault(); return fitMap() }
  if (e.key === 'a' || e.key === 'A') { e.preventDefault(); return nodeAction('ask') }
  if (e.key === 'Enter') { e.preventDefault(); return nodeAction('explain') }
  if (e.key === 'F2') { e.preventDefault(); return nodeAction('rename') }
  if (e.key === 'Delete') { e.preventDefault(); return nodeAction('del') }
})
$('#mvClose').onclick = closeMap
$('#mvFit').onclick = fitMap
$('#mvExpand').onclick = () => { mv.collapsed.clear(); drawMap(); fitMap() }
$('#mvFold').onclick = () => { foldFrom(1); drawMap(); fitMap() }
$('#mvLinks').onclick = () => { mv.links = !mv.links; $('#mvLinks').classList.toggle('on', mv.links); drawMap() }
function svgDoc(theme) {
  const L = layoutMap(mv.map.root, mv.collapsed), pad = 40
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${L.width + pad * 2}" height="${L.height + pad * 2}" viewBox="${-pad} ${-pad} ${L.width + pad * 2} ${L.height + pad * 2}"><rect x="${-pad}" y="${-pad}" width="100%" height="100%" fill="${theme === 'light' ? '#fff' : '#0e0a13'}"/>${mapSvg(L, { theme, links: mv.links ? mv.map.links : null })}</svg>`
}
export const download = (blob, name) => {
  if (PHONE) { const r = new FileReader(); r.onload = () => PHONE.save(String(r.result).split(',')[1], name, blob.type || 'application/octet-stream'); return r.readAsDataURL(blob) }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }
export const fileName = s => String(s || 'lilith').replace(/[^\w \-().,]+/g, '').trim().slice(0, 70) || 'lilith'
$('#mvSvg').onclick = () => { download(new Blob([svgDoc('dark')], { type: 'image/svg+xml' }), fileName(mv.map.title) + '.svg'); toast('SVG saved to your Downloads') }
$('#mvPng').onclick = async () => {
  const src = svgDoc('dark'), img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(src)
  await img.decode()
  const c = document.createElement('canvas'); c.width = img.width * 2; c.height = img.height * 2
  const g = c.getContext('2d'); g.scale(2, 2); g.drawImage(img, 0, 0)
  c.toBlob(b => { download(b, fileName(mv.map.title) + '.png'); toast('PNG saved to your Downloads') }, 'image/png')
}
$('#mvMd').onclick = () => { download(new Blob([mapOutline(mv.map)], { type: 'text/markdown' }), fileName(mv.map.title) + '.md'); toast('outline saved to your Downloads') }
$('#mvNoteBtn').onclick = () => { const m = mv.map; closeMap(); saveNote({ title: `${m.title} (mind map)`, markdown: mapOutline(m, { h1: false }), chat: m.chat }) }
