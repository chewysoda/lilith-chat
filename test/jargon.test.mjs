// the translate tab's bridge, against a stand-in for the Python service
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allowed } from '../desktop/remote.mjs'

const dir = mkdtempSync(join(tmpdir(), 'lilith-jargon-'))
process.env.LILITH_JARGON = dir
const { jargon, stopJargon } = await import('../desktop/jargon.mjs')
after(() => { stopJargon(); rmSync(dir, { recursive: true, force: true }) })

test('a missing translator gives a readable error, every time', async () => {
  for (let i = 0; i < 2; i++) await assert.rejects(jargon('GET', 'status'), /isn't installed/)
})

test('the phone can load the page but never reach the translator', () => {
  for (const f of ['/translate.js', '/translate.css']) assert.ok(allowed('GET', f), f) // app.js imports them
  for (const [m, n] of [['GET', 'status'], ['GET', 'history'], ['POST', 'translate'], ['POST', 'entry/save'], ['POST', 'eval/start']]) assert.ok(!allowed(m, '/api/jargon/' + n), n)
})
