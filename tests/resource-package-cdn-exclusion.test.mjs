import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDynamicSnapshot, loadDynamicSnapshotDetector, loadTsModule, runPageDetector } from './helpers/rule-harness.mjs'

const detectDynamic = await loadDynamicSnapshotDetector()
const { isPackageCdnUrl } = await loadTsModule('src/utils/resource-attribution.ts')
const localRule = {
  name: 'Package Exclusion Fixture',
  category: '前端库',
  resourceOnly: true,
  excludePackageCdn: true,
  resourceHints: ['local-example'],
  patterns: ['(?:^|/)local-example(?:\\.min)?\\.js(?:[?#].*)?$']
}

const detectBoth = async (rules, fixture = {}) => {
  const pageRules = { frontendExtra: rules }
  const expectedNames = new Set(rules.map(rule => rule.name))
  const results = [
    await runPageDetector(pageRules, fixture),
    detectDynamic(createDynamicSnapshot({ ...fixture, url: fixture.href || 'https://example.com/' }), pageRules)
  ]
  return results.map(technologies => Array.from(technologies, technology => technology.name).filter(name => expectedNames.has(name)))
}

test('包 CDN 地址按真实主机判断，保留协议相对地址和端口支持', () => {
  for (const url of [
    'https://cdn.jsdelivr.net/npm/other/local-example.js',
    '//unpkg.com/other/local-example.js',
    'HTTPS://user:password@CDN.BOOTCDN.NET:443/ajax/libs/other/local-example.js',
    'https://lf3-cdn-tos.bytecdntp.com/cdn/other/local-example.js'
  ]) {
    assert.equal(isPackageCdnUrl(url), true, url)
  }
  for (const url of [
    'https://cdn.jsdelivr.net.example.com/local-example.js',
    'https://cdn.private.example/local-example.js?source=https://unpkg.com/other/local-example.js',
    '/assets/cdn.jsdelivr.net/local-example.js'
  ]) {
    assert.equal(isPackageCdnUrl(url), false, url)
  }
})

test('排除包 CDN 的本地文件规则不会命中其他包的同名脚本或样式表', async () => {
  const stylesheetRule = { ...localRule, patterns: ['(?:^|/)local-example\\.css(?:[?#].*)?$'] }
  for (const host of ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'cdn.bootcdn.net', 'unpkg.com', 's4.zstatic.net']) {
    const script = `https://${host}/npm/unrelated-package@1.0/dist/local-example.min.js`
    assert.deepEqual(await detectBoth([localRule], { scripts: [script] }), [[], []], host)
    const stylesheet = `https://${host}/npm/unrelated-package@1.0/dist/local-example.css`
    assert.deepEqual(await detectBoth([stylesheetRule], { stylesheets: [stylesheet] }), [[], []], host)
  }
})

test('排除包 CDN 仍保留本站、自定义静态主机和相似域名上的资源', async () => {
  for (const url of [
    'https://example.com/assets/local-example.min.js?version=1',
    'https://cdn.private.example/assets/local-example.js',
    'https://cdn.jsdelivr.net.example.com/local-example.js'
  ]) {
    assert.deepEqual(await detectBoth([localRule], { scripts: [url] }), [[localRule.name], [localRule.name]], url)
  }
})

test('资源过滤为可选属性，不同规则的资源与行探针缓存互不影响', async () => {
  const unrestrictedRule = { ...localRule, name: 'Unrestricted Fixture', excludePackageCdn: false }
  for (const rules of [
    [localRule, unrestrictedRule],
    [unrestrictedRule, localRule],
    [{ ...unrestrictedRule, excludePackageCdn: undefined }, localRule]
  ]) {
    assert.deepEqual(
      await detectBoth(rules, { scripts: ['https://cdn.jsdelivr.net/npm/other/local-example.js', 'https://example.com/app.js'] }),
      [[unrestrictedRule.name], [unrestrictedRule.name]]
    )
  }
  const otherRule = { ...localRule, name: 'Other Local Fixture', resourceHints: ['another-local'], patterns: ['another-local\\.js'] }
  for (const rules of [
    [localRule, unrestrictedRule, otherRule],
    [unrestrictedRule, otherRule, localRule]
  ]) {
    const matches = await detectBoth(rules, {
      scripts: ['https://cdn.jsdelivr.net/npm/other/local-example.js', 'https://example.com/another-local.js']
    })
    for (const names of matches) assert.deepEqual(names.sort(), [unrestrictedRule.name, otherRule.name].sort())
  }
})

test('包含页面 URL 的规则同样应用包 CDN 过滤', async () => {
  const rule = { ...localRule, matchIn: ['url'], resourceHints: [] }
  assert.deepEqual(await detectBoth([rule], { href: 'https://unpkg.com/other/local-example.js' }), [[], []])
  assert.deepEqual(await detectBoth([rule], { href: 'https://example.com/local-example.js' }), [[rule.name], [rule.name]])
})

test('静态多条件和关键词匹配都使用过滤后的资源', async () => {
  const combined = { ...localRule, matchType: 'keyword', patterns: ['local-example.js'] }
  assert.deepEqual(await detectBoth([combined], { scripts: ['https://unpkg.com/other/local-example.js', 'https://example.com/app.js'] }), [
    [],
    []
  ])
  const conjunctive = { ...localRule, minPatternMatches: 2, patterns: ['local-example\\.js', 'local-helper\\.js'] }
  const names = (
    await runPageDetector(
      { frontendExtra: [conjunctive] },
      { scripts: ['https://example.com/local-example.js', 'https://unpkg.com/other/local-helper.js'] }
    )
  ).map(technology => technology.name)
  assert.equal(names.includes(conjunctive.name), false)
})

test('本地资源规则在大规则表下绕过 CDN 名称快查', async () => {
  const fillerRules = Array.from({ length: 1000 }, (_, index) => ({
    name: `Package CDN Filler ${index}`,
    category: '前端库',
    resourceOnly: true,
    resourceHints: ['cdn.bootcdn.net/ajax/libs/'],
    patterns: [`^https?://cdn\\.bootcdn\\.net/ajax/libs/package-cdn-filler-${index}(?:/|$)`]
  }))
  const rule = { ...localRule, name: 'Local ESM Fixture', resourceHints: ['esm.'], patterns: ['(?:^|/)esm\\.js(?:[?#].*)?$'] }
  const pageRules = { frontendExtra: [...fillerRules, rule] }
  for (const [url, expected] of [
    ['https://example.com/vendor/esm.js', true],
    ['https://unpkg.com/other/esm.js', false]
  ]) {
    const names = detectDynamic(createDynamicSnapshot({ scripts: [url] }), pageRules).map(technology => technology.name)
    assert.equal(names.includes(rule.name), expected, url)
  }
})
