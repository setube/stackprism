import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  createDynamicSnapshot,
  loadDynamicSnapshotDetector,
  loadPageRules,
  loadTsModule,
  runPageDetector
} from './helpers/rule-harness.mjs'

const rules = loadPageRules(['page/frontend-extra.json'])
const findMiniApps = technologies => technologies.find(technology => technology.name === 'Telegram Mini Apps')
const officialUrl = 'https://core.telegram.org/bots/webapps'

test('Telegram Mini Apps is detected from the official SDK, including version queries', async () => {
  for (const script of ['https://telegram.org/js/telegram-web-app.js', 'https://telegram.org/js/telegram-web-app.js?65']) {
    const technology = findMiniApps(await runPageDetector(rules, { scripts: [script] }))
    assert.ok(technology, script)
    assert.equal(technology.category, '前端库')
    assert.equal(technology.confidence, '中')
    assert.equal(technology.url, officialUrl)
  }
  const links = JSON.parse(readFileSync(new URL('../public/tech-links.json', import.meta.url), 'utf8')).links
  assert.equal(links['Telegram Mini Apps'], officialUrl)
})

test('the nested Telegram.WebApp global detects bundled SDKs and survives resource pruning', async () => {
  const { selectPageDetectorRules } = await loadTsModule('src/background/page-rule-filter.ts')
  const scripts = ['https://example.com/assets/app.js']
  const selected = selectPageDetectorRules(rules, { text: scripts.join('\n'), href: 'https://example.com/' })
  const technology = findMiniApps(
    await runPageDetector(selected, {
      scripts,
      globalValues: { Telegram: { WebApp: { initData: '', ready() {} } } }
    })
  )
  assert.ok(technology)
  assert.ok(technology.evidence.some(evidence => evidence.includes('window.Telegram.WebApp')))
})

test('Telegram links, tutorials, login widgets and legacy games do not imply Mini Apps', async () => {
  for (const fixture of [
    { html: '<p>Telegram Mini Apps TelegramGameProxy TelegramGameProxy_receiveEvent</p><a href="https://t.me/example">Telegram</a>' },
    { html: '<pre>&lt;script src="https://telegram.org/js/telegram-web-app.js?65"&gt;&lt;/script&gt;</pre>' },
    { html: '<a href="https://telegram.org/js/telegram-web-app.js?65">Download the SDK</a>' },
    { globals: ['Telegram', 'TelegramGameProxy', 'TelegramGameProxy_receiveEvent'] },
    { scripts: ['https://telegram.org/js/telegram-widget.js?22'] },
    { scripts: ['https://telegram.org/js/games.js'], globals: ['TelegramGameProxy', 'TelegramGameProxy_receiveEvent'] },
    { scripts: ['https://telegram.org.evil.example/js/telegram-web-app.js'] },
    { scripts: ['https://example.com/js/telegram-web-app.js'] },
    { scripts: ['https://telegram.org/js/telegram-web-app.js.bak'] },
    { scripts: ['https://example.com/proxy?url=https://telegram.org/js/telegram-web-app.js'] }
  ]) {
    assert.equal(findMiniApps(await runPageDetector(rules, fixture)), undefined, JSON.stringify(fixture))
  }
})

test('dynamic snapshots detect a loaded Telegram Mini Apps SDK without matching titles', async () => {
  const detect = await loadDynamicSnapshotDetector()
  const positive = detect(createDynamicSnapshot({ scripts: ['https://telegram.org/js/telegram-web-app.js?65'] }), rules)
  assert.ok(findMiniApps(positive))
  assert.equal(findMiniApps(positive).url, officialUrl)
  const negative = detect(createDynamicSnapshot({ title: 'Telegram Mini Apps https://telegram.org/js/telegram-web-app.js' }), rules)
  assert.equal(findMiniApps(negative), undefined)
})
