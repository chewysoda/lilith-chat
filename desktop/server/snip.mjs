// screen snip
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { imgPath, newId, oneLine } from './index.mjs'

// opens Windows' snipping overlay (Win+Shift+S) and waits for the picture to land on the clipboard
const SNIP_PS = `
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();'
$out = $args[0]
$s = [W.U]::GetClipboardSequenceNumber()
Start-Process 'ms-screenclip:'
$end = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $end) {
  Start-Sleep -Milliseconds 200
  if ([W.U]::GetClipboardSequenceNumber() -ne $s) {
    Start-Sleep -Milliseconds 250
    $img = [Windows.Forms.Clipboard]::GetImage()
    if ($img) { $img.Save($out, [Drawing.Imaging.ImageFormat]::Png); "$($img.Width)x$($img.Height)"; exit 0 }
    $s = [W.U]::GetClipboardSequenceNumber()
  }
}
'timeout'
`
export function snip(signal) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('screen snips need Windows. Paste an image instead.'))
    const id = newId() + '.png', out = imgPath(id)
    const ps = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', `& { ${SNIP_PS} }`, out], { windowsHide: true })
    signal.addEventListener('abort', () => { try { ps.kill() } catch {} }, { once: true })
    let txt = '', err = ''
    ps.stdout.on('data', d => { txt += d }); ps.stderr.on('data', d => { err += d })
    ps.on('error', reject)
    ps.on('close', () => {
      const m = /(\d+)x(\d+)/.exec(txt)
      if (m && existsSync(out)) resolve({ id, w: +m[1], h: +m[2] })
      else reject(new Error(/timeout/.test(txt) ? 'no snip taken' : oneLine(err).slice(0, 200) || 'snip failed'))
    })
  })
}
