import assert from 'node:assert/strict'
import { after, before, test, mock } from 'node:test'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { detectPage, observePage, scanUrl, StackPrismError } from '../../packages/stackprism/dist/index.js'

const exec = promisify(execFile)
const executablePath = process.env.STACKPRISM_TEST_BROWSER
const launchOptions = executablePath ? { executablePath } : { channel: 'chrome' }
const cli = fileURLToPath(new URL('../../packages/stackprism/dist/cli.js', import.meta.url))
let origin
let server
let peerServer
let peerOrigin
let browser
let requests = 0
let reloadResponses = 0
const ownedBrowsers = []

before(
  async () => {
    peerServer = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/javascript', server: 'nginx/1.26.2' })
      response.end('// A CDN dependency, not the main document server')
    })
    await new Promise(resolve => peerServer.listen(0, '127.0.0.1', resolve))
    peerOrigin = `http://127.0.0.1:${peerServer.address().port}`
    server = createServer((request, response) => {
      requests++
      const route = new URL(request.url, 'http://localhost').pathname
      if (route === '/reload-header') {
        response.writeHead(200, { 'content-type': 'text/html', server: reloadResponses++ === 0 ? 'nginx/1.26.2' : 'Apache/2.4.0' })
        response.end('<title>Reload headers</title>')
        return
      }
      if (route === '/network') {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end(
          `<script src="${peerOrigin}/third.js?token=network-secret"></script><iframe src="/frame"></iframe><script>addEventListener('load', () => setTimeout(() => fetch('/api?token=network-secret'), 40))</script>`
        )
        return
      }
      if (route === '/frame') {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end('<script src="/iframe-only.js"></script>')
        return
      }
      if (route === '/iframe-only.js') {
        response.writeHead(200, { 'content-type': 'text/javascript', server: 'Apache/2.4.0' })
        response.end('// Frame-local response')
        return
      }
      if (route === '/api') {
        response.writeHead(200, { 'content-type': 'application/json', 'x-powered-by': 'PHP/8.3.4' })
        response.end('{}')
        return
      }
      if (route === '/burst') {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end(Array.from({ length: 70 }, (_, index) => `<script src="/empty.js?asset=${index}"></script>`).join(''))
        return
      }
      if (route === '/empty.js') {
        response.writeHead(200, { 'content-type': 'text/javascript' })
        response.end('// empty resource')
        return
      }
      if (route === '/slow') return
      if (route === '/disconnect') {
        request.socket.destroy()
        return
      }
      if (route === '/redirect') {
        response.writeHead(302, { location: '/positive' })
        response.end()
        return
      }
      if (route === '/asset.js') {
        response.writeHead(200, { 'content-type': 'text/javascript' })
        response.end('window.jQuery = { fn: { jquery: "3.7.1" } };')
        return
      }
      if (route === '/jquery-3.7.1.min.js') {
        response.writeHead(200, { 'content-type': 'text/javascript' })
        response.end('// Resource signature without a runtime global')
        return
      }
      if (route === '/resource') {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end('<script src="/jquery-3.7.1.min.js"></script>')
        return
      }
      if (route === '/cdn-catalog') {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end(
          '<!doctype html><title>CDN catalog fixture</title>' +
            '<script src="https://cdn.bootcdn.net/ajax/libs/tgs-viewer/1.0.0/library.js"></script>' +
            '<script src="https://cdnjs.cloudflare.com/ajax/libs/floating-ui-dom/1.0.0/library.js"></script>' +
            '<script src="https://cdn.bootcdn.net/ajax/libs/twitter-bootstrap/5.3.3/js/bootstrap.min.js"></script>' +
            '<script src="https://cdn.bootcdn.net/ajax/libs/Sortable/1.0.0/library.js"></script>' +
            '<script src="https://cdn.bootcdn.net/ajax/libs/sortable/1.0.0/library.js"></script>' +
            '<script src="https://not-cdnjs.cloudflare.com/ajax/libs/nile-elements/1.0.0/library.js"></script>' +
            '<a href="https://cdnjs.cloudflare.com/ajax/libs/react-date-picker/1.0.0/library.js">Download example</a>'
        )
        return
      }
      if (route === '/selfhost-catalog') {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end(
          '<!doctype html><title>Selfhosted catalog fixture</title>' +
            '<script src="/assets/element-ui/dist/index.js"></script>' +
            '<script src="/assets/nile-elements/index.js"></script>' +
            '<script src="' +
            peerOrigin +
            '/vendor/floating-ui.dom.umd.min.js"></script>' +
            '<link rel="stylesheet" href="/assets/docsearch-css/style.css">' +
            '<script src="/assets/index.js"></script>' +
            '<script src="/assets/element-ui-extra/index.js"></script>' +
            '<a href="/assets/aframe-v1.8.0.min.js">Download example</a>'
        )
        return
      }
      response.writeHead(route === '/missing' ? 404 : 200, {
        'content-type': 'text/html',
        ...(route === '/positive'
          ? { server: 'nginx/1.26.2', 'x-powered-by': 'PHP/8.3.4', 'set-cookie': 'PHPSESSID=do-not-leak-this-secret; HttpOnly' }
          : {})
      })
      response.end(
        route === '/positive'
          ? '<!doctype html><title>Fixture</title><meta name="generator" content="WordPress 6.8"><script>window.React = {version:"19.1.0"}</script><script src="/asset.js"></script><body>Hello</body>'
          : '<!doctype html><title>Plain fixture</title><body>A tutorial mentioning React, Vue and WordPress. Not an application built with them.</body>'
      )
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${server.address().port}`
    browser = await chromium.launch({ headless: true, ...launchOptions })
    const launch = chromium.launch.bind(chromium)
    mock.method(chromium, 'launch', async options => {
      const instance = await launch(options)
      ownedBrowsers.push(instance)
      return instance
    })
  },
  { timeout: 30_000 }
)

after(async () => {
  mock.restoreAll()
  await Promise.all([browser, ...ownedBrowsers].filter(Boolean).map(instance => instance.close()))
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  peerServer.closeAllConnections()
  await new Promise(resolve => peerServer.close(resolve))
})

const names = report => report.technologies.map(technology => technology.name)
const scan = (path, options = {}) => scanUrl(`${origin}${path}`, { executablePath, ...options })

test('scanUrl uses the actual page and header matchers, versions and bundled rules', async () => {
  const report = await scan('/positive')
  for (const name of ['React', 'jQuery', 'WordPress', 'Nginx', 'PHP'])
    assert.ok(names(report).includes(name), `${name}: ${JSON.stringify(report)}`)
  assert.equal(report.technologies.find(technology => technology.name === 'jQuery').version, '3.7.1')
  assert.equal(report.coverage.responseHeaders, 'main_document')
  assert.equal(report.coverage.httpStatus, 200)
  assert.match(report.rules.sha256, /^[a-f0-9]{64}$/)
  assert.equal(report.schemaVersion, 1)
  assert.ok(report.technologies.every(technology => ['high', 'medium', 'low'].includes(technology.confidence)))
  assert.ok(!JSON.stringify(report).includes('do-not-leak-this-secret'))
  assert.equal(ownedBrowsers.at(-1).isConnected(), false)
})

test('detectPage preserves caller ownership, concurrent page isolation and performs no fetch', async () => {
  const positive = await browser.newPage()
  const negative = await browser.newPage()
  try {
    await Promise.all([positive.goto(`${origin}/positive`), negative.goto(`${origin}/plain`)])
    // Drain the browser's independent favicon request before measuring detector traffic.
    await Promise.all([positive.waitForLoadState('networkidle'), negative.waitForLoadState('networkidle')])
    const beforeRequests = requests
    const [report, plain] = await Promise.all([detectPage(positive), detectPage(negative)])
    assert.equal(requests, beforeRequests)
    assert.ok(names(report).includes('React'))
    assert.ok(!names(report).includes('Nginx'))
    for (const name of ['React', 'Vue', 'WordPress', 'jQuery']) assert.ok(!names(plain).includes(name), `${name} false positive`)
    assert.equal(report.coverage.responseHeaders, 'not_observed')
    assert.equal(report.coverage.subresourceHeaders, 'not_observed')
    assert.deepEqual(report.network.responses, [])
    assert.equal(report.coverage.httpStatus, null)
    assert.equal(positive.isClosed(), false)
    assert.equal(browser.isConnected(), true)
    assert.equal(await positive.title(), 'Fixture')
  } finally {
    await Promise.all([positive.close(), negative.close()])
  }
})

test('redirects retain the final document URL and HTTP errors remain observable', async () => {
  const redirected = await scan('/redirect')
  assert.equal(redirected.url, `${origin}/positive`)
  assert.ok(names(redirected).includes('Nginx'))
  const missing = await scan('/missing')
  assert.equal(missing.coverage.httpStatus, 404)
  assert.ok(ownedBrowsers.every(instance => !instance.isConnected()))
})

test('navigation failure and timeout close owned browsers', async () => {
  await assert.rejects(scan('/disconnect'), { code: 'NAVIGATION_FAILED' })
  const started = performance.now()
  await assert.rejects(scan('/slow', { timeoutMs: 1_500 }), { code: 'TIMEOUT' })
  assert.ok(performance.now() - started < 10_000)
  assert.ok(ownedBrowsers.every(instance => !instance.isConnected()))
})

test('subresource headers retain endpoint attribution, capture delayed fetch and exclude iframe internals', async () => {
  const report = await scan('/network', { observationMs: 200 })
  assert.equal(report.coverage.subresourceHeaders, 'sampled')
  assert.equal(report.network.observationMs, 200)
  const dependency = report.network.responses.find(response => response.technologies.some(technology => technology.name === 'Nginx'))
  assert.equal(dependency.relation, 'cross_origin')
  assert.equal(dependency.resourceType, 'script')
  assert.equal(dependency.url, `${peerOrigin}/third.js`)
  const api = report.network.responses.find(response => response.technologies.some(technology => technology.name === 'PHP'))
  assert.equal(api.relation, 'same_origin')
  assert.equal(api.resourceType, 'fetch')
  assert.equal(api.url, `${origin}/api`)
  assert.ok(!report.network.responses.some(response => response.url.includes('iframe-only')))
  assert.ok(!names(report).some(name => ['PHP', 'Nginx', 'Apache HTTP Server'].includes(name)))
  assert.ok(!JSON.stringify(report.network).includes('network-secret'))
  assert.equal(report.network.observedResponses, report.network.responses.length)
  assert.equal(report.network.failedResponses, 0)
})

test('subresource collection is bounded and reports dropped responses instead of silently claiming completeness', async () => {
  const report = await scan('/burst', { observationMs: 0 })
  assert.equal(report.network.responseLimit, 64)
  assert.equal(report.network.responses.length, 64)
  assert.ok(report.network.skippedResponses >= 6)
  assert.equal(
    report.network.observedResponses,
    report.network.responses.length + report.network.skippedResponses + report.network.failedResponses
  )
})

test('observation window participates in cancellation and the total deadline', async () => {
  await assert.rejects(scan('/plain', { observationMs: 5000, timeoutMs: 2500 }), { code: 'TIMEOUT' })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1800)
  try {
    await assert.rejects(scan('/plain', { observationMs: 5000, signal: controller.signal }), { code: 'ABORTED' })
  } finally {
    clearTimeout(timer)
  }
  // Browser cleanup is awaited but is outside the detection deadline; assert ownership, not OS scheduling.
  assert.ok(ownedBrowsers.every(instance => !instance.isConnected()))
})

test('resource signatures retain versions without runtime globals', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}/resource`)
    assert.equal(await page.evaluate(() => typeof window.jQuery), 'undefined')
    const technology = (await detectPage(page)).technologies.find(technology => technology.name === 'jQuery')
    assert.equal(technology.version, '3.7.1')
    assert.ok(technology.evidence.some(evidence => evidence.includes('jquery-3.7.1.min.js')))
  } finally {
    await page.close()
  }
})

test('bundled BootCDN and cdnjs catalogs detect loaded packages without conflating names or prose links', async () => {
  const page = await browser.newPage()
  try {
    await page.route(/^https:\/\/(?:cdn\.bootcdn\.net|(?:not-)?cdnjs\.cloudflare\.com)\//, route =>
      route.fulfill({ contentType: 'text/javascript', body: '// fixture dependency' })
    )
    await page.goto(origin + '/cdn-catalog')
    const report = await detectPage(page)
    for (const name of ['tgs-viewer', 'floating-ui-dom', 'Bootstrap', 'SortableJS', 'HubSpot Sortable']) {
      assert.ok(names(report).includes(name), name + ': ' + JSON.stringify(report.technologies))
    }
    assert.equal(report.technologies.filter(technology => technology.name === 'Bootstrap').length, 1)
    for (const name of ['nile-elements', 'react-date-picker']) assert.ok(!names(report).includes(name), name + ' false positive')
  } finally {
    await page.close()
  }
})

test('bundled selfhosted catalog detects local and separate asset hosts with directory-qualified generic entries', async () => {
  const page = await browser.newPage()
  try {
    await page.route('**/assets/**', route =>
      route.fulfill({
        contentType: new URL(route.request().url()).pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
        body: '/* fixture dependency */'
      })
    )
    await page.goto(origin + '/selfhost-catalog')
    const report = await detectPage(page)
    for (const name of ['element-ui', 'nile-elements', 'floating-ui-dom', 'docsearch-css']) {
      assert.ok(names(report).includes(name), name + ': ' + JSON.stringify(report.technologies))
    }
    for (const name of ['aframe', 'react-router', 'material-ui', 'cheerio', 'ky']) {
      assert.ok(!names(report).includes(name), name + ' false positive')
    }
  } finally {
    await page.close()
  }
})

test('cancellation during navigation reaps the owned browser', async () => {
  const controller = new AbortController()
  const pending = scan('/slow', { signal: controller.signal })
  const timer = setTimeout(() => controller.abort(), 1_000)
  try {
    await assert.rejects(pending, { code: 'ABORTED' })
  } finally {
    clearTimeout(timer)
  }
  assert.ok(ownedBrowsers.every(instance => !instance.isConnected()))
})

test('rejects invalid inputs before launch and exposes structured launch failures', async () => {
  const count = ownedBrowsers.length
  for (const url of ['file:///tmp/a', 'ftp://example.com', 'http://user:secret@example.com', 'not-a-url']) {
    await assert.rejects(scanUrl(url), error => error instanceof StackPrismError && error.code === 'INVALID_ARGUMENT')
  }
  for (const timeoutMs of [0, -1, NaN, 1.5, 120001]) await assert.rejects(scan('/plain', { timeoutMs }), { code: 'INVALID_ARGUMENT' })
  for (const observationMs of [-1, NaN, 1.5, 5001]) await assert.rejects(scan('/plain', { observationMs }), { code: 'INVALID_ARGUMENT' })
  await assert.rejects(scan('/plain', { signal: AbortSignal.abort() }), { code: 'ABORTED' })
  assert.equal(ownedBrowsers.length, count)
  await assert.rejects(scan('/plain', { executablePath: '/nonexistent/stackprism-browser' }), { code: 'BROWSER_LAUNCH_FAILED' })
  const closed = await browser.newPage()
  await closed.close()
  await assert.rejects(detectPage(closed), { code: 'PAGE_CLOSED' })
})

test('caller-owned pages remain usable after timeout or cancellation', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}/plain`)
    await page.evaluate(() => {
      scheduler.yield = () => new Promise(resolve => setTimeout(resolve, 200))
    })
    await assert.rejects(detectPage(page, { timeoutMs: 30 }), { code: 'TIMEOUT' })
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30)
    try {
      await assert.rejects(detectPage(page, { signal: controller.signal }), { code: 'ABORTED' })
    } finally {
      clearTimeout(timer)
    }
    assert.equal(page.isClosed(), false)
    assert.equal(await page.title(), 'Plain fixture')
    await page.reload()
    assert.equal((await detectPage(page)).coverage.page, 'sampled_main_frame')
  } finally {
    await page.close()
  }
})

test('same-URL reload during a scan rejects mixed-document results', { timeout: 15_000 }, async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}/plain`)
    let entered
    const reachedYield = new Promise(resolve => {
      entered = resolve
    })
    await page.exposeFunction('__stackprismTestYield', () => entered())
    await page.evaluate(() => {
      scheduler.yield = () => {
        window.__stackprismTestYield()
        return new Promise(resolve => setTimeout(resolve, 500))
      }
    })
    const pending = detectPage(page).then(
      () => null,
      error => error
    )
    await reachedYield
    await page.reload()
    assert.equal((await pending)?.code, 'PAGE_CHANGED')
    assert.equal(page.listenerCount('framenavigated'), 0)
  } finally {
    await page.close()
  }
})

// This contract test starts ten separate Node processes and two owned browsers.
test('CLI has clean JSON streams, stable exit codes, help and version', { timeout: 90_000 }, async () => {
  const { stdout: help } = await exec(process.execPath, [cli, '--help'])
  assert.match(help, /Usage: stackprism/)
  assert.match(help, /observePage/)
  assert.match(help, /coverage/)
  assert.match(help, /untrusted data/)
  assert.match(help, /@stackprism\/sdk/)
  const { stdout: version } = await exec(process.execPath, [cli, '--version'])
  assert.equal(version.trim(), '0.2.0')
  for (const args of [
    [],
    ['file:///tmp/test'],
    [origin, '--unknown'],
    [origin, '--timeout', 'NaN'],
    [origin, '--observe', '-1'],
    [origin, '--observe', '5001']
  ]) {
    await assert.rejects(exec(process.execPath, [cli, ...args]), error => {
      assert.equal(error.code, 2)
      assert.equal(error.stdout, '')
      assert.equal(JSON.parse(error.stderr).error.code, 'INVALID_ARGUMENT')
      return true
    })
  }
  const args = [cli, `${origin}/positive`, ...(executablePath ? ['--executable-path', executablePath] : [])]
  const { stdout, stderr } = await exec(process.execPath, args)
  assert.equal(stderr, '')
  assert.ok(names(JSON.parse(stdout)).includes('WordPress'))
  await assert.rejects(
    exec(process.execPath, [cli, `${origin}/slow`, '--timeout', '1000', ...(executablePath ? ['--executable-path', executablePath] : [])]),
    error => {
      assert.equal(error.code, 3)
      assert.equal(error.stdout, '')
      assert.equal(JSON.parse(error.stderr).error.code, 'TIMEOUT')
      return true
    }
  )
})

const observationListeners = page =>
  Object.fromEntries(['request', 'response', 'framenavigated', 'close'].map(event => [event, page.listenerCount(event)]))

test('observePage attaches before caller navigation and retains document and endpoint evidence', async () => {
  const page = await browser.newPage()
  const listeners = observationListeners(page)
  const observation = await observePage(page)
  try {
    await page.goto(`${origin}/redirect`)
    const report = await observation.detect()
    assert.equal(report.url, `${origin}/positive`)
    assert.equal(report.coverage.responseHeaders, 'main_document')
    assert.equal(report.coverage.httpStatus, 200)
    assert.ok(names(report).includes('Nginx'))
    assert.ok(names(report).includes('React'))
    assert.ok(!JSON.stringify(report).includes('do-not-leak-this-secret'))
    assert.deepEqual(observationListeners(page), listeners)
    assert.equal(page.isClosed(), false)
    assert.equal(await page.title(), 'Fixture')
    await assert.rejects(observation.detect(), { code: 'OBSERVATION_CLOSED' })
  } finally {
    observation.dispose()
    await page.close()
  }
})

test('observed caller readiness captures delayed headers without refetching or promoting endpoints', async () => {
  const page = await browser.newPage()
  const observation = await observePage(page)
  try {
    const api = page.waitForResponse(response => response.url().includes('/api?'))
    await page.goto(`${origin}/network`)
    await api
    await page.waitForLoadState('networkidle')
    const beforeRequests = requests
    const report = await observation.detect()
    assert.equal(requests, beforeRequests)
    assert.equal(report.coverage.responseHeaders, 'main_document')
    assert.equal(report.coverage.subresourceHeaders, 'sampled')
    assert.ok(report.network.responses.some(response => response.technologies.some(technology => technology.name === 'PHP')))
    assert.ok(report.network.responses.some(response => response.relation === 'cross_origin'))
    assert.ok(!report.network.responses.some(response => response.url.includes('iframe-only')))
    assert.ok(!names(report).some(name => ['PHP', 'Nginx', 'Apache HTTP Server'].includes(name)))
    assert.ok(!JSON.stringify(report.network).includes('network-secret'))
    assert.equal(
      report.network.observedResponses,
      report.network.responses.length + report.network.skippedResponses + report.network.failedResponses
    )
  } finally {
    observation.dispose()
    await page.close()
  }
})

test('observation never recovers missed main headers and isolates later documents including reloads', async () => {
  const page = await browser.newPage()
  try {
    await page.goto(`${origin}/positive`)
    const late = await observePage(page)
    const snapshot = await late.detect()
    assert.equal(snapshot.coverage.responseHeaders, 'not_observed')
    assert.ok(!names(snapshot).includes('Nginx'))
    const observation = await observePage(page)
    try {
      await page.reload()
      await page.goto(`${origin}/plain`)
      const report = await observation.detect()
      assert.equal(report.url, `${origin}/plain`)
      assert.equal(report.coverage.responseHeaders, 'main_document')
      assert.ok(!names(report).some(name => ['PHP', 'Nginx', 'React', 'jQuery'].includes(name)))
      assert.ok(!report.network.responses.some(response => response.url.includes('asset.js')))
    } finally {
      observation.dispose()
    }
  } finally {
    await page.close()
  }
})

test('observation expiration and abort release idle listeners without closing caller pages', async () => {
  const page = await browser.newPage()
  const listeners = observationListeners(page)
  try {
    const expired = await observePage(page, { timeoutMs: 50 })
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.deepEqual(observationListeners(page), listeners)
    await assert.rejects(expired.detect(), { code: 'TIMEOUT' })
    const controller = new AbortController()
    const aborted = await observePage(page, { signal: controller.signal })
    controller.abort()
    assert.deepEqual(observationListeners(page), listeners)
    await assert.rejects(aborted.detect(), { code: 'ABORTED' })
    const disposed = await observePage(page)
    disposed.dispose()
    disposed.dispose()
    assert.deepEqual(observationListeners(page), listeners)
    await assert.rejects(disposed.detect(), { code: 'OBSERVATION_CLOSED' })
    assert.equal(page.isClosed(), false)
    await page.goto(`${origin}/plain`)
  } finally {
    await page.close()
  }
})

test('observation close, cancellation and concurrent consumption terminate active detection', async () => {
  for (const action of ['close', 'abort', 'dispose']) {
    const page = await browser.newPage()
    const controller = new AbortController()
    const observation = await observePage(page, { signal: controller.signal })
    try {
      await page.goto(`${origin}/plain`)
      let entered
      const reachedYield = new Promise(resolve => {
        entered = resolve
      })
      await page.exposeFunction('__stackprismTestYield', () => entered())
      await page.evaluate(() => {
        scheduler.yield = () => {
          window.__stackprismTestYield()
          return new Promise(resolve => setTimeout(resolve, 500))
        }
      })
      const pending = observation.detect().then(
        () => null,
        error => error
      )
      await reachedYield
      await assert.rejects(observation.detect(), { code: 'OBSERVATION_CLOSED' })
      if (action === 'close') await page.close()
      else if (action === 'abort') controller.abort()
      else observation.dispose()
      assert.equal((await pending)?.code, { close: 'PAGE_CLOSED', abort: 'ABORTED', dispose: 'OBSERVATION_CLOSED' }[action])
      assert.equal(page.listenerCount('response'), 0)
      if (action !== 'close') assert.equal(page.isClosed(), false)
    } finally {
      observation.dispose()
      await page.close()
    }
  }
})

test('observed detection rejects same-URL navigation rather than mixing document headers', async () => {
  const page = await browser.newPage()
  const observation = await observePage(page)
  try {
    await page.goto(`${origin}/plain`)
    let entered
    const reachedYield = new Promise(resolve => {
      entered = resolve
    })
    await page.exposeFunction('__stackprismTestYield', () => entered())
    await page.evaluate(() => {
      scheduler.yield = () => {
        window.__stackprismTestYield()
        return new Promise(resolve => setTimeout(resolve, 500))
      }
    })
    const pending = observation.detect().then(
      () => null,
      error => error
    )
    await reachedYield
    await page.reload()
    assert.equal((await pending)?.code, 'PAGE_CHANGED')
    assert.equal(page.listenerCount('response'), 0)
    assert.equal(page.listenerCount('framenavigated'), 0)
  } finally {
    observation.dispose()
    await page.close()
  }
})

test('a completed same-URL reload replaces observed main-document headers', async () => {
  const page = await browser.newPage()
  const observation = await observePage(page)
  try {
    await page.goto(origin + '/reload-header')
    await page.reload()
    const report = await observation.detect()
    assert.ok(names(report).includes('Apache HTTP Server'))
    assert.ok(!names(report).includes('Nginx'))
    assert.equal(report.coverage.responseHeaders, 'main_document')
  } finally {
    observation.dispose()
    await page.close()
  }
})

test('completed SPA history navigation retains document headers and observes subsequent requests', async () => {
  const page = await browser.newPage()
  const observation = await observePage(page)
  try {
    await page.goto(origin + '/positive')
    await page.evaluate(async () => {
      history.pushState({}, '', '/client-route')
      await fetch('/api')
    })
    const report = await observation.detect()
    assert.equal(report.url, origin + '/client-route')
    assert.equal(report.coverage.responseHeaders, 'main_document')
    assert.ok(names(report).includes('Nginx'))
    assert.ok(report.network.responses.some(response => response.url === origin + '/api'))
  } finally {
    observation.dispose()
    await page.close()
  }
})

test('invalid and pre-aborted observation boundaries leave no listeners or owned browser', async () => {
  const page = await browser.newPage()
  const listeners = observationListeners(page)
  const count = ownedBrowsers.length
  try {
    await assert.rejects(observePage(page, { signal: AbortSignal.abort() }), { code: 'ABORTED' })
    await assert.rejects(observePage(page, null), { code: 'INVALID_ARGUMENT' })
    await assert.rejects(observePage(page, { timeoutMs: 0 }), { code: 'INVALID_ARGUMENT' })
    const observation = await observePage(page)
    await assert.rejects(observation.detect(), { code: 'INVALID_ARGUMENT' })
    assert.deepEqual(observationListeners(page), listeners)
    assert.equal(ownedBrowsers.length, count)
    assert.equal(page.isClosed(), false)
  } finally {
    await page.close()
  }
})
