import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { loadTsModule, repoRoot } from './helpers/rule-harness.mjs'

const { attachTechnologyLinks, getTechnologyUrl } = await loadTsModule('src/background/tech-links.ts')
const { augmentPageWithWordPressThemeStyles } = await loadTsModule('src/background/wordpress.ts')
const catalog = JSON.parse(readFileSync(path.join(repoRoot, 'public/tech-links.json'), 'utf8'))

test('主题和插件链接按 CMS 及扩展类型查找已有目录，不猜测未知项目地址', async () => {
  const previousFetch = globalThis.fetch
  const previousChrome = globalThis.chrome
  const requested = []
  globalThis.chrome = { runtime: { getURL: file => `chrome-extension://test/${file}` } }
  globalThis.fetch = async url => {
    requested.push(String(url))
    return Response.json(catalog)
  }
  try {
    for (const [name, expected] of [
      ['WordPress 插件: contact-form-7', catalog.links['Contact Form 7']],
      ['WordPress 插件: wordpress-seo', catalog.links['Yoast SEO']],
      ['WordPress 主题: twentytwentyfive', catalog.links['Twenty Twenty-Five']],
      ['WordPress 主题: Twenty Twenty-Five', catalog.links['Twenty Twenty-Five']],
      ['WordPress 主题: News Express', catalog.links['News Express']],
      ['WordPress 主题: Newsexpress', catalog.links.Newsexpress],
      ['WordPress 主题: Blog Paper', catalog.links['Blog Paper']],
      ['WORDPRESS 插件: CONTACT-FORM-7', catalog.links['Contact Form 7']],
      ['Drupal 主题: adc', catalog.links.Adc],
      ['Drupal 模块: views', catalog.links['Views (for Drupal 7)']]
    ]) {
      assert.ok(expected, `${name} 的目录链接缺失`)
      assert.equal(await getTechnologyUrl(name), expected, name)
    }
    for (const name of [
      'WordPress 主题: contact-form-7',
      'WordPress 插件: twentytwentyfive',
      'Typecho 插件: contact-form-7',
      'Drupal 模块: contact-form-7',
      'WordPress 主题: stackprism-private-theme',
      'WordPress 插件: stackprism-private-plugin',
      'WordPress 主题: NEWS EXPRESS',
      '疑似前端库: contact-form-7'
    ]) {
      assert.equal(await getTechnologyUrl(name), '', name)
    }
    assert.equal(
      await getTechnologyUrl('WordPress 插件: contact-form-7', {
        customRules: [{ name: 'WordPress 插件: contact-form-7', url: 'https://custom.example.com/plugin' }]
      }),
      'https://custom.example.com/plugin'
    )
    const [explicit] = await attachTechnologyLinks(
      [{ name: 'WordPress 插件: contact-form-7', url: 'https://plugin.example.com/project' }],
      {}
    )
    assert.equal(explicit.url, 'https://plugin.example.com/project')
    assert.deepEqual(requested, ['chrome-extension://test/tech-links.json'])
  } finally {
    globalThis.fetch = previousFetch
    globalThis.chrome = previousChrome
  }
})

test('WordPress 主题头名称和官网中的连字符经合并后保持完整', async () => {
  const previousFetch = globalThis.fetch
  globalThis.fetch = async () =>
    new Response(
      '/*\nTheme Name: My-Theme\nTheme URI: https://my-theme.example.com/theme-name\nAuthor URI: https://author.example.com\nVersion: 1.2.3\n*/',
      { headers: { 'content-type': 'text/css' } }
    )
  try {
    const page = await augmentPageWithWordPressThemeStyles({
      url: 'https://example.com/',
      resources: { stylesheets: ['https://example.com/wp-content/themes/my-theme/style.css'] },
      technologies: [{ category: '主题 / 模板', name: 'WordPress 主题: my-theme', confidence: '高', evidence: [] }]
    })
    assert.equal(page.technologies.length, 1)
    const [theme] = await attachTechnologyLinks(page.technologies, {})
    assert.equal(theme.name, 'WordPress 主题: My-Theme')
    assert.equal(theme.url, 'https://my-theme.example.com/theme-name')
    assert.ok(theme.evidence.includes('Theme URI: https://my-theme.example.com/theme-name'))
  } finally {
    globalThis.fetch = previousFetch
  }
})

test('WordPress 主题没有有效官网时依次使用作者链接或已知主题目录', async () => {
  const previousFetch = globalThis.fetch
  globalThis.fetch = async url =>
    new Response(
      String(url).includes('/author-fallback/')
        ? '/*\nTheme Name: Author-Fallback\nTheme URI: javascript:alert(1)\nAuthor URI: https://theme-author.example.com/my-work\n*/'
        : '/*\nTheme Name: Twenty Twenty-Five\n*/',
      { headers: { 'content-type': 'text/css' } }
    )
  try {
    for (const [slug, expected] of [
      ['author-fallback', 'https://theme-author.example.com/my-work'],
      ['twentytwentyfive', catalog.links['Twenty Twenty-Five']]
    ]) {
      const page = await augmentPageWithWordPressThemeStyles({
        url: 'https://fallback.example.com/',
        resources: { stylesheets: [`https://fallback.example.com/wp-content/themes/${slug}/style.css`] },
        technologies: []
      })
      const [theme] = await attachTechnologyLinks(page.technologies, {})
      assert.equal(theme.url, expected, slug)
    }
  } finally {
    globalThis.fetch = previousFetch
  }
})
