// her
import { herFrame, tickHer, HW, HH } from '/her.js'
import { slowMarks, elapsed } from '/quips.js'
import { vars, $, log, pick } from './index.js'

export const HER = {
  hello: ["what fresh hell are we studying today?", "oh good, you're here. sit down.", "back again? fine. what's broken.", "snip it, paste it, i'll explain it ♱"],
  thinking: ["thinking… don't rush me", 'big brain time. shh.', 'overthinking it, as one does ✧', 'thinking. try it sometime'],
  answer: ['okay, listen up', "here's the tea", 'buckle up, buttercup', "pay attention, i'm only saying this once"],
  search: ['googling it like a peasant ⌕', 'doomscrolling for you ⌕', 'asking the internet. god help us ⌕'],
  pics: ['digging up a picture for you ◇', 'finding a diagram, since words are hard ◇'],
  wait: ['ugh, fine. on it', 'hold your damn horses', 'gimme a sec', 'processing your nonsense…'],
  done: ['done. clap for me', 'nailed it, obviously', 'there. happy now?', "that's some damn fine output ♱", 'next. i dare you', "you're welcome, btw"],
  snipped: ['ooh, a snip. let me see that ✂', 'got your screenshot. what am i looking at?', 'snipped. now ask me something about it'],
  stop: ["fine. i'll shut up", 'rude. stopping.', 'wow, okay, cutting me off. noted.'],
  error: ['well, shit. something broke ☠', 'that went straight to hell', 'error. not my fault btw'],
  pat: ["d-don't touch me… …okay one more", 'hands off, creep ♡', 'ugh, fine, you can pat me', "i'll bite. …do it again"],
  idle: ['you gonna type or just stare?', 'tick tock, genius', "staring won't make it click", 'bored. entertain me.', 'study, damn it'],
  study: t => [`${t}? fine. sit down, shut up, learn ✎`, `study mode: ${t}. no phones, no excuses ✎`, `teaching you ${t}. god help us both ✎`],
  studyOff: ['class dismissed. finally ☾', 'done studying? your brain thanks me'],
  focus: ['focus time. phone face down. now. ◷', "25 minutes. don't you dare open tiktok ◷", 'timer on. i am watching you ◷'],
  focusDone: ['time! take a break, you earned like half of it ☕', 'pomodoro done. stretch, hydrate, come back ☕', 'break time. touch grass for 5 minutes ☕'],
  restDone: ["break's over. back to the grind ◷", 'okay, rested enough. back to work ◷'],
  cards: n => [`${n} cards. let's see what actually stuck`, `${n} flashcards, fresh from the coffin ✧`],
  cardsDone: ['deck cleared. your brain is slightly less smooth now ♡', "that's all of them. go you, i guess ✧"],
  quizGood: s => [`${s}. okay, genius, i see you ♱`, `${s}. damn. i'm almost proud`],
  quizBad: s => [`${s}. we have work to do ☠`, `${s}. that's… a start. review time`],
  notes: ['notes done. prettier than yours ✎', 'there, your notes. try reading them this time ✎'],
}
let speech = '', shown = 0, mood = 'calm', moodUntil = 0, blink = 0, tick = 0; vars.lastTok = 0; let lastAct = Date.now()
export function say(text) { speech = text; shown = 0 }
export function setMood(m, ms = 4000) { mood = m; moodUntil = Date.now() + ms }
const herCtx = $('#herCanvas').getContext('2d')
const frameImg = herCtx.createImageData(HW, HH)
const miniCtx = $('#herMini').getContext('2d') // her face above the composer, on a phone
miniCtx.imageSmoothingEnabled = false
function herFace() {
  let eyes = 'open', mouth = 'rest'
  const m = mood
  if (m === 'happy') mouth = 'closed'
  if (m === 'patted') { eyes = 'squint'; mouth = 'closed' }
  if (m === 'thinking') eyes = Math.floor(tick / 20) % 2 ? 'half' : 'open'
  if (m === 'sleepy') { eyes = 'closed'; mouth = 'closed' }
  if (blink > 0 && eyes !== 'squint') eyes = blink === 2 ? 'half' : 'closed'
  if (vars.gen && Date.now() - vars.lastTok < 450) mouth = ['open', 'wide', 'closed', 'open'][Math.floor(tick / 2) % 4]
  return { eyes, mouth, mood: m === 'thinking' ? 'calm' : m, theme: document.body.classList.contains('claude') ? 'lavender' : '' }
}
function herTick() {
  tick++
  if (Date.now() > moodUntil && !vars.gen) mood = Date.now() - lastAct > 180000 ? 'sleepy' : 'calm'
  if (vars.gen && mood !== 'worried') mood = vars.gen.phase === 'think' ? 'thinking' : 'calm'
  if (blink > 0) blink--; else if (Math.random() < 0.02) blink = 3
  tickHer(tick, mood)
  const px = herFrame(tick, herFace()), d = frameImg.data
  for (let i = 0; i < px.length; i++) { const c = px[i]; d[i * 4] = c >> 16 & 255; d[i * 4 + 1] = c >> 8 & 255; d[i * 4 + 2] = c & 255; d[i * 4 + 3] = 255 }
  herCtx.putImageData(frameImg, 0, 0)
  if (miniCtx.canvas.offsetParent) miniCtx.drawImage(herCtx.canvas, 10, 8, 44, 44, 0, 0, 44, 44)
  if (shown < speech.length) shown = Math.min(speech.length, shown + 2)
  // while the reply hasn't started: how long she's been at it, a grumble now and then, and the clock on the thinking label
  let tail = ''
  if (vars.gen && vars.gen.phase !== 'answer') {
    const ms = Date.now() - vars.gen.start, mark = slowMarks(ms / 1000)
    if (mark > (vars.gen.slow || 0)) { vars.gen.slow = mark; const l = vars.gen.line?.('slow', { secs: ms / 1000 }); if (l) say(l) }
    tail = elapsed(ms)
    if (tick % 5 === 0) {
      const el = log.querySelector(`.msg[data-i="${vars.chat.messages.indexOf(vars.gen.msg)}"]`)
      const label = vars.gen.phase === 'tool' ? 'looking things up…' : 'thinking…'
      const sum = el?.querySelector('.think summary'), wait = el?.querySelector('.waiting')
      if (sum && !vars.gen.msg.thinkMs) sum.textContent = `thinking… ${Math.floor((Date.now() - (vars.gen.thinkStart || vars.gen.start)) / 1000)}s`
      if (wait) wait.textContent = label + elapsed(ms)
    }
  }
  const text = speech.slice(0, shown) + (shown >= speech.length ? tail : '')
  if (text !== $('#say').textContent) $('#say').textContent = $('#sayMini').textContent = text
  if (!vars.gen && mood !== 'sleepy' && Date.now() - lastAct > 90000 && Math.random() < 0.002) say(pick(HER.idle))
}
setInterval(herTick, 90)
for (const c of ['#herCanvas', '#herMini']) $(c).addEventListener('click', () => { setMood('patted', 2500); say(pick(HER.pat)); lastAct = Date.now() })
const wake = () => { lastAct = Date.now(); if (mood === 'sleepy') { mood = 'calm'; say("huh?! i'm awake, i'm awake, damn") } }
addEventListener('keydown', wake); addEventListener('mousedown', wake)
