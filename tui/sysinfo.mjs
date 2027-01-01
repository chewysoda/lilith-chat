// system info (neofetch)
import os from 'node:os'
import { execFile } from 'node:child_process'

const short = s => (s || '')
  .replace(/\(R\)|\(TM\)|®|™/g, '').replace(/\d+(st|nd|rd|th) Gen /, '').replace(/Intel Core /, '').replace(/ CPU @.*$/, '')
  .replace(/NVIDIA GeForce /, '').replace(/AMD Radeon /, 'Radeon ').replace(/ Processor/, '').replace(/\s+/g, ' ').trim()
export const info = {
  user: os.userInfo().username, host: os.hostname(), os: os.version(), kernel: os.release(),
  cpu: short(os.cpus()[0]?.model), threads: os.cpus().length, cpuPct: 0, gpu: null, gpuName: '',
  ollama: null, offline: false, models: [], ps: [], // models: Ollama's, then the Claude ones (CLAUDE_MODELS)
  cpuHist: [], gpuHist: [], speedHist: [], // for the sparklines
}
let cpuPrev = os.cpus().map(c => c.times)
export function sampleCpu() {
  const now = os.cpus().map(c => c.times)
  let busy = 0, total = 0
  now.forEach((c, i) => {
    const p = cpuPrev[i] || c
    const d = k => c[k] - p[k]
    const tot = d('user') + d('nice') + d('sys') + d('idle') + d('irq')
    total += tot; busy += tot - d('idle')
  })
  cpuPrev = now
  if (total > 0) info.cpuPct = Math.round((busy / total) * 100)
  pushHist(info.cpuHist, info.cpuPct)
}
export const pushHist = (a, v, n = 40) => { a.push(v); if (a.length > n) a.shift() }
function run(cmd, args) {
  return new Promise(res => execFile(cmd, args, { windowsHide: true, timeout: 8000 }, (err, out) => res(err ? null : String(out))))
}
export async function staticInfo() {
  if (process.platform !== 'win32') return
  const out = await run('powershell', ['-NoProfile', '-Command',
    '(Get-CimInstance Win32_OperatingSystem).Caption; (Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch "Virtual|Parsec|Basic" } | Select-Object -ExpandProperty Name) -join "|"'])
  if (!out) return
  const [cap, gpus] = out.split(/\r?\n/)
  if (cap) info.os = cap.replace(/^Microsoft /, '').trim()
  if (gpus && !info.gpuName) {
    const list = gpus.split('|').map(short).filter(Boolean)
    info.gpuName = list.find(g => /RTX|GTX|Radeon|Arc/.test(g)) || list[0] || ''
  }
}
export async function sampleGpu() {
  const out = await run('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw', '--format=csv,noheader,nounits'])
  if (!out) return
  const [name, util, used, total, temp, power] = out.split(/\r?\n/)[0].split(',').map(s => s.trim())
  info.gpuName = short(name)
  info.gpu = { util: +util, used: +used / 1024, total: +total / 1024, temp: +temp, power: parseFloat(power) }
  pushHist(info.gpuHist, +util || 0)
}
