import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDynamicSnapshot, loadDynamicSnapshotDetector, runPageDetector } from './helpers/rule-harness.mjs'

const detectDynamic = await loadDynamicSnapshotDetector()
const fixtures = [
  ['semantic-ui', 'semantic', 'UI / CSS 框架'],
  ['microsoft-signalr', 'signalr', '前端库'],
  ['axe-core', 'axe', '前端库'],
  ['todc-bootstrap', 'bootstrap', 'UI / CSS 框架'],
  ['bootstrap-v4-rtl', 'bootstrap', 'UI / CSS 框架'],
  ['require-jquery', 'jquery', '前端框架'],
  ['angularjs-ie8-build', 'angular', '前端框架']
]
const ruleFor = ([name, , category]) => ({
  name,
  category,
  resourceOnly: true,
  resourceHints: ['cdn.bootcdn.net/ajax/libs/'],
  patterns: [`^https?://cdn\\.bootcdn\\.net/ajax/libs/${name}(?:/|[?#]|$)`]
})
const scriptsFor = ([name, filename]) => [
  `https://cdn.bootcdn.net/ajax/libs/${name}/1.0.0/${filename}.min.js`,
  `https://cdn.bootcdn.net/ajax/libs/${name}/1.0.0/${filename}-companion.min.js`
]
const frontendCategories = new Set(['前端库', '前端框架', 'UI / CSS 框架'])
const frontendNames = technologies =>
  Array.from(technologies)
    .filter(technology => frontendCategories.has(technology.category))
    .map(tech => tech.name)
const unknownScript = 'https://example.com/vendor/unlisted-library.min.js'
const expectedNames = [...fixtures.map(([name]) => name), '疑似前端库: unlisted-library'].sort()

test('已识别前端包的不同入口文件和同包其他文件不再重复生成疑似库或别名', async () => {
  const rules = { frontendExtra: fixtures.map(ruleFor) }
  const scripts = [...fixtures.flatMap(scriptsFor), unknownScript]
  assert.deepEqual(frontendNames(await runPageDetector(rules, { scripts })).sort(), expectedNames)
  assert.deepEqual(frontendNames(detectDynamic(createDynamicSnapshot({ scripts }), rules)).sort(), expectedNames)
})

test('动态 CDN 名称快查命中的前端规则也抑制同包文件兜底', () => {
  const fillerRules = Array.from({ length: 1000 }, (_, index) => ruleFor([`dedupe-filler-${index}`, 'unused', '前端库']))
  const rules = { frontendExtra: [...fillerRules, ...fixtures.map(ruleFor)] }
  const scripts = [...fixtures.flatMap(scriptsFor), unknownScript]
  assert.deepEqual(frontendNames(detectDynamic(createDynamicSnapshot({ scripts }), rules)).sort(), expectedNames)
})

test('构建和统计规则命中不会掩盖文件名兜底中的未知前端库', async () => {
  const rule = { name: 'Unrelated Resource Matcher', resourceOnly: true, patterns: ['unlisted-library\\.min\\.js'] }
  const rules = { buildRuntime: [rule], analyticsProviders: [rule] }
  const fixture = { scripts: [unknownScript] }
  const expected = ['疑似前端库: unlisted-library']
  assert.deepEqual(frontendNames(await runPageDetector(rules, fixture)), expected)
  assert.deepEqual(frontendNames(detectDynamic(createDynamicSnapshot(fixture), rules)), expected)
})
