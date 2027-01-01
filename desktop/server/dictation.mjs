// dictation (Windows speech, offline): the app window has no cloud speech service
import { spawn } from 'node:child_process'
import { oneLine } from './index.mjs'

const LISTEN_PS = `
Add-Type -AssemblyName System.Speech
$r = New-Object System.Speech.Recognition.SpeechRecognitionEngine
try { $r.SetInputToDefaultAudioDevice() } catch { 'ERR:no microphone found'; exit 1 }
$r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$r.InitialSilenceTimeout = [TimeSpan]::FromSeconds(8)
$r.EndSilenceTimeout = [TimeSpan]::FromSeconds(1.2)
for ($i = 0; $i -lt 30; $i++) {
  $res = $r.Recognize([TimeSpan]::FromSeconds(15))
  if (-not $res) { break }
  [Console]::Out.WriteLine('PART:' + $res.Text); [Console]::Out.Flush()
}
'END'
`
export function listen(signal, onPart) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('dictation needs Windows'))
    const ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `& { ${LISTEN_PS} }`], { windowsHide: true })
    signal.addEventListener('abort', () => { try { ps.kill() } catch {} }, { once: true })
    let buf = '', err = ''
    const parts = []
    ps.stdout.on('data', d => {
      buf += d
      let k
      while ((k = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1)
        if (line.startsWith('PART:')) { parts.push(line.slice(5)); onPart(parts.join(' ')) }
        if (line.startsWith('ERR:')) err = line.slice(4)
      }
    })
    ps.stderr.on('data', d => { err ||= oneLine(String(d)).slice(0, 200) })
    ps.on('error', reject)
    ps.on('close', () => parts.length || !err ? resolve(parts.join(' ')) : reject(new Error(err)))
  })
}
