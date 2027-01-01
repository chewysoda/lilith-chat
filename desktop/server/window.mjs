// app window
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { DATA, ORIGIN } from './index.mjs'

export function findBrowser() {
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
  for (const base of pf) for (const rel of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe']) {
    const f = join(base, rel); if (existsSync(f)) return f
  }
  return null
}
export function openWindow() {
  const b = findBrowser()
  if (!b) { spawn('cmd', ['/c', 'start', '', ORIGIN], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return }
  // its own profile: its own window, taskbar entry and icon, separate from your browsing
  const profile = join(DATA, 'window')
  spawn(b, [`--app=${ORIGIN}`, `--user-data-dir=${profile}`, '--window-size=1440,920', '--no-first-run', '--no-default-browser-check', '--disable-features=Translate'], { detached: true, stdio: 'ignore' }).unref()
}
