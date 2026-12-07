// What she says about what you asked: the topic and kind of the question (and the search, page or picture
// she's on) worked into her lines, so she reacts to the task instead of reciting. Shared by the terminal app
// and the desktop/phone app (served as /quips.js), so it has no imports.

const FILLER = /^(?:hey|hi|hello|ok(?:ay)?|so|yo|um+|please|pls|lilith|quick question|can you|could you|would you|will you|i need you to|i want you to|i need|i want|help me(?: with| understand| out with)?|explain(?: to me)?|tell me(?: about| what| how| why)?|what(?:'s| is| are| was| were| does| do)|how (?:do|does|can|to|did|would|should|is|are)(?: i| you| we)?|why (?:is|are|does|do|did)|who (?:is|was|were)|when (?:is|was|did)|where (?:is|are)|is there|are there|give me|show me|teach me(?: about)?|walk me through|write(?: me)?|make(?: me)?|create|build|solve|find|define|describe|summari[sz]e|translate|compare|fix|debug|i don'?t (?:get|understand)|quiz me on|let'?s talk about|talk about|think about|a|an|the|my|some|this|that|about|on|of)\b[\s,:'"]*/i
const STOP = /^(?:it|this|that|me|you|them|thing|stuff|something|anything|everything|one|ones|again|more|please|now|here|there)$/i
const ADV = /^(?:only|always|never|even|just|really|actually|still|so|very|ever)$/i
const VERB = /^(?:happens?|work|works|mean|means|matters?|occurs?|exists?|comes?|goes|makes?|needs?|keeps?|gets?|feels?|looks?|seems?|causes?|leads?|affects?|differ|differs|change|changes|related)$/i
const TAIL = /^(?:to|for|with|in|at|by|from|into|around|about|under|over|through|between|without|and|or|but|a|an|the|of|on|is|are|me|please|throwing|getting|doing|using)$/i

/** a few words naming what the question is about, or '' */
export function topicOf(text) {
  const quoted = /["“]([^"”\n]{2,40})["”]/.exec(String(text || ''))?.[1] // 'explain "succinate dehydrogenase"': the quoted bit is the point
  if (quoted) return quoted.trim().toLowerCase()
  let s = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/\[\[[^\]]*\]\]/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim()
  s = s.split(/[.?!\n;:]|,\s/)[0] || ''
  for (let i = 0; i < 8; i++) { const t = s.replace(FILLER, ''); if (t === s) break; s = t }
  let words = s.replace(/["'`*_()[\]{}<>]/g, '').split(' ').filter(w => w && !ADV.test(w))
  if (/^(?:what|which|who)$/i.test(words[0]) && VERB.test(words[1] || '')) words = words.slice(2) // "what causes inflation"
  const verb = words.findIndex((w, i) => i > 0 && VERB.test(w)) // "sn1 happen with tertiary carbons": the subject is the topic
  if (verb > 0) words = words.slice(0, verb)
  words = words.slice(0, words.some(w => /^[=+*/^×÷-]$/.test(w)) ? 7 : 4) // an equation keeps its whole self
  while (words.length && (STOP.test(words[words.length - 1]) || TAIL.test(words[words.length - 1]))) words.pop()
  if (!words.length || words.every(w => STOP.test(w))) return ''
  let t = words.join(' ')
  if (t.length > 30) t = t.slice(0, 29).replace(/\s+\S*$/, '') + '…'
  return t.length < 2 ? '' : t.toLowerCase()
}

/** what sort of task it is */
export function kindOf(text, images = 0) {
  const s = String(text || '')
  if (/^\s*(hi|hey|hello|yo|sup|hiya|howdy|good (morning|evening|night))\b[\s!.~?]*$/i.test(s)) return 'hi'
  if (images && s.trim().length < 60) return 'image'
  if (/\b(quiz|flashcards?|test me|practice (problems?|questions?)|mock exam)\b/i.test(s)) return 'quiz'
  if (/```|\b(function|class|def|const|variable|import|exception|stack ?trace|bug|compile|javascript|typescript|python|java|c\+\+|c#|rust|golang|sql|html|css|react|node|npm|regex|api|code|script|error:)\b/i.test(s)) return 'code'
  if (/\d\s*[-+*/^=×÷]\s*[\d(x]|\$[^$]+\$|\b(integral|derivative|differentiate|integrate|equation|solve for|algebra|calculus|matrix|matrices|probability|statistics|theorem|proof|limit|logarithm|geometry|trig\w*|sine|cosine|fraction|percent\w*|vector|polynomial|quadratic)\b/i.test(s)) return 'math'
  if (/\b(chemistry|chemical|molecule|atom|reaction|cells?|dna|rna|protein|physics|force|energy|velocity|acceleration|biology|evolution|photosynthesis|enzyme|organic|quantum|electrons?|gravity|ecosystem|anatomy|virus|bacteria)\b/i.test(s)) return 'science'
  if (/\b(history|historical|war|empire|revolution|century|king|queen|dynasty|ancient|medieval|treaty|president|civilization|colonial)\b/i.test(s)) return 'history'
  if (/\b(essay|poem|story|letter|email|paragraph|rewrite|reword|cover letter|resume|cv|thesis|speech|caption|bio)\b/i.test(s)) return 'write'
  if (images) return 'image'
  return 'general'
}

const pick = xs => xs[Math.floor(Math.random() * xs.length)]

// {t} the topic, {q} the search words, {h} the page; a line that needs one that's missing is skipped
const LINES = {
  wait: {
    general: ["{t}? ugh, fine. on it", "{t}. hold your damn horses", "oh, {t}. gimme a sec", "processing your {t} nonsense…"],
    math: ["math. my favourite way to suffer ∑", "{t}? grabbing my calculator and my patience ∑", "numbers. great. on it ∑"],
    code: ["let me guess: it worked yesterday ⌨", "code. i'm already judging it ⌨", "{t}? cracking my knuckles ⌨"],
    science: ["{t}. lab goggles on ⚗", "science time. don't touch anything ⚗"],
    history: ["{t}? dead people drama. my favourite ☠", "digging up {t}. literally ☠"],
    write: ["writing {t}? i'll make it less boring ✎", "fine, i'll be your ghostwriter ✎"],
    quiz: ["a quiz? oh, you're gonna regret this ✎", "testing you on {t}. no mercy ✎"],
    image: ["ooh, a picture. let me squint at it ◇", "what am i looking at here… ◇"],
    hi: ["hi yourself. what do you want?", "oh, it's you. hi ♱", "hey. skip the small talk, ask me something"],
  },
  thinking: {
    general: ["thinking about {t}… don't rush me", "{t}. big brain time. shh.", "overthinking {t}, as one does ✧"],
    math: ["crunching {t}. shh ∑", "carrying the one… ∑", "doing math in my head. impressed yet? ∑"],
    code: ["reading your code. it hurts ⌨", "tracing {t} in my head ⌨"],
    science: ["working out {t}. science is hard, okay ⚗"],
    history: ["remembering {t}. i was there, obviously ☠"],
    write: ["finding the right words. you clearly couldn't ✎"],
    quiz: ["picking questions you'll hate ✎"],
    image: ["staring at your picture. intensely ◇"],
  },
  answer: {
    general: ["okay, {t}. listen up", "here's the tea on {t}", "{t}, explained. pay attention", "{t}. buckle up, buttercup"],
    math: ["here's the math. follow along ∑", "{t}, step by step. keep up ∑"],
    code: ["code incoming. try not to break it ⌨", "here's the fix. probably ⌨"],
    science: ["{t}: the science bit. concentrate ⚗"],
    history: ["story time: {t} ☠"],
    write: ["draft incoming. you're welcome ✎"],
    quiz: ["question one. no cheating ✎"],
    image: ["okay, here's what's in your picture ◇"],
    hi: ["hi. now talk."],
  },
  search: ["googling \"{q}\" like a peasant ⌕", "asking the internet about {q}. god help us ⌕", "{q}? doomscrolling for it ⌕"],
  reading: ["reading {h} so you don't have to", "skimming {h}. ugh, the ads", "{h}? bold choice. reading…", "reading {h} for your {t}"],
  pics: ["digging up pictures of {q} ◇", "finding a {q} diagram, since words are hard ◇"],
  sources: ["checking your sources for {t}…", "checking your sources. you did save some, right?"],
  done: {
    general: ["{t}: done. clap for me", "there. {t}, sorted. happy now?", "nailed {t}, obviously", "you're welcome. {t} owes me one"],
    math: ["solved. math fears me ∑", "{t}, done. check my work, i dare you ∑"],
    code: ["there. now go run it ⌨", "fixed. probably. test it ⌨"],
    science: ["{t}, explained. you're smarter now. slightly ⚗"],
    history: ["that's {t}. history: still a mess ☠"],
    write: ["done. it's better than yours ✎", "there's your {t}. sign my name on it ✎"],
    quiz: ["your turn. don't embarrass me ✎"],
    image: ["there. that's your picture, decoded ◇"],
    hi: ["there. now ask me something real"],
  },
  doneWeb: ["{t}, fresh off the internet", "read the internet about {t}. you owe me", "facts. sourced. bitch."],
  error: ["{t} broke something. well, shit ☠", "{t} went straight to hell ☠", "error. not my fault btw"],
  stop: ["fine. forget {t}", "rude. {t} can wait then", "wow, okay, cutting me off. noted."],
  // thinking for a while: {s} is how long so far
  slow: {
    short: ["still on {t}. it's hard, okay", "{s} in. don't rush genius ✧", "hmm. {t} is a thinker", "{s}. i'm being thorough, shut up"],
    mid: ["{s} on {t}. this one's chewy", "still thinking. go hydrate ☕", "{s} in. worth it, promise ✧", "{t} is fighting back. {s} and counting"],
    long: ["{s} on {t}. you broke my brain ☠", "{s}. i'm writing a thesis over here", "still going. this better be worth it ♱", "{s} deep in {t}. don't wait up ☾"],
  },
}

// the gentler voice (the terminal app with sass off)
const SOFT = {
  wait: ["{t}… let me see~", "on it~ {t} ✧"],
  thinking: ["✧ thinking about {t}…"],
  answer: ["okay, about {t}~"],
  search: ["searching for {q}~ ⌕"],
  reading: ["reading {h}…"],
  pics: ["finding pictures of {q}~ ◇"],
  sources: ["checking your sources for {t}~"],
  done: ["{t}, done~ ♡", "there you go, {t}~ ✧"],
  doneWeb: ["looked up {t} for you~ ✧"],
  error: ["something went wrong with {t}… ☾"],
  stop: ["okay, stopping~"],
  slow: ["still thinking~ {s} ✧", "thinking hard about {t}~ {s}", "almost there~ {s} ☾"],
}

/**
 * a line for this moment, or '' when there's nothing specific to say (then the caller uses its usual lines)
 * event: wait | thinking | answer | search | reading | pics | sources | done | doneWeb | error | stop | slow
 * ctx: { text, images, query, page, soft, secs }
 */
export function quip(event, ctx = {}) {
  const t = topicOf(ctx.text), k = kindOf(ctx.text, ctx.images || 0)
  const short = v => { v = String(v || '').replace(/\s+/g, ' ').trim(); return v.length > 36 ? v.slice(0, 35).replace(/\s+\S*$/, '') + '…' : v }
  const q = short(ctx.query).toLowerCase(), h = short(ctx.page)
  const secs = Math.round(ctx.secs || 0)
  const s = secs ? (secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m${secs % 60 ? ` ${secs % 60}s` : ''}`) : ''
  const set = ctx.soft ? SOFT[event] : LINES[event]
  if (!set) return ''
  const list = Array.isArray(set) ? set : event === 'slow' ? set[secs < 25 ? 'short' : secs < 60 ? 'mid' : 'long']
    : [...(set[k] || []), ...(k === 'hi' ? [] : set.general || [])]
  const val = { t, q, h, s }
  const ok = list.filter(l => [...l.matchAll(/\{(\w)\}/g)].every(m => val[m[1]]))
  return ok.length ? pick(ok).replace(/\{(\w)\}/g, (_, c) => val[c]) : ''
}

/** when to grumble about a long think: at 12s, 30s, a minute, then every minute */
export const slowMarks = secs => secs >= 60 ? Math.floor(secs / 60) + 2 : secs >= 30 ? 2 : secs >= 12 ? 1 : 0

/** a live "· 23s" for her bubble while a reply hasn't started yet */
export const elapsed = ms => { const s = Math.floor(ms / 1000); return s < 2 ? '' : s < 60 ? ` · ${s}s` : ` · ${Math.floor(s / 60)}m ${s % 60}s` }

// ---------------------------------------------------------------- greetings: the time of day, the day, never the same twice in a row
const GREET = {
  late: ["it's {time}. why are we awake?", "{time}? the witching hour. my time ♱", "past midnight and you're studying? respect. also concerning", "{time} thoughts, huh? spill ☾", "go to bed. …after this one question ☾", "the ghosts are out and so are you. hi ☾"],
  early: ["{time}? who hurt you", "up before the sun. psycho behaviour ☀", "early bird. i hate birds", "coffee first, then questions ☕", "{time}. the sun isn't even up and neither am i"],
  morning: ["morning. coffee's on you ☕", "good morning, i guess. what are we breaking today?", "{day} morning. let's get this over with", "rise and grind, or whatever ☕", "morning, sunshine. ew ☀"],
  afternoon: ["afternoon slump? i'll wake you up ♱", "{day} afternoon. still alive? good", "post-lunch brain fog. let me fix that", "half the day's gone. what've we got?", "afternoon. procrastinating, or actually working?"],
  evening: ["evening. homework o'clock ✎", "{day} evening and you're here. tragic. i love it", "sun's down, i'm up ♱", "evening, darling. what fresh hell?", "dinner done? brain on? let's go"],
  night: ["night owl, huh? same ☾", "{time} and still going. respect ♱", "late-night cram session? say less ☾", "it's getting late. make it quick. or don't ☾", "{day} night. the best time to panic about deadlines"],
}
const DAYS = {
  1: ["monday. ugh. let's get it over with ☠", "new week, same you. hi ♱"],
  5: ["friday! …and you're studying. nerd ♡", "it's friday and you chose me. good taste"],
  6: ["saturday and you're here? dedication. or desperation ✧", "weekend study session. who are you trying to impress?"],
  0: ["sunday. the scaries are real. let's fix that ☾", "sunday night panic? been there ♱"],
}
const SOFT_GREET = {
  late: ["it's late~ don't stay up too long ☾", "{time} already~ one more question? ✧"],
  early: ["good morning~ early start ✧", "up early~ ☀"],
  morning: ["good morning~ ♡", "morning~ ready when you are ✧"],
  afternoon: ["good afternoon~ ✧", "hi~ how's your {day} going? ♡"],
  evening: ["good evening~ ♡", "evening~ what are we doing today? ✧"],
  night: ["good night-ish~ ☾", "late night~ i'm here ♡"],
}
const partOf = h => h < 5 ? 'late' : h < 8 ? 'early' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night'

/** a hello for right now; extra: the caller's own lines to mix in; recent: what she said lately (skipped) */
export function greet({ date = new Date(), soft = false, extra = [], recent = [] } = {}) {
  const part = partOf(date.getHours())
  const day = date.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase()
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase().replace(' ', '')
  const pool = soft ? [...SOFT_GREET[part], ...extra] : [...GREET[part], ...GREET[part], ...(DAYS[date.getDay()] || []), ...extra]
  const lines = pool.map(l => l.replace(/\{time\}/g, time).replace(/\{day\}/g, day))
  const fresh = lines.filter(l => !recent.includes(l))
  return pick(fresh.length ? fresh : lines)
}
