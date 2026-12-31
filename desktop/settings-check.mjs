// settings-check.mjs: keeps a settings save to known keys holding the right kind of value, so one bad request can't break the app
const text = max => v => typeof v === 'string' && v.length <= max
const bool = v => typeof v === 'boolean'
const num = (lo, hi) => v => Number.isFinite(v) && v >= lo && v <= hi
const oneOf = (...xs) => v => xs.includes(v)
const orNull = f => v => v === null || f(v)
const listOf = f => v => Array.isArray(v) && v.length <= 500 && v.every(f)
const shape = fields => v => !!v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).every(k => Object.hasOwn(fields, k) && fields[k](v[k]))

const RULES = {
  model: text(300), web: oneOf('off', 'auto', 'always'), think: orNull(bool), showThinking: bool, sass: bool,
  system: text(20000), ctx: num(512, 1048576), temperature: orNull(num(0, 2)),
  study: shape({ topic: text(2000), style: text(40) }),
  pomodoro: shape({ work: num(1, 600), rest: num(1, 600) }),
  webcfg: shape({
    depth: oneOf('quick', 'normal', 'deep'), fresh: text(20), siteMode: text(20), library: bool, embed: text(300),
    blocked: v => text(20000)(v) || listOf(text(300))(v),
  }),
  code: shape({ on: bool, root: text(1000), run: bool, recent: listOf(text(1000)) }),
}

// { ok: the settings to apply, bad: the known keys whose value was refused }. Unknown keys are dropped.
export function checkSettings(body) {
  const ok = {}, bad = []
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok, bad: ['settings'] }
  for (const [k, v] of Object.entries(body)) {
    if (!Object.hasOwn(RULES, k)) continue
    if (RULES[k](v)) ok[k] = v
    else bad.push(k)
  }
  return { ok, bad }
}
