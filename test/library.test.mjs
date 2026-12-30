// pasting links into the sources dialog (desktop/library.mjs)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLinks } from '../desktop/library.mjs'

test('parseLinks finds full links and bare domains in pasted text', () => {
  assert.deepEqual(parseLinks('see https://a.com/x, docs.python.org/3 and <c.net/docs>.'),
    ['https://a.com/x', 'https://docs.python.org/3', 'https://c.net/docs'])
})

test('parseLinks drops #fragments and duplicates', () => {
  assert.deepEqual(parseLinks('https://a.com/page#intro https://a.com/page#end'), ['https://a.com/page'])
})

test('parseLinks ignores numbers, plain words and non-web links', () => {
  assert.deepEqual(parseLinks('version 3.12 costs 9.99 hello ftp://a.com/x mailto:me@a.com'), [])
})

test('parseLinks refuses local and private addresses', () => {
  assert.deepEqual(parseLinks('http://localhost:3000 http://192.168.1.1 http://127.0.0.1/admin http://router.local'), [])
})
