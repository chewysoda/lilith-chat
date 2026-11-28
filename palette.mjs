// node palette.mjs — prints every lilith colour, as swatches and as the bits of UI that use them.
// Needs a truecolor terminal (Windows Terminal, WezTerm, Ghostty…).
const L = {
  bg: 0x08060b, bone: 0xe9e1ee, bright: 0xfff7fa, rose: 0xe8336f, wine: 0x6e1233, blood: 0xff1f4b,
  lilac: 0xa58bdc, gold: 0xb8995c, teal: 0x7fd6e8, dim: 0x7d6e89, faint: 0x34283f,
  bubble: 0x211b2c, input: 0x180912, bar: 0x831f42, quote: 0x574974,
  code: 0xc8b6ff, codebg: 0x110b16, codeHead: 0x261d32,
}
const D = { delBg: 0x4a0f22, addBg: 0x123a3a, delWord: 0x7c1838, addWord: 0x1d6464, delDim: 0x2e0b17, addDim: 0x0d2526, del: 0xff1f4b, add: 0x7fd6e8 }
const N = { amethyst: 0xb48cff, deep: 0x4b2a7a, orchid: 0xd6a8ff, soft: 0x8f84c9, red: 0xff3355, bone: 0xe8e0f0, night: 0x0b0713, net: 0x7fd1c7 }

const W = 64
const rgb = (c, k) => `\x1b[${k};2;${c >> 16 & 255};${c >> 8 & 255};${c & 255}m`
const paint = (s, fg, bg, at = '') => `${at}${fg != null ? rgb(fg, 38) : ''}${bg != null ? rgb(bg, 48) : ''}${s}\x1b[0m`
const hex = c => '#' + c.toString(16).padStart(6, '0')
const vis = s => [...s.replace(/\x1b\[[0-9;]*m/g, '')].length
// one full-width row on a background, built from [text, fg, bg?, attrs?] pieces
const row = (bg, ...parts) => {
  let out = '', w = 0
  for (const [t, fg, pbg, at] of parts) { out += paint(t, fg, pbg ?? bg, at); w += [...t].length }
  return out + paint(' '.repeat(Math.max(0, W - w)), null, bg)
}
const blank = bg => row(bg)
const title = t => console.log('\n' + row(L.bg, ['  † ', L.rose, null, '\x1b[1m'], [t, L.lilac, null, '\x1b[1;3m']))
const swatches = (set) => {
  for (const [name, c] of Object.entries(set)) {
    const light = ((c >> 16 & 255) * 299 + (c >> 8 & 255) * 587 + (c & 255) * 114) / 1000 > 140
    console.log(row(L.bg, ['  ', null], ['        ', null, c], ['  ', null], [name.padEnd(10), L.bone], [hex(c).padEnd(9), L.dim], [' Aa sample ', light ? L.bg : L.bone, c], [' ', null], ['Aa text', c]))
  }
}

process.stdout.write('\x1b[0m')
title('lilith palette'); swatches(L)
title('diff colours'); swatches(D)
title('nyx violet (claude tab)'); swatches(N)

title('chat')
console.log(blank(L.bg))
console.log(row(L.bg, ['        ▗' + '▄'.repeat(41) + '▖', L.bubble]))
console.log(row(L.bg, ['        ', null], ['  hey lilith, does this look goth enough?  ', L.bone, L.bubble]))
console.log(row(L.bg, ['        ▝' + '▀'.repeat(41) + '▘', L.bubble]))
console.log(row(L.bg, ['  ▎ ', L.bar], ['barely. ', L.bone], ['bold', L.bright, null, '\x1b[1m'], [' and ', L.bone], ['inline code', L.code]))
console.log(row(L.bg, ['  ▎ ', L.bar], ['┃ ', L.quote], ['a quote, whispered from the void', L.lilac, null, '\x1b[3m']))
console.log(row(L.bg, ['  ▎ ', L.bar], ['⚠ warning / memory  ', L.gold], ['✓ success  ', L.teal], ['! error', L.blood]))
console.log(row(L.bg, ['  ▎ ', L.bar], ['21:47 · hints and timestamps', L.dim, null, '\x1b[3m']))
console.log(row(L.bg, ['  ' + '─'.repeat(W - 4), L.faint]))
console.log(row(L.input, [' ❯ ', L.rose, null, '\x1b[1m'], ['what you type goes here', L.bone], ['█', L.rose]))
console.log(row(L.bg, ['  ╘' + '═'.repeat(30) + '╛ wine borders', L.wine]))

title('code block')
console.log(row(L.codeHead, ['  ', null], ['† ', L.rose], ['javascript', L.lilac, null, '\x1b[1;3m']))
for (const l of ["// summon the night", "const coven = ['lilith', 'nyx', 'hecate']", "function hex(name, power = 13) {", "  return `${name} curses you`", "}"])
  console.log(row(L.codebg, ['  ' + l, L.code, null, l.startsWith('//') ? '\x1b[3m' : '']))

title('edit diff')
const diff = (sign, pre, mid, post, bg, word, fg) => console.log(row(bg, ['  ' + sign + ' ', fg, null, '\x1b[1m'], [pre, L.code], [mid, L.code, word], [post, L.code]))
diff('−', 'const power = ', '13', '', D.delBg, D.delWord, D.del)
diff('+', 'const power = ', '666', '', D.addBg, D.addWord, D.add)
diff('−', "return name + ' ", 'hexes you', "'", D.delBg, D.delWord, D.del)
diff('+', "return name + ' ", 'curses you forever', "'", D.addBg, D.addWord, D.add)
console.log(row(L.bg, ['  rejected (dimmed):', L.dim, null, '\x1b[3m']))
diff('−', 'const power = 13', '', '', D.delDim, null, L.dim)
diff('+', 'const power = 666', '', '', D.addDim, null, L.dim)

title('claude tab (nyx)')
console.log(row(N.night, ['  ', null], [' lilith ', L.lilac, 0x110e17], [' ', null], [' claude ', N.night, N.amethyst, '\x1b[1m'], ['  ', null], ['╭' + '─'.repeat(30) + '╮', N.deep]))
console.log(row(N.night, ['  ⏺ ', N.net], ['Edit', N.bone, null, '\x1b[1m'], ['(scratch/hex.js)', N.bone], [' · +2 −2', N.soft]))
console.log(row(N.night, ['  ⏺ ', N.red], ['Bash', N.bone, null, '\x1b[1m'], ['(rm -rf /)', N.bone], [' · refused', N.soft]))
console.log(row(N.night, ['  ✶ ', L.rose, null, '\x1b[1m'], ['Conjur', L.rose], ['ing', 0xf499b5], ['…', L.rose], [' (12s · ↓ 1.2k tokens · esc to interrupt)', N.soft]))
console.log(row(N.night, ['  ⏵⏵ accept edits on', N.orchid], ['   ⏸ plan mode', L.lilac]))
console.log(row(N.night, ['  ', null], ...Object.values(N).map(c => ['▀▀ ', c])))
console.log()
