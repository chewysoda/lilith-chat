import { vars } from './index.js'

export const $ = s => document.querySelector(s)
export const $$ = (s, el = document) => [...el.querySelectorAll(s)]
export const REMOTE = document.body.classList.contains('remote') // opened through the remote port (the phone): nothing that drives the PC
export const PHONE = window.LilithAndroid // the Android app's bridge: files, speech, its connection screen
if (PHONE) document.body.classList.add('phone')
export const touch = !!PHONE || matchMedia('(pointer: coarse)').matches
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const pick = xs => xs[Math.floor(Math.random() * xs.length)]
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const getJ = async (url, opts) => { const r = await fetch(url, opts); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j }
export const putJ = (url, body) => getJ(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
export const postJ = (url, body, signal) => getJ(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
export const icon = (n, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`
export const newId = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6)
export const shortModel = n => (n || '').replace(/^hf\.co\/[^/]+\//, '').replace(/-GGUF/i, '')
export const kfmt = n => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))

// ---- state
export let S = { settings: {}, models: [], chats: [], engine: '', ollama: false }
vars.sources = []; vars.srcPoll = 0 // your sources (sites and saved pages), from /api/sources
vars.chat = null // { id, title, model, created, messages, imgCount, claude: { sid, ctx, window, cost } }
vars.gen = null // { ctrl, msg, el }
vars.pending = [] // composer attachments: { kind: 'image', id, w, h, url, note } | { kind: 'file', name, text, cut, pdf? }
vars.decks = []; vars.notes = []
