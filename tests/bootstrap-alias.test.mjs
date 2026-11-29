import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadTsModule, runPageDetector } from './helpers/rule-harness.mjs'

const { mergeTechnologyRecords } = await loadTsModule('src/background/merge.ts')
const bootstrapUrl = 'https://cdn.bootcdn.net/ajax/libs/twitter-bootstrap/5.3.3/js/bootstrap.min.js'

test('Bootstrap 文件名和 CDN 别名统一到 UI 分类后合并', async () => {
  const pattern = 'bootstrap[.]min[.]js'
  const technologies = await runPageDetector(
    {
      uiFrameworks: [{ name: 'Bootstrap', category: 'UI / CSS 框架', resourceOnly: true, patterns: [pattern] }],
      frontendExtra: [
        { name: 'Bootstrap', category: '前端库', resourceOnly: true, patterns: [pattern] },
        { name: 'twitter-bootstrap', category: '前端库', resourceOnly: true, patterns: [pattern] }
      ]
    },
    { scripts: [bootstrapUrl] }
  )
  const bootstrap = Array.from(technologies).filter(technology => technology.name === 'Bootstrap')
  assert.equal(bootstrap.length, 3)
  assert.ok(bootstrap.every(technology => technology.category === 'UI / CSS 框架'))
  assert.equal(mergeTechnologyRecords(bootstrap).length, 1)
})

test('历史缓存中的 Bootstrap 分类和 CDN 别名合并时保留证据与官网', () => {
  const technologies = mergeTechnologyRecords([
    { category: '前端库', name: 'Bootstrap', confidence: '中', evidence: ['文件名匹配'] },
    { category: '前端库', name: 'twitter-bootstrap', confidence: '中', evidence: ['CDN 路径匹配'], url: 'https://getbootstrap.com' },
    { category: 'UI / CSS 框架', name: 'Bootstrap', confidence: '高', evidence: ['全局变量匹配'] }
  ])
  assert.equal(technologies.length, 1)
  assert.equal(technologies[0].name, 'Bootstrap')
  assert.equal(technologies[0].category, 'UI / CSS 框架')
  assert.equal(technologies[0].confidence, '高')
  assert.equal(technologies[0].url, 'https://getbootstrap.com')
  assert.deepEqual(technologies[0].evidence, ['文件名匹配', 'CDN 路径匹配', '全局变量匹配'])
})
