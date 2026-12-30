import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure, rankPassages, retrieve } from '../desktop/web.mjs'
import { createLibrary } from '../desktop/library.mjs'

const NOTES = {
  infarct: 'Myocardial infarction follows when a clot blocks a coronary artery and the muscle downstream loses oxygen.',
  mito: 'Mitochondria make most of the ATP in a cell through oxidative phosphorylation on the inner membrane.',
  osmosis: 'Osmosis is the movement of water across a semipermeable membrane towards the higher solute concentration.',
  enzyme: 'Enzymes lower the activation energy of a reaction and are not used up by it. Heat denatures them.',
  exo: 'An exothermic reaction releases energy to its surroundings, so the enthalpy change is negative.',
  molar: 'Molarity is the number of moles of solute per litre of solution.',
  versailles: 'The Treaty of Versailles was signed on 28 June 1919 and made Germany accept blame and pay reparations.',
  depression: 'Share prices collapsed on Wall Street in October 1929, and unemployment in the United States reached 25 percent by 1933.',
  inflation: 'Inflation is a sustained rise in the general price level, so each unit of currency buys fewer goods.',
  elastic: 'Demand is elastic when a small change in price causes a proportionally larger change in quantity demanded.',
  recursion: 'A recursive function calls itself on a smaller input until it reaches a base case.',
  race: 'A race condition occurs when two threads access shared data at once and the result depends on their timing.',
  hash: 'A hash table stores entries in buckets chosen by a hash function, giving average constant time lookup.',
  newton: "Force equals mass times acceleration, which is Newton's second law of motion.",
  entropy: 'Entropy of an isolated system never decreases, according to the second law of thermodynamics.',
}
const SAME_WORDS = [
  ['what do mitochondria make in a cell', 'mito'], ['define osmosis', 'osmosis'], ['how do enzymes affect activation energy', 'enzyme'],
  ['is enthalpy negative in an exothermic reaction', 'exo'], ['what is molarity', 'molar'], ['when was the treaty of versailles signed', 'versailles'],
  ['when is demand elastic', 'elastic'], ['what is the base case of a recursive function', 'recursion'], ['how does a hash table find entries', 'hash'],
  ["what is newton's second law of motion", 'newton'], ['does entropy decrease in an isolated system', 'entropy'],
]
const OTHER_WORDS = [
  ['why do people get heart attacks', 'infarct'], ['how did the great crash begin', 'depression'], ['why does money lose value', 'inflation'],
  ['bug that only appears when things run in parallel', 'race'],
]
// stands in for an embedding model: texts about the same idea share a direction, whatever words they use
const IDEAS = [/heart attack|myocardial infarction/i, /great crash|wall street/i, /money lose|inflation/i, /in parallel|race condition/i]
const fakeEmbed = async texts => texts.map(t => [...IDEAS.map(re => +re.test(t)), 0.3])

const NOISE = ['people get to the heart of a problem when they attack it early', 'the great hall was where talks begin and people crash after',
  'things of value people lose include money and time', 'the bug club only appears when things run late']
const passages = [
  ...Array.from({ length: 160 }, (_, i) => ({ text: `Diary ${i}: ${NOISE[i % NOISE.length]}.` })),
  ...Object.entries(NOTES).map(([id, text]) => ({ id, text })),
]
async function score(t, questions, { saved }) {
  const vecs = await fakeEmbed(passages.map(p => p.text))
  let found = 0
  for (const [q, want] of questions) {
    const order = await rankPassages(passages.map((p, i) => ({ text: p.text, vec: saved ? vecs[i] : undefined })), q)
    if (order.slice(0, 3).some(o => passages[o.k].id === want)) found++
    else t.diagnostic(`missed: ${q}`)
  }
  t.diagnostic(`answer in the top 3: ${found}/${questions.length}`)
  return found
}

const dir = mkdtempSync(join(tmpdir(), 'lilith-rag-'))
after(() => { configure({ embed: null }); rmSync(dir, { recursive: true, force: true }) })

test('questions that share words with the answer find it by keywords alone', async t => {
  configure({ embed: null })
  assert.equal(await score(t, SAME_WORDS, { saved: false }), SAME_WORDS.length)
})

test('saved vectors find answers that share no useful words with the question', async t => {
  configure({ embed: fakeEmbed })
  assert.equal(await score(t, OTHER_WORDS, { saved: true }), OTHER_WORDS.length)
})

test('meaning search keeps what keywords already found', async t => {
  configure({ embed: fakeEmbed })
  assert.equal(await score(t, SAME_WORDS, { saved: true }), SAME_WORDS.length)
})

test('an answer found by meaning reaches the model, and first', async () => {
  configure({ embed: fakeEmbed })
  const page = async (id, chunks) => ({ id, chunks, vecs: await fakeEmbed(chunks) })
  const pages = [await page('diary', passages.filter(p => !p.id).map(p => p.text)), await page('mito', [NOTES.mito]), await page('infarct', [NOTES.infarct])]
  const out = await retrieve(pages, 'why do people get heart attacks', 1500, { fallback: false, minRel: 0.3, bestFirst: true })
  assert.equal(out[0]?.page.id, 'infarct')
})

test('vectors of another size are replaced, not compared', async () => {
  configure({ embed: fakeEmbed })
  const order = await rankPassages([{ text: 'heart attack causes', vec: [1, 0] }, { text: 'heart rate', vec: [0, 1] }], 'heart attack')
  assert.ok(order.every(o => Number.isFinite(o.sim)), JSON.stringify(order))
})

test('saved sources ignore vectors made by a different model', async () => {
  const doc = (url, text, vec) => ({ url, title: url, chunks: [text], chars: text.length, vecs: [vec], vecModel: 'old-model' })
  const docs = [doc('https://race.test/', NOTES.race, [1, 0, 0, 0, 0.3]), doc('https://infarct.test/', NOTES.infarct, [0, 0, 0, 1, 0.3])]
  writeFileSync(join(dir, 'library.json'), JSON.stringify({ entries: [{ id: '0123456789', url: 'https://race.test/', kind: 'page', on: true, status: 'ready', docs }] }))
  configure({ embed: fakeEmbed })
  const search = model => createLibrary(dir, { embed: fakeEmbed, embedModel: async () => model }).search('heart attack', 2500)
  assert.equal((await search('new-model')).hits[0]?.url, 'https://infarct.test/')
  assert.equal((await search('old-model')).hits[0]?.url, 'https://race.test/')
})
