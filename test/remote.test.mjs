// what the phone port lets through: everything the phone app needs, nothing that drives the PC
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowed } from '../desktop/remote.mjs'

test('the phone app can use chats, study tools, sources and search', () => {
  const ok = [
    ['GET', '/'], ['GET', '/index.html'], ['GET', '/app.js'], ['GET', '/style.css'], ['GET', '/her.js'], ['GET', '/quips.js'],
    ['GET', '/vendor/katex.min.js'], ['GET', '/vendor/fonts/cormorant-600-italic.woff2'],
    ['GET', '/api/state'], ['POST', '/api/chat'], ['GET', '/api/chats'], ['PUT', '/api/chats/20261207-abcd'], ['DELETE', '/api/chats/20261207-abcd'],
    ['POST', '/api/images'], ['GET', '/img/20261207-abcd.png'], ['POST', '/api/settings'],
    ['POST', '/api/task'], ['POST', '/api/mapbuild'], ['POST', '/api/pdf'],
    ['GET', '/api/decks'], ['PUT', '/api/notes'], ['GET', '/api/maps'], ['PUT', '/api/folders'],
    ['GET', '/api/sources'], ['POST', '/api/sources/0123456789/crawl'], ['POST', '/api/sources/search'],
    ['GET', '/api/search'], ['GET', '/api/read'], ['GET', '/api/proxy'],
  ]
  for (const [m, p] of ok) assert.ok(allowed(m, p), `${m} ${p}`)
})

test('it never reaches anything that drives the PC', () => {
  const no = [
    ['POST', '/api/snip'], ['POST', '/api/listen'], ['GET', '/api/alive'],
    ['GET', '/api/code/project'], ['POST', '/api/code/project'], ['POST', '/api/code/pick'], ['GET', '/preview/index.html'],
    ['GET', '/api/remote'], ['POST', '/api/remote'], // the token and the phone switch itself
    ['GET', '/vendor/../server.mjs'], ['GET', '/vendor/..%2fserver.mjs'], ['GET', '/../config.json'],
    ['DELETE', '/api/decks'], ['POST', '/api/state'], ['GET', '/api/chats/../../config'],
  ]
  for (const [m, p] of no) assert.ok(!allowed(m, p), `${m} ${p}`)
})
