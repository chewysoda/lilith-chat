import { test } from 'node:test'
import assert from 'node:assert/strict'
import { topicOf, kindOf, quip, greet, slowMarks, elapsed } from '../quips.mjs'

test('topicOf finds what the question is about', () => {
  const cases = {
    'can you explain photosynthesis to me?': 'photosynthesis',
    'explain the krebs cycle please': 'krebs cycle',
    'how does integration by parts work?': 'integration by parts',
    'why does SN1 only happen with tertiary carbons?': 'sn1',
    'what causes inflation': 'inflation',
    'How do I solve 2x + 3 = 11': '2x + 3 = 11',
    'Write me a cover letter for a barista job': 'cover letter',
    'From my mind map of Cellular Respiration: explain "Succinate Dehydrogenase" (under Krebs Cycle)': 'succinate dehydrogenase',
  }
  for (const [q, want] of Object.entries(cases)) assert.equal(topicOf(q), want, q)
})

test('topicOf gives nothing for questions with no topic', () => {
  for (const q of ['', 'hi', 'what is this', 'explain it']) assert.equal(topicOf(q), '', q)
})

test('kindOf sorts questions', () => {
  assert.equal(kindOf('hi'), 'hi')
  assert.equal(kindOf('solve 2x + 3 = 11'), 'math')
  assert.equal(kindOf('my python script throws a KeyError'), 'code')
  assert.equal(kindOf('explain photosynthesis'), 'science')
  assert.equal(kindOf('tell me about the french revolution'), 'history')
  assert.equal(kindOf('write me a cover letter'), 'write')
  assert.equal(kindOf('quiz me on cell biology'), 'quiz')
  assert.equal(kindOf('', 1), 'image')
})

test('quip works the topic, search and page in, and skips lines it has nothing for', () => {
  for (let i = 0; i < 30; i++) {
    const w = quip('wait', { text: 'tell me about the french revolution' })
    assert.ok(w && !/\{[tqh]\}/.test(w), w)
    assert.match(quip('search', { text: 'x', query: 'krebs cycle' }), /krebs cycle/)
    assert.match(quip('reading', { text: 'x', page: 'en.wikipedia.org' }), /en\.wikipedia\.org/)
  }
  assert.equal(quip('search', { text: 'anything' }), '') // no query, no search line
  assert.equal(quip('nonsense', { text: 'x' }), '')
})

test('the gentle voice stays gentle', () => {
  for (let i = 0; i < 20; i++) assert.doesNotMatch(quip('error', { text: 'krebs cycle', soft: true }), /shit|hell/)
})

test('long thinks: marks, wording and the running clock', () => {
  assert.deepEqual([5, 12, 29, 30, 59, 60, 119, 120].map(slowMarks), [0, 1, 1, 2, 2, 3, 3, 4])
  assert.match(quip('slow', { text: 'krebs cycle', secs: 75 }), /1m 15s|krebs cycle|still going/)
  assert.equal(elapsed(1500), '')
  assert.equal(elapsed(23000), ' · 23s')
  assert.equal(elapsed(95000), ' · 1m 35s')
})

test('greet fits the time of day and avoids what she said lately', () => {
  const late = new Date(2026, 11, 7, 2, 14)
  const seen = new Set()
  for (let i = 0; i < 40; i++) seen.add(greet({ date: late }))
  assert.ok([...seen].some(l => l.includes('2:14am')), 'some late-night lines carry the time')
  const recent = [...seen]
  const fresh = greet({ date: late, recent: recent.slice(0, recent.length - 1) })
  assert.equal(fresh, recent[recent.length - 1], 'the only line not said lately')
  assert.doesNotMatch(greet({ date: new Date(2026, 11, 7, 9, 0), soft: true }), /hell|shit/)
})
