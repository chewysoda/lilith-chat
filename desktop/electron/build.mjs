// Packages the standalone app: dist\Lilith-win32-x64\Lilith.exe (with lilith's icon and name in Task Manager).
//   node desktop/electron/build.mjs              build it
//   node desktop/electron/build.mjs --shortcut   build it, and add lilith to the Start menu
// The package holds only the shell (main.mjs, preload.cjs) and home.json pointing back at this folder, so it never
// goes stale: rebuild only when main.mjs or preload.cjs change, or the folder moves.
import { packager } from '@electron/packager'
import { mkdirSync, copyFileSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const STAGE = join(ROOT, 'dist', '.stage')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const electronVersion = JSON.parse(readFileSync(join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version

rmSync(STAGE, { recursive: true, force: true })
mkdirSync(STAGE, { recursive: true })
for (const f of ['main.mjs', 'preload.cjs']) copyFileSync(join(HERE, f), join(STAGE, f))
writeFileSync(join(STAGE, 'home.json'), JSON.stringify({ home: ROOT }, null, 2))
writeFileSync(join(STAGE, 'package.json'), JSON.stringify({ name: 'lilith', productName: 'Lilith', version: pkg.version, main: 'main.mjs', type: 'module', private: true }, null, 2))

const [out] = await packager({
  dir: STAGE, out: join(ROOT, 'dist'), name: 'Lilith', executableName: 'Lilith', platform: 'win32', arch: 'x64',
  electronVersion, icon: join(ROOT, 'lilith.ico'), overwrite: true, asar: false, prune: false, quiet: true,
  appCopyright: 'lilith', win32metadata: { CompanyName: 'lilith', FileDescription: 'Lilith', ProductName: 'Lilith', InternalName: 'Lilith' },
})
rmSync(STAGE, { recursive: true, force: true })
const exe = join(out, 'Lilith.exe')
console.log(`built ${exe}`)

if (process.argv.includes('--shortcut')) {
  const lnk = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Lilith.lnk')
  const ps = `$s = (New-Object -ComObject WScript.Shell).CreateShortcut($args[0]); $s.TargetPath = $args[1]; $s.WorkingDirectory = $args[2]; $s.IconLocation = $args[1] + ',0'; $s.Description = 'Lilith'; $s.Save()`
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `& { ${ps} }`, lnk, exe, out])
  console.log(`start menu: ${lnk}`)
}
