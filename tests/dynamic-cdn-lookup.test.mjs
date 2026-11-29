import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDynamicSnapshot, loadDynamicSnapshotDetector } from './helpers/rule-harness.mjs'

const fillerRules = Array.from({ length: 1000 }, (_, index) => ({
  name: `Lookup Filler ${index}`,
  category: '前端库',
  resourceOnly: true,
  resourceHints: ['cdn.bootcdn.net/ajax/libs/'],
  patterns: [`^https?://cdn\\.bootcdn\\.net/ajax/libs/lookup-filler-${index}(?:/|[?#]|$)`]
}))
const bootcdnRule = {
  name: 'Lookup Example',
  category: '前端库',
  resourceOnly: true,
  resourceHints: ['cdn.bootcdn.net/ajax/libs/'],
  patterns: ['^https?://cdn\\.bootcdn\\.net/ajax/libs/lookup-example(?:/|[?#]|$)'],
  url: 'https://library.example.com/lookup-example'
}
const detectMatches = async (urls, rules = [bootcdnRule], snapshot = {}) => {
  const detect = await loadDynamicSnapshotDetector()
  const technologies = detect(createDynamicSnapshot({ scripts: urls, ...snapshot }), { frontendExtra: [...fillerRules, ...rules] })
  return technologies.filter(technology => rules.some(rule => rule.name === technology.name))
}

test('动态 CDN 快速索引按实际规则验证主机、路径和包名边界', async () => {
  for (const url of [
    'https://attacker.example/ajax/libs/lookup-example/1.0/main.js',
    'https://cdn.bootcdn.net.attacker.example/ajax/libs/lookup-example/1.0/main.js',
    'https://unpkg.com/lookup-example@1.0/main.js',
    'https://cdn.bootcdn.net/other/ajax/libs/lookup-example/1.0/main.js',
    'https://cdn.bootcdn.net/ajax/libs/lookup-example-extra/1.0/main.js'
  ]) {
    assert.deepEqual(await detectMatches([url]), [], url)
  }
  const [match] = await detectMatches(['https://cdn.bootcdn.net/ajax/libs/lookup-example/1.0/main.js?cache=1'])
  assert.equal(match?.name, bootcdnRule.name)
  assert.equal(match?.url, bootcdnRule.url)
})

test('同名候选资源保留全部地址，顺序不影响找到有效的 CDN 路径', async () => {
  const valid = 'https://cdn.bootcdn.net/ajax/libs/lookup-example/1.0/main.js'
  const invalid = 'https://attacker.example/ajax/libs/lookup-example/1.0/main.js'
  for (const urls of [
    [invalid, valid],
    [valid, invalid]
  ]) {
    const matches = await detectMatches(urls)
    assert.equal(matches.length, 1)
    assert.match(matches[0].evidence[0], /cdn\.bootcdn\.net\/ajax\/libs\/lookup-example\//)
  }
})

test('动态 CDN 索引保留点号和连字符，不把相似包名当作同一个库', async () => {
  const rules = ['chart', 'chart.js', 'chart-js'].map(slug => ({
    ...bootcdnRule,
    name: `Lookup ${slug}`,
    patterns: [`^https?://cdn\\.bootcdn\\.net/ajax/libs/${slug.replaceAll('.', '\\.')}(?:/|[?#]|$)`]
  }))
  for (const slug of ['chart', 'chart.js', 'chart-js']) {
    const matches = await detectMatches([`https://cdn.bootcdn.net/ajax/libs/${slug}/1.0/main.js`], rules)
    assert.deepEqual(
      matches.map(match => match.name),
      [`Lookup ${slug}`]
    )
  }
})

test('动态 CDN 快速索引同时执行每个候选地址的 resourceHints 门槛', async () => {
  const rule = { ...bootcdnRule, name: 'lookup-example', resourceHints: ['cdn.bootcdn.net/ajax/libs/'], patterns: ['lookup-example'] }
  const invalid = 'https://attacker.example/ajax/libs/lookup-example/1.0/main.js'
  assert.deepEqual(await detectMatches([invalid], [rule]), [])
  assert.deepEqual(await detectMatches([invalid, 'https://cdn.bootcdn.net/ajax/libs/unrelated/1.0/main.js'], [rule]), [])
})

test('目录页面标题、正文线索和普通链接不会进入动态 CDN 索引', async () => {
  const matches = await detectMatches([], [bootcdnRule], {
    url: 'https://www.bootcdn.cn/all/',
    title: 'Lookup Example https://cdn.bootcdn.net/ajax/libs/lookup-example/1.0/main.js',
    domMarkers: ['https://cdn.bootcdn.net/ajax/libs/lookup-example/1.0/main.js']
  })
  assert.deepEqual(matches, [])
})

test('框架和 UI 分类的 CDN 规则逐资源匹配，行首锚点不受前面的地址影响', async () => {
  for (const category of ['前端框架', 'UI / CSS 框架']) {
    const rule = {
      ...bootcdnRule,
      category,
      resourceHints: ['cdnjs.cloudflare.com/ajax/libs/', 'cdn.bootcdn.net/ajax/libs/'],
      patterns: ['^https?://(?:cdnjs\\.cloudflare\\.com|cdn\\.bootcdn\\.net)/ajax/libs/lookup-example(?:/|[?#]|$)']
    }
    for (const host of ['cdnjs.cloudflare.com', 'cdn.bootcdn.net']) {
      const matches = await detectMatches(['https://example.com/app.js', `https://${host}/ajax/libs/lookup-example/1.0/main.js`], [rule])
      assert.equal(matches.length, 1, `${category} ${host}`)
      assert.equal(matches[0].category, category)
      assert.equal(matches[0].url, bootcdnRule.url)
    }
  }
})

test('区分大小写的资源规则保留原始路径，同名项目按大小写分别识别', async () => {
  const rules = ['Sortable', 'sortable'].map(slug => ({
    ...bootcdnRule,
    name: `Lookup ${slug}`,
    category: 'UI / CSS 框架',
    caseSensitive: true,
    patterns: [`^https?://cdn\\.bootcdn\\.net/ajax/libs/${slug}(?:/|[?#]|$)`]
  }))
  for (const slug of ['Sortable', 'sortable']) {
    const matches = await detectMatches(['https://example.com/app.js', `https://cdn.bootcdn.net/ajax/libs/${slug}/1.0/main.js`], rules)
    assert.deepEqual(
      matches.map(match => match.name),
      [`Lookup ${slug}`]
    )
  }
})
