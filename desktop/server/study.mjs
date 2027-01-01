// study tasks: flashcards, quiz, notes (one non-streamed answer)
import { spawn } from 'node:child_process'
import { runWebTool } from '../web.mjs'
import {
  CLAUDE_BIN, DATA, LLAMA_URL, api, buildMap, claudeDenied, ensureLlama, errorText, isClaude, isLlama, mapNode, mapSchema, modelCaps, oneLine,
  settings,
} from './index.mjs'

const TASKS = {
  flashcards: ({ about, count }) => ({
    prompt: `Make ${count} flashcards on ${about}. Cover the most important facts, definitions and ideas; one idea per card; keep answers short (under 25 words). Reply with JSON only: {"title": "short deck name", "cards": [{"q": "question or term", "a": "answer"}]}`,
    schema: { type: 'object', properties: { title: { type: 'string' }, cards: { type: 'array', items: { type: 'object', properties: { q: { type: 'string' }, a: { type: 'string' } }, required: ['q', 'a'] } } }, required: ['title', 'cards'] },
  }),
  quiz: ({ about, count }) => ({
    prompt: `Write a ${count}-question multiple-choice quiz on ${about}. Mix easy and harder questions that test understanding, not just recall. Each question has 4 options, exactly one correct; wrong options should be plausible. Reply with JSON only: {"title": "short quiz name", "questions": [{"q": "question", "options": ["A", "B", "C", "D"], "answer": 0, "why": "one or two sentences on why that's right"}]} where answer is the index (0-3) of the correct option.`,
    schema: { type: 'object', properties: { title: { type: 'string' }, questions: { type: 'array', items: { type: 'object', properties: { q: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answer: { type: 'integer' }, why: { type: 'string' } }, required: ['q', 'options', 'answer', 'why'] } } }, required: ['title', 'questions'] },
  }),
  notes: ({ about }) => ({
    prompt: `Turn ${about} into concise study notes in markdown: a heading per topic, the key ideas as short bullets, important terms in bold with one-line definitions, formulas in LaTeX ($…$), and a short "Remember" list at the end. Reply with JSON only: {"title": "short title", "markdown": "the notes"}`,
    schema: { type: 'object', properties: { title: { type: 'string' }, markdown: { type: 'string' } }, required: ['title', 'markdown'] },
  }),
  // a detailed tree up to four levels under the central topic (fixed depth: Ollama's JSON schemas don't do recursion),
  // plus cross-links between branches
  mindmap: ({ about, detail }) => ({
    prompt: `Make a ${detail === 'deep' ? 'very detailed, exam-ready' : detail === 'quick' ? 'compact overview' : 'detailed'} mind map of ${about}.
The root is the central topic. Give it ${detail === 'quick' ? '3-5 main branches with 2-4 sub-ideas each' : detail === 'deep' ? '6-9 main branches, each with 3-6 sub-ideas; most sub-ideas get their own 2-4 children, and a fourth level where there are real specifics (steps, formulas, examples, exceptions)' : '5-8 main branches, each with 3-5 sub-ideas; give sub-ideas their own children wherever there are specifics (steps, examples, formulas, causes/effects)'}.
Rules:
- label: short (1-6 words), specific, never generic like "Overview" or "Other".
- note: one sentence saying what it is.
- detail: 1-3 sentences with the substance a student needs: the mechanism, the numbers, the formula in LaTeX ($...$), an example, or the common mistake. Leave it out only when the note already says everything.
- kind: one of concept, process, example, formula, fact, person, date, cause, effect, warning.
- links: ${detail === 'quick' ? '2-4' : detail === 'deep' ? '4-10' : '3-6'} cross-links between nodes in different branches that are genuinely related (cause and effect, same idea in two places, contrast). Use the exact labels.
Reply with JSON only: {"title": "short title", "root": {"label": "central topic", "note": "…", "detail": "…", "kind": "concept", "children": [{"label": "…", "note": "…", "detail": "…", "kind": "…", "children": [ … ]}]}, "links": [{"from": "label", "to": "label", "label": "how they relate (2-4 words)"}]}`,
    schema: mapSchema(detail),
  }),
  // more branches under one node of an existing map
  mapexpand: ({ about, trail, existing, detail }) => ({
    prompt: `This is part of a mind map of ${about}. Expand the node "${trail.at(-1)}"${trail.length > 1 ? ` (path: ${trail.join(' → ')})` : ''}.
${existing.length ? `It already has these children, don't repeat them: ${existing.map(e => `"${e}"`).join(', ')}.\n` : ''}Give it ${detail === 'deep' ? '4-8' : '3-6'} new child nodes that go deeper: the parts, steps, examples, formulas, causes, exceptions or applications of "${trail.at(-1)}". Give each child 0-4 children of its own where there are specifics.
Same rules: short specific labels (1-6 words), a one-sentence note, a 1-3 sentence detail with the real substance (LaTeX in $...$), and a kind (concept, process, example, formula, fact, person, date, cause, effect, warning).
Reply with JSON only: {"children": [{"label": "…", "note": "…", "detail": "…", "kind": "…", "children": [{"label": "…", "note": "…", "detail": "…", "kind": "…"}]}]}`,
    schema: { type: 'object', properties: { children: { type: 'array', minItems: 3, maxItems: detail === 'deep' ? 8 : 6, items: mapNode({ min: [], max: [4, 0] }, 0) } }, required: ['children'] },
  }),
  recap: ({ about }) => ({
    prompt: `The student just finished a study session; ${about === 'the study material below' ? 'the material below is the session' : `the topic was ${about}`}. Write a short session recap in markdown, speaking to them directly: "## What you covered" (bullets), "## What you nailed", "## What to review" (the shaky spots, specific), and "## Next time" (2-3 concrete next steps). Be honest and specific, no filler. Reply with JSON only: {"title": "short session title", "markdown": "the recap"}`,
    schema: { type: 'object', properties: { title: { type: 'string' }, markdown: { type: 'string' } }, required: ['title', 'markdown'] },
  }),
  glossary: ({ about, count }) => ({
    prompt: `List up to ${count} key terms from ${about}, each with a one-sentence plain-English definition. Reply with JSON only: {"title": "short title", "terms": [{"term": "…", "def": "…"}]}`,
    schema: { type: 'object', properties: { title: { type: 'string' }, terms: { type: 'array', items: { type: 'object', properties: { term: { type: 'string' }, def: { type: 'string' } }, required: ['term', 'def'] } } }, required: ['title', 'terms'] },
  }),
}
// models write LaTeX with single backslashes inside JSON strings: "\text" then parses as a tab and "ext",
// "\frac" as a form feed. Inside $…$ a backslash before a letter is always LaTeX, so double it first.
const fixLatex = t => String(t).replace(/\$\$[\s\S]*?\$\$|\$[^$\n"]{1,400}\$/g, m => m.replace(/(?<!\\)\\(?=[a-zA-Z])/g, '\\\\'))
function parseJsonLoose(text) {
  text = fixLatex(text)
  const s = String(text).replace(/^[\s\S]*?```(?:json)?\s*/, m => m.includes('```') ? '' : m).replace(/```[\s\S]*$/, '')
  for (const src of [text, s]) {
    const a = src.search(/[{[]/), b = Math.max(src.lastIndexOf('}'), src.lastIndexOf(']'))
    if (a >= 0 && b > a) { try { return JSON.parse(src.slice(a, b + 1)) } catch {} }
  }
  throw new Error("the model didn't return valid JSON. Try again, or a bigger model.")
}
// the study material for a task: the text it was given, plus a web search if asked
export async function gatherMaterial(body, signal, trail = []) {
  let material = body.source ? `\n\nStudy material:\n"""\n${String(body.source).slice(0, Math.max(8000, (settings.ctx || 16384) * 2.5))}\n"""` : ''
  if (body.web) {
    const q = String(body.query || (trail.length ? `${trail[0]} ${trail.at(-1)}` : body.topic) || '').trim()
    if (q) {
      const step = {}
      const found = await runWebTool({ function: { name: 'web_search', arguments: { query: q } } }, step, signal, q)
      if (step.status === 'done' && !/^No results/.test(found)) material += `\n\nWhat a web search for "${q}" found (use it for accurate, specific details):\n"""\n${found.slice(0, 14000)}\n"""`
    }
  }
  return material
}
// one JSON answer from any model. Ollama and llama.cpp get the schema as a grammar, so the shape is guaranteed;
// Claude gets it from the prompt. A reply that won't parse gets one more try.
// limit: most tokens the reply may take; small models sometimes loop inside a string until they're stopped.
// timeout: one step never hangs the whole task.
export async function modelJson(model, prompt, schema, signal, { think = false, tries = 2, limit = 4096, timeout = 240000 } = {}) {
  let last
  for (let i = 0; i < tries; i++) {
    const sig = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
    try { return parseJsonLoose(await modelText(model, prompt, schema, sig, think, limit)) }
    catch (e) { if (signal?.aborted) throw e; last = e.name === 'TimeoutError' || e.name === 'AbortError' ? new Error('the model took too long on one step') : e }
  }
  throw last
}
async function modelText(model, prompt, schema, signal, think, limit = 4096) {
  if (isClaude(model)) {
    return new Promise((resolve, reject) => {
      const child = spawn(CLAUDE_BIN, ['-p', '--model', model.slice(7), '--output-format', 'json', '--permission-mode', 'default', '--allowedTools', 'WebSearch', '--disallowedTools', claudeDenied()], { windowsHide: true, cwd: DATA })
      let out = '', err = ''
      signal.addEventListener('abort', () => { try { child.kill() } catch {} }, { once: true })
      child.stdout.on('data', d => { out += d }); child.stderr.on('data', d => { err += d })
      child.on('error', reject)
      child.on('close', () => { try { const j = JSON.parse(out); j.is_error ? reject(new Error(String(j.result))) : resolve(j.result) } catch { reject(new Error(oneLine(err || out).slice(0, 300) || 'claude failed')) } })
      child.stdin.end(prompt + (schema ? `\n\nReply with only the JSON object, matching this JSON schema:\n${JSON.stringify(schema)}` : ''))
    })
  }
  if (isLlama(model)) {
    await ensureLlama(model, signal)
    const ask = rf => fetch(LLAMA_URL + '/v1/chat/completions', { method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], max_tokens: limit, chat_template_kwargs: { enable_thinking: false }, ...(rf ? { response_format: rf } : {}) }) })
    let res = schema ? await ask({ type: 'json_object', schema }) : await ask(null)
    if (!res.ok && schema) res = await ask(null) // an older llama-server without schema support
    if (!res.ok) throw new Error(await errorText(res))
    return (await res.json()).choices?.[0]?.message?.content || ''
  }
  const c = await modelCaps(model)
  const j = await api('/api/chat', { model, messages: [{ role: 'user', content: prompt }], stream: false, ...(schema ? { format: schema } : {}),
    options: { num_ctx: settings.ctx || 16384, temperature: 0.4, num_predict: limit, repeat_penalty: 1.1 }, ...(c.includes('thinking') ? { think } : {}) }, signal)
  return j.message?.content || ''
}
export async function runTask(body, signal) {
  if (body.task === 'mindmap') return buildMap(body, signal)
  const t = TASKS[body.task]
  if (!t) throw new Error('unknown task')
  const about = body.topic ? `"${body.topic}"` : 'the study material below'
  const trail = (Array.isArray(body.trail) ? body.trail : []).map(String).filter(Boolean)
  if (body.task === 'mapexpand' && !trail.length) throw new Error('pick a node to expand')
  const { prompt, schema } = t({ about, count: Math.max(3, Math.min(30, +body.count || 10)), detail: body.detail || 'normal', trail,
    existing: (Array.isArray(body.existing) ? body.existing : []).map(String) })
  const material = await gatherMaterial(body, signal, trail)
  // quizzes need the right answer marked right: let thinking models work the questions out first
  return modelJson(body.model || settings.model, prompt + material, schema, signal, { think: body.task === 'quiz' })
}
