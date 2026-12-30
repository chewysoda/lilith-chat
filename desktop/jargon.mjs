// the translate tab's backend: jargon_core, a Python service in its own folder next to this one (or LILITH_JARGON).
// Started on first use. It quits by itself when its stdin closes, so it can't outlive lilith.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = process.env.LILITH_JARGON || join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'jargon-translator')
const PYTHON = process.platform === 'win32' ? join(DIR, '.venv', 'Scripts', 'python.exe') : join(DIR, '.venv', 'bin', 'python')

let child = null, ready = null

function startJargon() {
  return new Promise((resolve, reject) => {
    if (!existsSync(join(DIR, 'jargon_core', 'service.py'))) return reject(new Error(`the translator isn't installed. expected it in ${DIR}`))
    if (!existsSync(PYTHON)) return reject(new Error(`the translator has no Python environment. its README says how to make one (${DIR})`))
    const proc = child = spawn(PYTHON, ['-m', 'jargon_core.service', '--parent-pipe'], { cwd: DIR, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = '', err = ''
    const timer = setTimeout(() => { proc.kill(); reject(new Error("the translator didn't start within 30 s")) }, 30000)
    proc.stdin.on('error', () => {})
    proc.stdout.on('data', d => {
      out += d
      const port = /\{"port": (\d+)\}/.exec(out)?.[1]
      if (port) { clearTimeout(timer); resolve(+port) }
    })
    proc.stderr.on('data', d => { err = (err + d).slice(-2000) })
    proc.on('error', e => { clearTimeout(timer); reject(e) })
    proc.on('exit', () => {
      clearTimeout(timer)
      if (child === proc) child = ready = null
      reject(new Error(`the translator stopped: ${err.trim().split('\n').pop() || 'no reason given'}`))
    })
  })
}

function port() {
  ready ||= startJargon().catch(e => { ready = null; throw e })
  return ready
}

// passes one call through: { status, body } with body already a JSON string
export async function jargon(method, name, search = '', body = undefined) {
  const base = `http://127.0.0.1:${await port()}`
  const r = await fetch(`${base}/api/${name}${search}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body })
  return { status: r.status, body: await r.text() }
}

export function stopJargon() { child?.stdin.end(); child = ready = null }
