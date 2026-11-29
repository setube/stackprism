import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  createDynamicSnapshot,
  loadDynamicSnapshotDetector,
  loadPageRules,
  loadTsModule,
  pageRuleMatches,
  readRuleFile,
  runPageDetector
} from './helpers/rule-harness.mjs'

const catalog = JSON.parse(readFileSync(new URL('./fixtures/selfhost-catalog.json', import.meta.url), 'utf8'))
const cdnCatalog = JSON.parse(readFileSync(new URL('./fixtures/cdn-catalog.json', import.meta.url), 'utf8'))
const pageRules = loadPageRules(['page/frontend-selfhosted-catalog.json'])
const rules = pageRules.frontendExtra
const bySlug = new Map(catalog.entries.map((entry, index) => [entry.slug, { ...entry, rule: rules[index] }]))
const basename = entry => new URL(entry.asset).pathname.split('/').at(-1)
const localUrl = (entry, origin = 'https://example.com') =>
  origin + '/assets/' + (entry.mode === 'package-path' ? entry.slug + '/dist/' : '') + basename(entry)
const identities = technologies =>
  [...new Set(technologies.filter(tech => tech.name !== 'HTTPS').map(tech => tech.category + '::' + tech.name))].sort()

test('自托管目录使用官方已发布入口，保留来源、名称分类与23项缺少有效入口的项目', () => {
  assert.equal(catalog.counts.catalog, 4684)
  assert.equal(catalog.counts.selfhosted, 4661)
  assert.equal(catalog.counts.filename, 3126)
  assert.equal(catalog.counts.packagePath, 1535)
  assert.equal(catalog.counts.skipped, 23)
  assert.equal(rules.length, catalog.entries.length)
  assert.equal(rules.length, catalog.counts.selfhosted)
  assert.deepEqual(
    [...catalog.entries.map(entry => entry.slug), ...catalog.skipped.map(entry => entry.slug)].sort(),
    [...cdnCatalog.cdnjs].sort()
  )
  const cdn = loadPageRules(['page/frontend-cdn-libraries.json']).frontendExtra
  const cdnBySlug = new Map()
  for (const rule of cdn) {
    const slug = rule.patterns[0].split('/ajax/libs/')[1].split('(?:')[0].replace(/\\(.)/g, '$1')
    cdnBySlug.set(slug, rule)
  }
  for (const entry of bySlug.values()) {
    const { rule } = entry
    assert.equal(rule.name, cdnBySlug.get(entry.slug).name, entry.slug)
    assert.equal(rule.category, cdnBySlug.get(entry.slug).category, entry.slug)
    assert.equal(rule.caseSensitive, true, entry.slug)
    assert.equal(rule.resourceOnly, true, entry.slug)
    assert.equal(rule.excludePackageCdn, true, entry.slug)
    assert.equal(new URL(entry.asset).hostname, 'cdnjs.cloudflare.com', entry.slug)
    assert.match(new URL(entry.asset).pathname, /\.(?:m?js|cjs|css)$/, entry.slug)
    assert.ok(new URL(entry.asset).pathname.startsWith('/ajax/libs/' + entry.slug + '/'), entry.slug)
  }
  const index = readRuleFile('index.json').files
  assert.ok(index.includes('page/frontend-selfhosted-catalog.json'))
})

test('每个自托管入口在本站、独立静态域名及带查询片段的原始URL都通过实际构建预筛', () => {
  for (const entry of bySlug.values()) {
    for (const origin of ['https://example.com', 'http://assets.example.net:8080']) {
      for (const suffix of ['', '?v=123#module']) {
        assert.equal(pageRuleMatches(entry.rule, localUrl(entry, origin) + suffix), true, entry.slug + suffix)
      }
    }
    // 同名文件出现在查询/片段、源码注释、相似文件名或source map中不能算已加载该库。
    const url = localUrl(entry)
    for (const fake of [
      url + '.map',
      url + '.backup',
      url + '/other.js',
      url.replace(/\/([^/]+)$/, '/prefix-$1'),
      'https://example.com/loader.js?source=' + url,
      'https://example.com/loader.js#source=' + url
    ]) {
      assert.equal(pageRuleMatches(entry.rule, fake), false, entry.slug + ': ' + fake)
    }
  }
})

test('通用文件、相撞文件及难以归属的入口必须包含完整项目目录', () => {
  for (const entry of bySlug.values()) {
    if (entry.mode !== 'package-path') continue
    assert.equal(pageRuleMatches(entry.rule, 'https://example.com/assets/' + basename(entry)), false, entry.slug)
    assert.equal(
      pageRuleMatches(entry.rule, 'https://example.com/assets/' + entry.slug + '-extra/dist/' + basename(entry)),
      false,
      entry.slug
    )
    assert.equal(
      pageRuleMatches(entry.rule, localUrl(entry).replace('/' + entry.slug + '/', '/' + entry.slug + '@1.2.3/')),
      true,
      entry.slug
    )
  }
  for (const slug of ['element-ui', 'react-router', 'docsearch-css', 'Sortable', 'sortable', 'jquery-scrollTo', 'jquery-scrollto']) {
    assert.equal(bySlug.get(slug).mode, 'package-path', slug)
  }
  for (const generic of ['index.js', 'index.min.js', 'main.js', 'bundle.js', 'style.css', 'custom.min.js', 'layout.js', 'parser.js']) {
    assert.equal(
      rules.some(rule => pageRuleMatches(rule, 'https://example.com/assets/' + generic)),
      false,
      generic
    )
  }
  const uppercase = bySlug.get('Sortable')
  assert.equal(pageRuleMatches(uppercase.rule, localUrl(uppercase).replace('/Sortable/', '/sortable/')), false)
})

test('自托管目录静态、动态及裁剪结果一致，包含脚本、模块、样式和异常入口', async () => {
  const slugs = [
    'axios',
    'floating-ui-dom',
    'element-ui',
    'docsearch-css',
    'Sortable',
    'sortable',
    'jquery-scrollTo',
    'jquery-scrollto',
    'aframe',
    'preact',
    'primevue',
    'view-ui-plus',
    'bootstrap-icons',
    'nile-elements',
    'twitter-bootstrap'
  ]
  const entries = slugs.map(slug => bySlug.get(slug))
  const scripts = entries.filter(entry => !basename(entry).endsWith('.css')).map(entry => localUrl(entry) + '?cache=1')
  const stylesheets = entries.filter(entry => basename(entry).endsWith('.css')).map(entry => localUrl(entry))
  const expected = identities(entries.map(entry => entry.rule))
  const { selectPageDetectorRules } = await loadTsModule('src/background/page-rule-filter.ts')
  const selected = selectPageDetectorRules(pageRules, {
    text: [...scripts, ...stylesheets].join('\n').toLowerCase(),
    href: 'https://example.com/'
  })
  assert.ok(selected.frontendExtra.length < 70, '自托管目录同样只注入可能命中的少量规则')
  assert.deepEqual(identities(await runPageDetector(pageRules, { scripts, stylesheets })), expected)
  assert.deepEqual(identities(await runPageDetector(selected, { scripts, stylesheets })), expected)
  const detectDynamic = await loadDynamicSnapshotDetector()
  assert.deepEqual(identities(detectDynamic(createDynamicSnapshot({ scripts, stylesheets }), pageRules)), expected)
  assert.deepEqual(identities(detectDynamic(createDynamicSnapshot({ scripts, stylesheets }), selected)), expected)
})

test('目录和教程里的链接、普通重命名bundle不能充当自托管库特征', async () => {
  const urls = ['axios', 'nile-elements', 'element-ui'].map(slug => localUrl(bySlug.get(slug)))
  const html = '<p>' + urls.join(' ') + '</p>' + urls.map(url => '<a href="' + url + '">Download</a>').join('')
  const fixture = { html, scripts: ['https://example.com/assets/app.12345678.js'] }
  assert.deepEqual(identities(await runPageDetector(pageRules, fixture)), [])
  const detectDynamic = await loadDynamicSnapshotDetector()
  assert.deepEqual(identities(detectDynamic(createDynamicSnapshot({ scripts: fixture.scripts, domMarkers: [html] }), pageRules)), [])
})
