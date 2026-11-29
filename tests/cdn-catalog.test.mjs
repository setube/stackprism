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

// 独立保留官方目录快照，防止生成规则时悄悄漏掉项目；测试不依赖联网。
const catalog = JSON.parse(readFileSync(new URL('./fixtures/cdn-catalog.json', import.meta.url), 'utf8'))
const links = JSON.parse(readFileSync(new URL('../public/tech-links.json', import.meta.url), 'utf8')).links
const pageRules = loadPageRules(['page/frontend-cdn-libraries.json'])
const rules = pageRules.frontendExtra
const bootcdnExcluded = new Set(catalog.bootcdnExcluded)
const bySlug = new Map(rules.map(rule => [rule.patterns[0].split('/ajax/libs/')[1].split('(?:')[0].replace(/\\(.)/g, '$1'), rule]))
const resourceUrl = (host, slug, filename = 'library.js') => 'https://' + host + '/ajax/libs/' + slug + '/1.2.3/' + filename
const identities = technologies =>
  [...new Set(technologies.filter(tech => tech.name !== 'HTTPS').map(tech => tech.category + '::' + tech.name))].sort()

test('官方完整目录的每个 cdnjs 与 BootCDN 项目都有精确路径规则及有效链接', () => {
  assert.equal(catalog.counts.cdnjs, 4684)
  assert.equal(catalog.counts.bootcdn, 4617)
  assert.equal(catalog.cdnjs.length, catalog.counts.cdnjs)
  assert.equal(catalog.cdnjs.length - bootcdnExcluded.size, catalog.counts.bootcdn)
  assert.equal(rules.length, catalog.counts.cdnjs)
  assert.equal(bySlug.size, rules.length)
  assert.deepEqual([...bySlug.keys()].sort(), [...catalog.cdnjs].sort())
  for (const slug of catalog.cdnjs) {
    const rule = bySlug.get(slug)
    assert.equal(rule.matchType, 'regex', slug)
    assert.equal(rule.caseSensitive, true, slug)
    assert.equal(rule.resourceOnly, true, slug)
    assert.equal(pageRuleMatches(rule, resourceUrl('cdnjs.cloudflare.com', slug)), true, 'cdnjs ' + slug)
    assert.equal(pageRuleMatches(rule, resourceUrl('cdn.bootcdn.net', slug)), !bootcdnExcluded.has(slug), 'BootCDN ' + slug)
    const link = new URL(links[rule.name])
    assert.ok(['https:', 'http:'].includes(link.protocol), slug)
    assert.equal(link.username + link.password, '', slug)
  }
})

test('目录规则验证完整主机、路径和项目边界，不接受代理地址或相似包名', () => {
  for (const [slug, rule] of bySlug) {
    const path = '/ajax/libs/' + slug + '/1.2.3/library.js'
    for (const url of [
      'https://not-cdnjs.cloudflare.com' + path,
      'https://cdnjs.cloudflare.com.attacker.example' + path,
      'https://not-cdn.bootcdn.net' + path,
      'https://cdn.bootcdn.net.attacker.example' + path,
      'https://attacker.example/proxy/https://cdnjs.cloudflare.com' + path,
      'https://cdnjs.cloudflare.com/proxy' + path,
      resourceUrl('cdnjs.cloudflare.com', slug + '-extra'),
      'https://unpkg.com/' + slug + '@1.2.3/library.js'
    ])
      assert.equal(pageRuleMatches(rule, url), false, slug + ' ' + url)
    for (const suffix of ['?v=1', '#module', '/1.2.3/library.js?v=1#module']) {
      assert.equal(pageRuleMatches(rule, 'https://cdnjs.cloudflare.com/ajax/libs/' + slug + suffix), true, slug + suffix)
    }
  }
})

test('点号、下划线和大小写按官方项目路径保留，不混淆不同项目', () => {
  for (const slug of ['Chart.js', 'alifd__next', 'signature_pad', 'Zebra_datepicker', 'WebRupee', 'jquery-scrollTo', 'jquery-scrollto']) {
    const rule = bySlug.get(slug)
    assert.ok(rule, slug)
    assert.equal(pageRuleMatches(rule, resourceUrl('cdnjs.cloudflare.com', slug)), true, slug)
    if (slug.includes('.')) {
      assert.equal(pageRuleMatches(rule, resourceUrl('cdnjs.cloudflare.com', slug.replaceAll('.', 'x'))), false, slug)
    }
  }
  assert.equal(pageRuleMatches(bySlug.get('Sortable'), resourceUrl('cdnjs.cloudflare.com', 'sortable')), false)
  assert.equal(pageRuleMatches(bySlug.get('sortable'), resourceUrl('cdnjs.cloudflare.com', 'Sortable')), false)
})

test('BootCDN 移入统一目录后区域 CDN 规则不再重复维护同一地址', () => {
  const regional = readRuleFile('page/frontend-regional-cdn-libraries.json').page.frontendExtra
  assert.equal(
    regional.defaults.resourceHints.some(hint => hint.includes('bootcdn')),
    false
  )
  assert.equal(
    regional.rules.some(rule => rule.patterns.some(pattern => pattern.includes('bootcdn'))),
    false
  )
  assert.equal(
    regional.rules.every(rule => rule.patterns.length > 0),
    true
  )
})

test('仅目录大小写不同的独立仓库在同页分别显示，并保留各自项目链接', async () => {
  const slugs = ['Sortable', 'sortable', 'jquery-scrollTo', 'jquery-scrollto', 'simplelightbox', 'SimpleLightbox']
  const scripts = slugs.map(slug => resourceUrl('cdn.bootcdn.net', slug))
  const expected = identities(slugs.map(slug => bySlug.get(slug)))
  assert.equal(expected.length, 6)
  assert.equal(new Set(slugs.map(slug => links[bySlug.get(slug).name])).size, 6)
  assert.deepEqual(identities(await runPageDetector(pageRules, { scripts })), expected)
  const detectDynamic = await loadDynamicSnapshotDetector()
  assert.deepEqual(identities(detectDynamic(createDynamicSnapshot({ scripts }), pageRules)), expected)
})

test('同名 Blueprint 仓库及 AngularJS 不借用其他项目的名称或链接', async () => {
  assert.equal(bySlug.get('blueprint').category, '前端库')
  assert.equal(bySlug.get('blueprint').name, 'blueprint')
  assert.equal(new URL(links.blueprint).pathname.toLowerCase(), '/avinoamr/blueprint.js')
  assert.equal(bySlug.get('blueprintjs-core').name, 'Blueprint')
  assert.equal(bySlug.get('blueprintjs-core').category, 'UI / CSS 框架')
  assert.notEqual(bySlug.get('angular').name, bySlug.get('angular.js').name)
  assert.equal(bySlug.get('angular.js').url, 'https://angularjs.org/')
  const slugs = ['blueprint', 'blueprintjs-core', 'angular', 'angular.js']
  const scripts = slugs.map(slug => resourceUrl('cdn.bootcdn.net', slug))
  const expected = identities(slugs.map(slug => bySlug.get(slug)))
  assert.equal(expected.length, 4)
  assert.deepEqual(identities(await runPageDetector(pageRules, { scripts })), expected)
  const detectDynamic = await loadDynamicSnapshotDetector()
  const technologies = detectDynamic(createDynamicSnapshot({ scripts }), pageRules)
  assert.deepEqual(identities(technologies), expected)
  assert.equal(technologies.find(technology => technology.name === bySlug.get('angular.js').name).url, 'https://angularjs.org/')
})

test('全量目录经过预筛后，静态与动态检测一致识别新项目和原有规范名称', async () => {
  const examples = [
    ['cdn.bootcdn.net', 'react'],
    ['cdnjs.cloudflare.com', 'twitter-bootstrap'],
    ['cdn.bootcdn.net', 'd3'],
    ['cdnjs.cloudflare.com', 'lit'],
    ['cdnjs.cloudflare.com', 'floating-ui-dom'],
    ['cdn.bootcdn.net', 'bullframe.css'],
    ['cdn.bootcdn.net', 'alifd__next'],
    ['cdnjs.cloudflare.com', 'nile-elements'],
    ['cdn.bootcdn.net', 'react-date-picker'],
    ['cdn.bootcdn.net', 'tgs-viewer'],
    ['cdnjs.cloudflare.com', 'Chart.js'],
    ['cdn.bootcdn.net', 'systemjs']
  ]
  const scripts = ['https://example.com/app.js', ...examples.map(([host, slug]) => resourceUrl(host, slug))]
  const expected = identities(examples.map(([, slug]) => bySlug.get(slug)))
  const { selectPageDetectorRules } = await loadTsModule('src/background/page-rule-filter.ts')
  const selected = selectPageDetectorRules(pageRules, { text: scripts.join('\n').toLowerCase(), href: 'https://example.com/' })
  assert.ok(selected.frontendExtra.length < 100, '不向页面注入整个四千项目录')
  assert.deepEqual(identities(await runPageDetector(pageRules, { scripts })), expected)
  assert.deepEqual(identities(await runPageDetector(selected, { scripts })), expected)
  const detectDynamic = await loadDynamicSnapshotDetector()
  assert.deepEqual(identities(detectDynamic(createDynamicSnapshot({ scripts }), pageRules)), expected)
})

test('浏览库目录和正文中的 CDN 示例不会识别为已使用这些依赖', async () => {
  const urls = ['lit', 'tgs-viewer', 'react-date-picker'].map(slug => resourceUrl('cdnjs.cloudflare.com', slug))
  const html = '<p>库目录：' + urls.join(' ') + '</p>' + urls.map(url => '<a href="' + url + '">下载</a>').join('')
  assert.deepEqual(identities(await runPageDetector(pageRules, { href: 'https://cdnjs.com/libraries', html })), [])
  const detectDynamic = await loadDynamicSnapshotDetector()
  const result = detectDynamic(
    createDynamicSnapshot({ url: 'https://www.bootcdn.cn/all/', title: urls.join(' '), domMarkers: [html] }),
    pageRules
  )
  assert.deepEqual(identities(result), [])
})

test('BootCDN 目录中的框架和 UI 库链接不会被通用页面规则误认为已加载', async () => {
  const allPageRules = loadPageRules(JSON.parse(readFileSync(new URL('../public/rules/index.json', import.meta.url), 'utf8')).files.filter(file => file.startsWith('page/')))
  const html = [
    '<a href="https://cdn.bootcdn.net/ajax/libs/react/18.2.0/umd/react.production.min.js">React</a>',
    '<a href="https://cdn.bootcdn.net/ajax/libs/vue/3.4.0/vue.global.prod.js">Vue</a>',
    '<a href="https://cdn.bootcdn.net/ajax/libs/angular.js/1.8.3/angular.min.js">AngularJS</a>',
    '<a href="https://cdn.bootcdn.net/ajax/libs/antd/5.0.0/antd.min.js">Ant Design</a>',
    '<a href="/react-relay/">React Relay</a>',
    '<a href="/chart.js/">Chart.js</a>',
    '<a href="/workbox-sw/">Workbox</a>',
    '<meta name="description" content="Angular, Vue and React libraries available here">',
    '<title>React Vue Angular libraries</title>'
  ].join(' ')
  const directory = await runPageDetector(allPageRules, { href: 'https://www.bootcdn.cn/all/', html })
  const loaded = await runPageDetector(allPageRules, {
    href: 'https://www.bootcdn.cn/all/',
    html,
    scripts: [
      'https://cdn.bootcdn.net/ajax/libs/react/18.2.0/umd/react.production.min.js',
      'https://cdn.bootcdn.net/ajax/libs/vue/3.4.0/vue.global.prod.js',
      'https://cdn.bootcdn.net/ajax/libs/angular.js/1.8.3/angular.min.js',
      'https://cdn.bootcdn.net/ajax/libs/antd/5.0.0/antd.min.js'
    ]
  })
  const detected = new Set(identities(directory))
  for (const name of ['React', 'Vue', 'Angular / AngularJS', 'Ant Design']) {
    assert.equal([...detected].some(identity => identity.endsWith('::' + name)), false, name)
  }
  const loadedNames = new Set(identities(loaded))
  for (const name of ['React', 'Vue', 'Angular / AngularJS', 'Ant Design']) {
    assert.equal([...loadedNames].some(identity => identity.endsWith('::' + name)), true, name)
  }
})
