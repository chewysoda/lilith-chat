import dns from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

const UA = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'accept-language': 'en-US,en;q=0.9',
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', copy: '©', reg: '®', trade: '™', rupee: '₹', euro: '€', pound: '£' }
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m }
  return ENT[e.toLowerCase()] ?? m
})
const stripTags = s => decode(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
const JUNK = /(^|[\s_-])(ads?|advert\w*|sponsor\w*|promo\w*|banner|cookie\w*|consent|gdpr|newsletter|subscribe|signup|related|recommend\w*|share|sharing|social|comments?|popup|modal|outbrain|taboola|breadcrumbs?|sidebar|menu|navbar|nav|footer|toolbar|paywall|disclaimer|skip-link|sr-only|visually-hidden)($|[\s_-])/i
function dropJunk(html) {
  const open = /<(div|section|aside|ul|ol|span|p|figure|table|form|dialog)\b([^>]*)>/gi
  let out = '', last = 0, m
  while ((m = open.exec(html))) {
    const attrs = m[2]
    const words = [...attrs.matchAll(/\b(?:class|id|role|data-testid)\s*=\s*["']([^"']*)["']/gi)].map(x => x[1]).join(' ')
    const role = /\brole\s*=\s*["'](navigation|banner|complementary|contentinfo|dialog|alert)["']/i.test(attrs)
    const hidden = /\baria-hidden\s*=\s*["']true["']|\shidden(\s|$|=)|display\s*:\s*none/i.test(attrs)
    if (!(role || hidden || (words && JUNK.test(words)))) continue
    const tag = m[1].toLowerCase()
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
    re.lastIndex = m.index + m[0].length
    let depth = 1, end = -1, x
    while ((x = re.exec(html))) {
      if (x[1]) { if (--depth === 0) { end = x.index + x[0].length; break } } else depth++
    }
    if (end < 0) continue
    out += html.slice(last, m.index) + ' '
    last = end
    open.lastIndex = end
  }
  return out + html.slice(last)
}
function htmlToText(html) {
  const title = stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '')
  let body = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|head|nav|footer|header|form|iframe|template|aside|button|select|dialog|picture|video|audio|canvas)\b[\s\S]*?<\/\1>/gi, ' ')
  body = dropJunk(body)
  body = /<main\b[\s\S]*?<\/main>/i.exec(body)?.[0] || /<article\b[\s\S]*?<\/article>/i.exec(body)?.[0] || body
  body = body
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<h[1-6][^>]*>/gi, '\n\n## ')
    .replace(/<t[dh][^>]*>/gi, ' | ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/pre|\/blockquote|\/table)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  const lines = decode(body).replace(/[ \t\f\v\u00a0]+/g, ' ').split('\n').map(l => l.trim())
    // leftover furniture lines: "Advertisement", "Share", "Accept cookies"…
    .filter(l => l && !/^(##)?[\s•|·–-]*$/.test(l) &&!/^(advertisement|sponsored|ad|share|tweet|print|email|menu|close|skip to (main )?content|read more|loading…?|subscribe|sign in|log in|accept( all)?( cookies)?)$/i.test(l))
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { title, text }
}
function bingTarget(href) {
  href = decode(href)
  const m = /[?&]u=a1([^&]+)/.exec(href)
  if (!m) return href
  try { return Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8') } catch { return href }
}
const AD_HOSTS = /(^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|amazon-adsystem\.com|taboola\.com|outbrain\.com|adnxs\.com|criteo\.com)$/i
const RANK_STOP = new Set(('a an the and or of in on at to for from by with is are was were be been being what which who whom whose when where why how ' +
  'does do did can could should would will it its this that these those latest current currently today now new newest recent recently ' +
  'me my i you your vs versus about please tell find show give get best top good some any there their than then just also last next ' +
  'won win this year week month').split(' '))
const queryTerms = q => [...new Set((q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.+#-]*/gu) || [])
  .map(w => w.replace(/[.-]+$/, '')).filter(w => w.length > 1 && !RANK_STOP.has(w)))]
// a cloaked Brave link opens a small Brave page with the real address inside
async function uncloak(r, signal) {
  if (!r.cloaked) return r
  try {
    const res = await fetchPublic(r.url, { headers: UA, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
    if (res.url && !/(^|\.)brave\.com$/.test(new URL(res.url).hostname)) return { ...r, url: res.url, cloaked: false }
    const html = (await res.text()).slice(0, 300_000)
    for (const m of html.matchAll(/https?:\/\/[^"'\s<>\\]+/g)) {
      const url = decode(m[0])
      try {
        const h = new URL(url).hostname
        if (h.includes('.') && !/(^|\.)(brave\.com|w3\.org|bravesoftware\.com)$/.test(h)) return { ...r, url, cloaked: false }
      } catch {}
    }
  } catch (e) { if (signal.aborted) throw e }
  return null
}
const PRIVATE = new BlockList()
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]]) PRIVATE.addSubnet(ip, bits, 'ipv4') // 100.64/10 is Tailscale
for (const [ip, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) PRIVATE.addSubnet(ip, bits, 'ipv6')
function privateHost(host) {
  host = host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  // IPv4 inside IPv6 ([::ffff:127.0.0.1], which URL normalises to ::ffff:7f00:1, or the NAT64 form): check the IPv4
  const mapped = /^(?:::ffff:|64:ff9b::)(?:([\d.]+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(host)
  if (mapped) host = mapped[1] || [parseInt(mapped[2], 16) >> 8, parseInt(mapped[2], 16) & 255, parseInt(mapped[3], 16) >> 8, parseInt(mapped[3], 16) & 255].join('.')
  const v = isIP(host)
  return v ? PRIVATE.check(host, v === 6 ? 'ipv6' : 'ipv4') : host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
}
const hostPath = url => { try { const u = new URL(url); return (u.hostname.replace(/^www\./, '') + u.pathname).replace(/\/$/, '') } catch { return url } }

// Redirects are followed by hand: fetch would contact a private address before anything could check it.
async function fetchPublic(url, opts = {}) {
  let u = new URL(url)
  for (let hop = 0; hop <= 10; hop++) {
    if (!/^https?:$/.test(u.protocol)) throw new Error('only http and https links can be opened')
    const found = privateHost(u.hostname) ? [] : await dns.lookup(u.hostname, { all: true }).catch(() => [])
    if (privateHost(u.hostname) || found.some(a => privateHost(a.address))) throw new Error('local and private network addresses are blocked')
    const res = await fetch(u.href, { ...opts, redirect: 'manual' })
    const to = [301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')
    if (!to) return res
    await res.body?.cancel()
    u = new URL(to, u)
  }
  throw new Error('too many redirects')
}

export { fetchPublic, stripTags, bingTarget, AD_HOSTS, queryTerms, uncloak, privateHost, hostPath, UA, decode, htmlToText }
