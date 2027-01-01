import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { terms, stem, chunk, htmlToText, rerank, coverage, queryTerms, pageLinks, privateHost, hostPath, onSites } from '../desktop/web.mjs'

test('stem makes plurals and -ing forms match', () => {
  assert.equal(stem('prices'), stem('price'))
  assert.equal(stem('causes'), stem('cause'))
  assert.equal(stem('running'), 'run')
  assert.equal(stem('studies'), 'study')
  assert.equal(stem('class'), 'class') // "ss" isn't a plural
  assert.equal(stem('f1'), 'f1')
})

test('terms drops filler words and stems the rest', () => {
  assert.deepEqual(terms('What is the price of the iPhones?'), ['pric', 'iphon'])
  assert.deepEqual(terms('prices'), terms('price'))
  assert.deepEqual(terms(''), [])
})

test('chunk keeps short paragraphs together and cuts walls of text at a sentence end', () => {
  assert.deepEqual(chunk('one\ntwo'), ['one\ntwo'])
  const wall = ('This is a sentence. ').repeat(100)
  const parts = chunk(wall, 200)
  assert.ok(parts.length > 1)
  for (const p of parts) assert.ok(p.length <= 300, `passage of ${p.length} chars`)
  assert.ok(parts.every(p => p.endsWith('.')), 'each cut lands on a full stop')
})

test('htmlToText keeps the article and drops scripts, menus and furniture', () => {
  const html = `<html><head><title>Photosynthesis &amp; light</title><script>alert(1)</script></head><body>
    <nav>Home | About</nav><header>Site header</header>
    <main><h1>Photosynthesis</h1><p>Plants turn light into sugar.</p><ul><li>Light reactions</li><li>Calvin cycle</li></ul>
    <p>Advertisement</p></main><footer>© 2026</footer></body></html>`
  const { title, text } = htmlToText(html)
  assert.equal(title, 'Photosynthesis & light')
  assert.match(text, /## Photosynthesis/)
  assert.match(text, /Plants turn light into sugar\./)
  assert.match(text, /• Light reactions/)
  for (const junk of ['alert', 'Home | About', 'Site header', '©', 'Advertisement']) assert.ok(!text.includes(junk), `kept "${junk}"`)
})

test('queryTerms drops ranking filler like "latest"', () => {
  assert.deepEqual(queryTerms('latest stable version of Node.js'), ['stable', 'version', 'node.js'])
})

test('rerank puts on-topic results above news front pages', () => {
  const results = [
    { title: 'Latest news today', snippet: 'Breaking stories', url: 'https://news.example.com/' },
    { title: 'Node.js 24 is the stable version', snippet: 'Download the stable Node.js release', url: 'https://nodejs.org/en/download' },
  ]
  const ranked = rerank(results, 'latest stable version of node.js')
  assert.equal(ranked[0].url, 'https://nodejs.org/en/download')
})

test('rerank always keeps an instant answer first', () => {
  const ranked = rerank([{ title: 'Something', snippet: 'node.js node.js', url: 'https://a.com/x' }, { title: 'Instant answer', snippet: '42', url: '' }], 'node.js')
  assert.equal(ranked[0].title, 'Instant answer')
})

test('coverage is the share of query words a result mentions', () => {
  const r = { title: 'Chlorophyll absorbs light', snippet: '', url: 'https://a.com' }
  assert.equal(coverage(r, ['chlorophyll', 'light']), 1)
  assert.equal(coverage(r, ['chlorophyll', 'mitochondria']), 0.5)
})

test('pageLinks resolves relative links, drops fragments, and skips non-web links', () => {
  const links = pageLinks('<a href="/docs#top">a</a><a href=\'b.html\'>b</a><a href=c>c</a><a href="mailto:x@y.z">m</a><a href="javascript:void(0)">j</a>', 'https://site.com/dir/page')
  assert.deepEqual(links.sort(), ['https://site.com/dir/b.html', 'https://site.com/dir/c', 'https://site.com/docs'])
})

test('privateHost blocks local and private addresses', () => {
  for (const h of ['localhost', 'a.localhost', 'printer.local', '127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '172.31.255.255', '169.254.1.1', '0.0.0.0', '[::1]', 'fd00::1'])
    assert.ok(privateHost(h), h)
})

test('privateHost lets public addresses through', () => {
  for (const h of ['example.com', '8.8.8.8', '172.32.0.1', '11.0.0.1', 'localhost.example.com'])
    assert.ok(!privateHost(h), h)
})

test('privateHost blocks IPv4-mapped IPv6 loopback and private addresses', () => {
  // what `new URL('http://[::ffff:127.0.0.1]/').hostname` gives
  for (const url of ['http://[::ffff:127.0.0.1]/', 'http://[::ffff:192.168.1.1]/', 'http://[::]/'])
    assert.ok(privateHost(new URL(url).hostname), url)
})

test('hostPath and onSites match a site and its subdomains, with an optional path', () => {
  assert.equal(hostPath('https://www.docs.python.org/3/'), 'docs.python.org/3')
  assert.ok(onSites('https://docs.python.org/3/library', ['python.org']))
  assert.ok(onSites('https://docs.python.org/3/library', ['docs.python.org/3']))
  assert.ok(!onSites('https://docs.python.org/2/library', ['docs.python.org/3']))
  assert.ok(!onSites('https://notpython.org/', ['python.org']))
})

test('the terminal app and the desktop app share one address check', async () => {
  const { privateHost: shared } = await import('../webcore.mjs')
  assert.equal(privateHost, shared)
  const terminal = readFileSync(new URL('../tui/web.mjs', import.meta.url), 'utf8')
  assert.match(terminal, /import \{[^}]*\bprivateHost\b[^}]*\} from '\.\.\/webcore\.mjs'/)
  assert.doesNotMatch(terminal, /function privateHost\b/)
})

test('fetchPublic never contacts a private address, whether by redirect or by DNS', async t => {
  const { fetchPublic } = await import('../webcore.mjs')
  const { default: dns } = await import('node:dns/promises')
  const asked = []
  const pages = { 'http://a.test/': 'http://127.0.0.1:11434/api/tags', 'http://b.test/': '/next', 'http://loop.test/': '/' }
  t.mock.method(dns, 'lookup', async h => [{ address: h === 'sneaky.test' ? '192.168.1.1' : '93.184.216.34' }])
  t.mock.method(globalThis, 'fetch', async url => {
    asked.push(url)
    return pages[url] ? new Response(null, { status: 302, headers: { location: pages[url] } }) : new Response('ok')
  })
  await assert.rejects(fetchPublic('http://a.test/'), /private/)
  await assert.rejects(fetchPublic('http://sneaky.test/'), /private/)
  assert.deepEqual(asked, ['http://a.test/'])
  assert.equal(await (await fetchPublic('http://b.test/')).text(), 'ok')
  await assert.rejects(fetchPublic('http://loop.test/'), /too many redirects/)
})

test('privateHost covers Tailscale, link-local and the whole loopback and zero ranges', () => {
  for (const h of ['100.64.0.1', '100.127.255.254', '[fe80::1]', '[::]', '[fd00::1]', '0.1.2.3', '127.9.9.9', '172.31.0.1', '[64:ff9b::7f00:1]', 'localhost.']) assert.ok(privateHost(h), h)
  for (const h of ['100.63.0.1', '100.128.0.1', '172.32.0.1', '8.8.8.8', '[2606:4700::1111]', 'fc.example.com', 'example.com']) assert.ok(!privateHost(h), h)
})
