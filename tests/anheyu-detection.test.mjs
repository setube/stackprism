import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadPageRules, loadTsModule, runPageDetector } from './helpers/rule-harness.mjs'

const rules = loadPageRules(['page/website-programs-extra.json'])
const rule = rules.websitePrograms.find(technology => technology.name === 'AnHeYu')
const findAnHeYu = technologies => technologies.find(technology => technology.name === 'AnHeYu')

// Verified against the official anheyu-app-frontend main and legacy/vue-frontend sources.
// The Next.js layout also matches the current blog.anheyu.com deployment.
// These expectations are intentionally independent of the rule's selector array.
const nextLayoutSelector = 'div#frontend-layout.frontend-layout:has(> main#frontend-main):has(header [data-site-header-toolbar])'
const legacyLayoutSelector =
  'html:has(title#app-title) #app[data-v-app] .frontendLayout:has(> main.frontend-main):has(> footer#footer-container)'
const sourceBackedSelectors = [
  'style#anheyu-custom-css',
  'script#anheyu-custom-js',
  'div#anheyu-custom-footer',
  'head [data-anheyu-custom-head]',
  nextLayoutSelector,
  legacyLayoutSelector
]

test('AnHeYu is detected from explicit custom-code markers and both official frontend layouts', async () => {
  for (const selector of sourceBackedSelectors) {
    const technology = findAnHeYu(await runPageDetector(rules, { selectors: [selector] }))
    assert.ok(technology, selector)
    assert.equal(technology.category, '网站程序')
    assert.equal(rule.kind, 'Go 博客 / CMS')
    assert.equal(technology.confidence, '高')
    assert.equal(technology.url, 'https://github.com/anzhiyu-c/anheyu-app')
  }
})

test('AnHeYu DOM rules survive page resource pruning on hashed Next.js and Vite assets', async () => {
  const { selectPageDetectorRules } = await loadTsModule('src/background/page-rule-filter.ts')
  for (const [script, selector] of [
    ['https://example.com/_next/static/chunks/0sf-5xgrmq.op.js', nextLayoutSelector],
    ['https://example.com/assets/index-BNwX2P7a.js', legacyLayoutSelector]
  ]) {
    const selected = selectPageDetectorRules(rules, { text: script.toLowerCase(), href: 'https://example.com/' })
    assert.ok(findAnHeYu(await runPageDetector(selected, { scripts: [script], selectors: [selector] })))
  }
})

test('AnHeYu names, project links, shared Hexo theme variables and generic app layouts do not imply AnHeYu', async () => {
  for (const fixture of [
    { html: '<p>AnHeYu 安和鱼 anheyu-custom-css data-anheyu-custom-head</p>' },
    { html: '<a href="https://github.com/anzhiyu-c/anheyu-app">AnHeYu source</a><a href="https://blog.anheyu.com">Friend blog</a>' },
    { html: '<pre>&lt;style id="anheyu-custom-css"&gt;body{}&lt;/style&gt;</pre>' },
    { html: '<style>:root{--anzhiyu-theme:blue;--anzhiyu-main:red}</style>', globals: ['anzhiyu'], classes: ['frontend-layout'] },
    { scripts: ['https://example.com/_next/static/chunks/0sf-5xgrmq.op.js'], globals: ['__next_f'] },
    { scripts: ['https://example.com/assets/index-BNwX2P7a.js'], globals: ['Vue'] },
    { html: '<div id="frontend-layout"><main id="frontend-main"></main></div>', selectors: ['#frontend-layout', '#frontend-main'] },
    { href: 'https://blog.anheyu.com/', html: '<p>Coming soon</p>' }
  ]) {
    assert.equal(findAnHeYu(await runPageDetector(rules, fixture)), undefined, JSON.stringify(fixture))
  }
})
