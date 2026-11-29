import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { loadPageRules, loadTsModule, repoRoot, runPageDetector } from './helpers/rule-harness.mjs'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/bundle-license-catalog.json', import.meta.url), 'utf8'))
const catalogRules = loadPageRules(['page/bundle-license-catalog.json']).bundleLicenseLibraries
const handwrittenRules = loadPageRules(['page/bundle-license-libraries.json']).bundleLicenseLibraries
const { selectPageDetectorRules } = await loadTsModule('src/background/page-rule-filter.ts')

// Export the real scanner's private pure matching and sampling pipeline for these tests; extension IO is tree shaken.
const source = readFileSync(path.join(repoRoot, 'src/background/bundle-license.ts'), 'utf8').replaceAll('export const ', 'const ')
const compiled = await build({
  stdin: {
    contents: `${source}\nexport { createScanBudget, scanScriptLicense, detectTechnologiesFromLicenseText };`,
    loader: 'ts',
    resolveDir: path.join(repoRoot, 'src/background')
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  plugins: [
    {
      name: 'bundle-license-test-dependencies',
      setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /^@\// }, args => ({ path: path.join(repoRoot, 'src', `${args.path.slice(2)}.ts`) }))
        pluginBuild.onResolve({ filter: /^\.\/(popup-cache|detector-settings|tab-store|tab-write-lock)$/ }, args => ({
          path: args.path,
          external: true,
          sideEffects: false
        }))
      }
    }
  ]
})
const { createScanBudget, scanScriptLicense, detectTechnologiesFromLicenseText } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`
)

const scanFixture = async (script, sidecar = '') => {
  const previousFetch = globalThis.fetch
  const scriptUrl = 'https://self-hosted.example/assets/app-a1b2c3d4.js'
  globalThis.fetch = async url => {
    if (url === scriptUrl) return new Response(script, { headers: { 'content-type': 'application/javascript' } })
    assert.equal(url, `${scriptUrl}.LICENSE.txt`)
    return new Response(sidecar, { status: sidecar ? 200 : 404, headers: { 'content-type': 'text/plain' } })
  }
  try {
    return await scanScriptLicense(scriptUrl, createScanBudget())
  } finally {
    globalThis.fetch = previousFetch
  }
}
const detectFixture = async (script, sidecar = '', rules = catalogRules) => {
  const observation = await scanFixture(script, sidecar)
  return detectTechnologiesFromLicenseText(observation ? [observation] : [], rules)
}

test('版权目录保留已审核身份和链接，且每个身份只有一条中置信度仓库规则', () => {
  assert.equal(fixture.statistics.catalogSlugs, 4684)
  assert.equal(catalogRules.length, fixture.statistics.generatedRules)
  assert.equal(new Set(catalogRules.map(rule => `${rule.category}::${rule.name}`)).size, catalogRules.length)
  const before = '(?:^|[\\s"\'`(<\\[{])https?://github\\.com/'
  const after = '(?:\\.git)?(?=$|[\\s"\'`<>()\\[\\]{};,/?#])'
  const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  for (const rule of catalogRules) {
    assert.equal(rule.confidence, '中')
    assert.equal(rule.patterns.length, 1)
    const pattern = rule.patterns[0]
    assert.ok(pattern.startsWith(before), rule.name)
    assert.ok(pattern.endsWith(after), rule.name)
    const repository = pattern.slice(before.length, -after.length).replace(/\\\./g, '.')
    assert.match(repository, /^[a-z0-9-]+\/[a-z0-9_.-]+$/, rule.name)
    assert.equal(pattern, before + escapeRegex(repository) + after, rule.name)
    assert.match(new URL(rule.url).protocol, /^https?:$/)
  }
  for (const sample of fixture.samples) {
    const rule = catalogRules.find(rule => rule.name === sample.expected.name && rule.category === sample.expected.category)
    assert.ok(rule, sample.slug)
    assert.equal(rule.url, sample.expected.url)
  }
})

test('真实版权提取与 hint 匹配流程识别自托管哈希 bundle 中的独立仓库', async () => {
  for (const sample of fixture.samples) {
    const script = `/*! Copyright 2026; MIT License; https://github.com/${sample.repository} */\n(()=>{})()`
    const detected = await detectFixture(script)
    assert.equal(detected.length, 1, sample.slug)
    assert.equal(detected[0].name, sample.expected.name)
    assert.equal(detected[0].category, sample.expected.category)
    assert.equal(detected[0].url, new URL(sample.expected.url).href)
    assert.equal(detected[0].source, 'JS 版权注释')
    assert.equal(detected[0].confidence, '中')
    assert.match(detected[0].evidence[0], /app-a1b2c3d4\.js/)
  }
})

test('http、大小写、.git 和仓库文件链接都走相同版权匹配流程', async () => {
  const urls = [
    'http://github.com/niklasvh/html2canvas',
    'https://GITHUB.COM/NIKLASVH/HTML2CANVAS.git',
    'https://github.com/niklasvh/html2canvas/blob/master/LICENSE.md',
    'https://github.com/niklasvh/html2canvas?tab=readme-ov-file#license'
  ]
  for (const url of urls) {
    const detected = await detectFixture(`// Copyright 2026 ${url}\n// MIT License\n(()=>{})()`)
    assert.deepEqual(
      detected.map(tech => tech.name),
      ['html2canvas'],
      url
    )
  }
})

test('独立 LICENSE.txt 的仓库链接可以识别且返回项目网站', async () => {
  const detected = await detectFixture('(()=>{})()', 'MIT License\nCopyright 2026\nhttps://github.com/niklasvh/html2canvas')
  assert.deepEqual(
    detected.map(tech => tech.name),
    ['html2canvas']
  )
  assert.equal(detected[0].url, new URL(fixture.samples.find(sample => sample.expected.name === 'html2canvas').expected.url).href)
})

test('共享 React、AngularJS、DataTables 及全部多身份仓库不扩散为子包', async () => {
  assert.equal(fixture.sharedRepositories.length, fixture.statistics.sharedRepositories)
  for (const required of ['facebook/react', 'angular/angular.js', 'datatables/dist-datatables-buttons']) {
    assert.ok(
      fixture.sharedRepositories.some(group => group.repository === required),
      required
    )
  }
  for (const group of fixture.sharedRepositories) {
    assert.ok(new Set(group.entries.map(entry => `${entry.category}::${entry.name}`)).size > 1, group.repository)
  }
  const script = `/*! MIT License\n${fixture.sharedRepositories.map(group => `https://github.com/${group.repository}`).join('\n')}\n*/`
  assert.deepEqual(await detectFixture(script), [])
  const react = await detectFixture('/*! @license React\nhttps://github.com/facebook/react\n*/', '', [...handwrittenRules, ...catalogRules])
  assert.deepEqual(
    react.map(tech => tech.name),
    ['React']
  )
})

test('已手写版权规则的仓库不重复生成', async () => {
  assert.equal(fixture.handwrittenRepositories.length, fixture.statistics.handwrittenRepositories)
  const script = `/*! MIT License\n${fixture.handwrittenRepositories.map(group => `https://github.com/${group.repository}`).join('\n')}\n*/`
  assert.deepEqual(await detectFixture(script), [])
})

test('主仓库名称不等于包身份时不推断 Mermaid 和 Tailwind 子包', async () => {
  for (const required of ['mermaid-layout-elk', 'tailwindcss-browser']) {
    assert.ok(
      fixture.nameMismatchExamples.some(group => group.entries.some(entry => entry.slug === required)),
      required
    )
  }
  for (const group of fixture.nameMismatchExamples) {
    assert.equal(group.reason, 'repository_name_mismatch')
    const detected = await detectFixture(`/*! Copyright 2026 MIT License https://github.com/${group.repository} */`)
    assert.deepEqual(detected, [], group.repository)
  }
})

test('伪 host、嵌套 URL、仓库前缀和正则通配字符都不命中', async () => {
  for (const url of fixture.invalidUrls) {
    assert.deepEqual(await detectFixture(`/*! Copyright 2026 MIT License ${url} */`), [], url)
  }
})

test('普通代码字符串、普通注释及页面正文中的仓库链接不作为版权证据', async () => {
  const url = 'https://github.com/niklasvh/html2canvas'
  assert.deepEqual(await detectFixture(`const website = ${JSON.stringify(url)};`), [])
  assert.deepEqual(await detectFixture(`/* Documentation: ${url} */`), [])
  const injectedRules = selectPageDetectorRules({ bundleLicenseLibraries: catalogRules }, null)
  assert.equal('bundleLicenseLibraries' in injectedRules, false)
  const detected = await runPageDetector(injectedRules, {
    html: `<html><body><a href="${url}">Project website</a></body></html>`
  })
  assert.equal(
    detected.some(tech => tech.name === 'html2canvas'),
    false
  )
})
