import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadTsModule } from './helpers/rule-harness.mjs'

const { canonicalizeTechnologyIdentity, canonicalizeTechnologyRecord } = await loadTsModule('src/utils/tech-name.ts')
const { mergeTechnologyRecords } = await loadTsModule('src/background/merge.ts')

test('公共身份工具只合并已确认的前端别名并统一分类', () => {
  for (const [name, category, expectedName, expectedCategory] of [
    ['twitter-bootstrap', '前端库', 'Bootstrap', 'UI / CSS 框架'],
    ['Bootstrap', '前端库', 'Bootstrap', 'UI / CSS 框架'],
    ['jquery-compat', '前端库', 'jQuery', '前端框架'],
    ['blueprintjs-core', '前端库', 'Blueprint', 'UI / CSS 框架'],
    ['vue.js', '前端库', 'Vue', '前端框架'],
    ['Layer.js', '前端库', 'Layer.js', '前端库']
  ]) {
    const identity = canonicalizeTechnologyIdentity(name, category)
    assert.equal(identity.name, expectedName, name)
    assert.equal(identity.category, expectedCategory, name)
    const record = canonicalizeTechnologyRecord({ name, category })
    assert.equal(record.name, expectedName, name)
    assert.equal(record.category, expectedCategory, name)
    if (name === 'Layer.js') assert.equal(record.url, 'https://layer.layui.com')
  }
})

test('Angular、AngularJS、Sortable、ScrollTo、SimpleLightbox 和 Blueprint 独立身份不会误合并', () => {
  const identities = [
    ['Angular', '前端框架'],
    ['angular.js', '前端框架'],
    ['Angular / AngularJS', '前端框架'],
    ['SortableJS', '前端库'],
    ['HubSpot Sortable', '前端库'],
    ['jQuery.scrollTo (flesler)', '前端库'],
    ['jQuery ScrollTo (balupton)', '前端库'],
    ['SimpleLightbox (andreknieriem)', '前端库'],
    ['SimpleLightbox (dbrekalo)', '前端库'],
    ['Blueprint', '前端库'],
    ['blueprint', '前端库']
  ].map(([name, category]) => canonicalizeTechnologyIdentity(name, category).key)
  assert.equal(new Set(identities).size, identities.length)
})

test('后台合并跨 CDN、自托管和版权记录时保留来源、证据、官网、版本与最高置信度', () => {
  const merged = mergeTechnologyRecords([
    {
      category: '前端库',
      name: 'twitter-bootstrap',
      confidence: '中',
      source: '页面扫描',
      evidence: ['CDN 路径匹配'],
      version: '5.3.3'
    },
    {
      category: 'UI / CSS 框架',
      name: 'Bootstrap',
      confidence: '高',
      source: 'JS 版权注释',
      evidence: ['版权注释匹配 app.js'],
      url: 'https://getbootstrap.com',
      version: '5.2.0'
    }
  ])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].name, 'Bootstrap')
  assert.equal(merged[0].category, 'UI / CSS 框架')
  assert.equal(merged[0].confidence, '高')
  assert.equal(merged[0].version, '5.3.3')
  assert.equal(merged[0].url, 'https://getbootstrap.com')
  assert.deepEqual(merged[0].sources, ['页面扫描', 'JS 版权注释'])
  assert.deepEqual(merged[0].evidence, ['CDN 路径匹配', '版权注释匹配 app.js'])
})

test('不同项目同名或相近名保持独立且各自保留链接', () => {
  const merged = mergeTechnologyRecords([
    { category: '前端库', name: 'SortableJS', confidence: '中', url: 'https://sortablejs.github.io/Sortable', evidence: ['CDN'] },
    { category: '前端库', name: 'HubSpot Sortable', confidence: '中', url: 'http://github.hubspot.com/sortable/', evidence: ['CDN'] },
    { category: '前端库', name: 'Blueprint', confidence: '中', url: 'https://blueprintjs.com', evidence: ['CDN'] },
    { category: '前端库', name: 'blueprint', confidence: '中', url: 'https://github.com/avinoamr/blueprint.js', evidence: ['CDN'] }
  ])
  assert.equal(merged.length, 4)
  assert.deepEqual(merged.map(item => item.url).sort(), [
    'http://github.hubspot.com/sortable/',
    'https://blueprintjs.com',
    'https://github.com/avinoamr/blueprint.js',
    'https://sortablejs.github.io/Sortable'
  ])
})
