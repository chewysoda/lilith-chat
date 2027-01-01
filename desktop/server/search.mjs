// library search: your chats, notes, flashcards and mind maps
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CHATS, DATA, readJson } from './index.mjs'

const words = q => [...new Set(String(q).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'+#.-]*/gu) || [])].filter(w => w.length > 1)
function scoreText(text, terms, phrase) {
  const t = String(text || '').toLowerCase()
  if (!t) return 0
  let s = 0, all = true
  for (const w of terms) { const n = t.split(w).length - 1; if (n) s += 1 + Math.min(4, n - 1) * 0.25; else all = false }
  if (phrase && terms.length > 1 && t.includes(phrase)) s += 3
  return all ? s * 1.5 : s
}
function excerpt(text, terms, len = 180) {
  const t = String(text || '').replace(/\[\[(snip|mark|pic|side|gallery)[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim()
  const low = t.toLowerCase()
  let at = -1
  for (const w of terms) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i }
  const a = Math.max(0, at - 60)
  return (a > 0 ? '…' : '') + t.slice(a, a + len) + (a + len < t.length ? '…' : '')
}
export function findLocal(q, limit = 40) {
  const terms = words(q), phrase = String(q).toLowerCase().trim()
  if (!terms.length) return []
  const hits = []
  for (const f of readdirSync(CHATS).filter(f => f.endsWith('.json'))) {
    const c = readJson(join(CHATS, f), null); if (!c) continue
    const ts = scoreText(c.title, terms, phrase) * 2
    let best = null
    ;(c.messages || []).forEach((m, i) => {
      if (typeof m.content !== 'string') return
      const sc = scoreText(m.content, terms, phrase)
      if (sc && (!best || sc > best.sc)) best = { sc, i, m }
    })
    if (ts || best) hits.push({ kind: 'chat', id: c.id, title: c.title || 'untitled chat', score: ts + (best?.sc || 0), at: best?.i ?? null,
      snippet: best ? `${best.m.role === 'user' ? 'you' : 'her'}: ${excerpt(best.m.content, terms)}` : '', date: c.updated || c.created })
  }
  for (const n of readJson(join(DATA, 'notes.json'), [])) {
    const sc = scoreText(n.title, terms, phrase) * 2 + scoreText(n.markdown, terms, phrase)
    if (sc) hits.push({ kind: 'note', id: n.id, title: n.title, score: sc, snippet: excerpt(n.markdown, terms), date: n.created })
  }
  for (const d of readJson(join(DATA, 'decks.json'), [])) {
    ;(d.cards || []).forEach((c, i) => {
      const sc = scoreText(c.q, terms, phrase) * 1.5 + scoreText(c.a, terms, phrase) + scoreText(d.title, terms, phrase) * 0.5
      if (sc) hits.push({ kind: 'card', id: d.id || d.title, deck: d.title, at: i, title: c.q, score: sc, snippet: c.a })
    })
  }
  for (const m of readJson(join(DATA, 'maps.json'), [])) {
    const walk = (n, path, trail) => {
      if (!n) return
      const sc = scoreText(n.label, terms, phrase) * 2 + scoreText(n.note, terms, phrase) + scoreText(n.detail, terms, phrase)
      if (sc) hits.push({ kind: 'map', id: m.id, title: n.label, map: m.title, path, score: sc,
        snippet: [trail.slice(0, -1).join(' → '), n.note].filter(Boolean).join(' · ') })
      ;(n.children || []).forEach((k, i) => walk(k, `${path}.${i}`, [...trail, k.label]))
    }
    walk(m.root, '0', [m.root?.label])
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}
