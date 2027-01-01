// mind maps, built in small steps
import { MAP_KINDS, gatherMaterial, isClaude, modelJson, settings } from './index.mjs'

// One huge JSON answer is where small models fall apart: they stop after the root, or run on for minutes. So every
// model builds the map the same way, in replies small enough for a 1.5B model: an outline of the main branches,
// then each branch on its own, then the cross-links, then a pass that writes the details any node is missing.
const MAP_PLAN = {
  quick:  { branches: [3, 5], kids: [2, 4], grand: [0, 0], links: 3 },
  normal: { branches: [5, 7], kids: [3, 5], grand: [0, 3], links: 6 },
  deep:   { branches: [6, 9], kids: [4, 6], grand: [2, 4], links: 10 },
}
const NODE_RULES = `- label: short (1-6 words) naming the specific thing, like "Latent heat of vaporization" or "Citrate synthase". Never a category word like "Formula", "Example", "Mechanism", "Overview" or "Common mistake"; name the actual formula, example or mistake instead.
- note: one sentence saying what it is.
- detail: 1-3 sentences with the substance a student needs: the mechanism, the numbers, the formula in LaTeX ($...$), an example, or the common mistake.
- kind: one of ${MAP_KINDS.join(', ')}.`
const nodeSchema = (kids = null) => {
  const props = { label: { type: 'string' }, note: { type: 'string' }, detail: { type: 'string' }, kind: { type: 'string', enum: MAP_KINDS } }
  if (kids) props.children = { type: 'array', minItems: kids[0], maxItems: kids[1], items: nodeSchema() }
  return { type: 'object', properties: props, required: kids ? ['label', 'note', 'detail', 'children'] : ['label', 'note', 'detail'] }
}
// small models copy the prompt's own words as labels ("Formula", "Example", "Common Mistake" five times over)
const GENERIC = /^(the )?(overview|introduction|summary|other|misc(ellaneous)?|mechanisms?|numbers?|key numbers|formulas?|examples?|exceptions?|applications?|(common )?mistakes?|key (concepts?|points|facts|ideas)|details?|steps?|parts?|causes?|effects?|definition|importance|notes?)$/i
// a better label from the note, only when it opens with a phrase short enough to stand alone ("Dalton's law: …")
const shortLabel = t => { const w = String(t).split(/[.,;:(—–]/)[0].trim().split(/\s+/); return w.length <= 5 ? w.join(' ') : '' }
function cleanMapNode(n, depth = 0) {
  if (!n || typeof n !== 'object') return null
  let label = String(n.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)
  const note = String(n.note ?? '').trim(), detail = String(n.detail ?? '').trim()
  if (GENERIC.test(label) && depth > 0) { const better = shortLabel(note || detail); if (better.length > 3) label = better[0].toUpperCase() + better.slice(1) }
  if (!label) return null
  const out = { label }
  if (note) out.note = note
  if (detail && detail !== note) out.detail = detail
  if (MAP_KINDS.includes(n.kind)) out.kind = n.kind
  const seen = new Set()
  const kids = Array.isArray(n.children) && depth < 6 ? n.children.map(c => cleanMapNode(c, depth + 1)).filter(c => c && !seen.has(c.label.toLowerCase()) && seen.add(c.label.toLowerCase())) : []
  if (kids.length) out.children = kids
  return out
}
export async function buildMap(body, signal, progress = () => {}) {
  const model = body.model || settings.model
  const plan = MAP_PLAN[body.detail] || MAP_PLAN.normal
  const about = body.topic ? `"${body.topic}"` : 'the study material below'
  progress({ text: body.web ? 'researching it on the web…' : 'reading the material…' })
  const material = await gatherMaterial(body, signal)
  const brief = material.slice(0, 7000) // the branch steps get a shorter copy: small context windows
  const [b0, b1] = plan.branches
  // 1. the outline
  progress({ text: 'sketching the main branches…' })
  const sk = await modelJson(model, `Plan a mind map of ${about} for a student. The root is the central topic. Give it ${b0}-${b1} main branches that together cover the whole topic without overlapping (for example: what it is, its parts or stages, how it works, key numbers or formulas, examples, causes and effects, common mistakes; whatever fits this topic).
${NODE_RULES}
Reply with JSON only: {"title": "short title", "root": {"label": "…", "note": "…", "detail": "…", "kind": "concept", "children": [{"label": "…", "note": "…", "detail": "…", "kind": "…"}]}}${material}`,
    { type: 'object', properties: { title: { type: 'string' }, root: nodeSchema([b0, b1]) }, required: ['title', 'root'] }, signal)
  const root = cleanMapNode(sk.root)
  if (!root?.children?.length) throw new Error("the model couldn't outline a map. Try again, or a bigger model.")
  for (const b of root.children) delete b.children
  const title = String(sk.title || root.label).trim()
  const map = () => ({ title, root, links: [] })
  progress({ map: map() })
  // 2. each branch on its own (Claude in parallel; local models one at a time, they share one GPU)
  const branchSchema = { type: 'object', properties: { children: { type: 'array', minItems: plan.kids[0], maxItems: plan.kids[1],
    items: plan.grand[1] ? nodeSchema(plan.grand) : nodeSchema() } }, required: ['children'] }
  const others = root.children.map(b => b.label)
  let done = 0
  const grow = async b => {
    const r = await modelJson(model, `This is one branch of a mind map of ${about} ("${root.label}"). Fill in the branch "${b.label}"${b.note ? ` (${b.note})` : ''}.
The map's other branches are ${others.filter(x => x !== b.label).map(x => `"${x}"`).join(', ')}; don't repeat what belongs there.
Give "${b.label}" ${plan.kids[0]}-${plan.kids[1]} child nodes: its parts, steps, mechanisms, numbers, formulas, examples, exceptions or applications.${plan.grand[1] ? ` Give each child ${plan.grand[0]}-${plan.grand[1]} children of its own with the specifics.` : ''}
${NODE_RULES}
Reply with JSON only: {"children": [{"label": "…", "note": "…", "detail": "…", "kind": "…"${plan.grand[1] ? ', "children": [{"label": "…", "note": "…", "detail": "…", "kind": "…"}]' : ''}}]}${brief}`, branchSchema, signal).catch(e => { if (signal.aborted) throw e; return null })
    const seen = new Set([b.label.toLowerCase()])
    const kids = (r?.children || []).map(c => cleanMapNode(c, 2)).filter(c => c && !seen.has(c.label.toLowerCase()) && seen.add(c.label.toLowerCase()))
    if (kids.length) b.children = kids
    done++
    progress({ text: `branches ${done}/${root.children.length}${done < root.children.length ? '' : ' · linking ideas…'}`, map: map() })
  }
  progress({ text: `growing branch 1/${root.children.length}: ${root.children[0].label}…` })
  const lanes = isClaude(model) ? 3 : 1
  const queue = [...root.children]
  await Promise.all(Array.from({ length: lanes }, async () => { while (queue.length) { const b = queue.shift(); if (lanes === 1) progress({ text: `growing branch ${done + 1}/${root.children.length}: ${b.label}…` }); await grow(b) } }))
  // 3. cross-links between branches, by exact label
  const all = []
  const walk = (n, d, br) => { if (d > 0) all.push({ n, br }); (n.children || []).forEach(c => walk(c, d + 1, d === 0 ? c.label : br)) }
  walk(root, 0, '')
  let links = []
  if (all.length > 6) {
    const r = await modelJson(model, `Here are the nodes of a mind map of "${root.label}", grouped by main branch:
${root.children.map(b => `${b.label}: ${all.filter(x => x.br === b.label && x.n !== b).map(x => x.n.label).join('; ')}`).join('\n')}
Pick ${Math.max(2, plan.links - 3)}-${plan.links} pairs of nodes from DIFFERENT branches that are genuinely related (cause and effect, the same idea in two places, a contrast, a step that feeds another). Copy the labels exactly.
Reply with JSON only: {"links": [{"from": "label", "to": "label", "label": "how they relate, 2-4 words"}]}`,
      { type: 'object', properties: { links: { type: 'array', maxItems: plan.links, items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to', 'label'] } } }, required: ['links'] }, signal).catch(e => { if (signal.aborted) throw e; return null })
    const byLabel = new Map(all.map(x => [x.n.label.toLowerCase(), x]))
    const seen = new Set()
    links = (r?.links || []).map(l => ({ a: byLabel.get(String(l.from).trim().toLowerCase()), b: byLabel.get(String(l.to).trim().toLowerCase()), label: String(l.label || '').trim().slice(0, 40) }))
      .filter(l => l.a && l.b && l.a !== l.b && l.a.br !== l.b.br && !seen.has(l.a.n.label + '|' + l.b.n.label) && seen.add(l.a.n.label + '|' + l.b.n.label))
      .map(l => ({ from: l.a.n.label, to: l.b.n.label, ...(l.label ? { label: l.label } : {}) }))
  }
  // 4. details for any node that came back without one
  const bare = all.map(x => x.n).filter(n => !n.detail)
  for (let i = 0; i < bare.length && i < 48; i += 12) {
    const batch = bare.slice(i, i + 12)
    progress({ text: `writing details ${Math.min(i + 12, bare.length)}/${bare.length}…` })
    const r = await modelJson(model, `For a mind map of "${root.label}", write the detail for each of these nodes: 1-3 sentences with the substance a student needs (the mechanism, numbers, a formula in LaTeX $...$, an example, or the common mistake).
${batch.map(n => `- ${n.label}${n.note ? `: ${n.note}` : ''}`).join('\n')}
Reply with JSON only: {"items": [{"label": "exact label", "detail": "…"}]}`,
      { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, detail: { type: 'string' } }, required: ['label', 'detail'] } } }, required: ['items'] }, signal).catch(e => { if (signal.aborted) throw e; return null })
    for (const it of r?.items || []) { const n = batch.find(x => x.label.toLowerCase() === String(it.label).trim().toLowerCase()); if (n && String(it.detail || '').trim()) n.detail = String(it.detail).trim() }
  }
  const out = { title, root, links }
  progress({ map: out })
  return out
}
