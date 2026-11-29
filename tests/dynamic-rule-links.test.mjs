import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDynamicSnapshot, loadDynamicSnapshotDetector } from './helpers/rule-harness.mjs'

test('动态主题和插件匹配保留规则声明的项目链接', async () => {
  const detect = await loadDynamicSnapshotDetector()
  const technologies = detect(
    createDynamicSnapshot({
      scripts: ['https://example.com/wp-content/plugins/example-plugin/assets/app.js'],
      stylesheets: ['https://example.com/themes/contrib/example-theme/style.css']
    }),
    {
      websitePrograms: [
        {
          name: 'Example Plugin',
          category: '网站源码线索',
          patterns: ['/wp-content/plugins/example-plugin/'],
          resourceOnly: true,
          url: 'https://plugin.example.com/project-name'
        }
      ],
      cmsThemes: [
        {
          name: 'Example Theme',
          patterns: ['/themes/contrib/example-theme/'],
          resourceOnly: true,
          url: 'https://theme.example.com/project-name'
        }
      ]
    }
  )
  assert.equal(technologies.find(tech => tech.name === 'Example Plugin')?.url, 'https://plugin.example.com/project-name')
  assert.equal(technologies.find(tech => tech.name === 'Example Theme')?.url, 'https://theme.example.com/project-name')
})

test('动态 CDN 快速匹配同样保留项目链接', async () => {
  const detect = await loadDynamicSnapshotDetector()
  const frontendExtra = Array.from({ length: 1000 }, (_, index) => ({
    name: `Example Library ${index}`,
    category: '前端库',
    patterns: [`cdn.jsdelivr.net/npm/example-library-${index}/`],
    resourceOnly: true,
    resourceHints: ['cdn.jsdelivr.net/npm/'],
    url: `https://library.example.com/project-${index}`
  }))
  const technologies = detect(createDynamicSnapshot({ scripts: ['https://cdn.jsdelivr.net/npm/example-library-42/index.js'] }), {
    frontendExtra
  })
  const library = technologies.find(tech => tech.name === 'Example Library 42')
  assert.ok(library)
  assert.match(library.evidence[0], /资源 URL 匹配/)
  assert.equal(library.url, 'https://library.example.com/project-42')
})

test('动态匹配不为缺少链接的规则猜测项目地址', async () => {
  const detect = await loadDynamicSnapshotDetector()
  const technologies = detect(createDynamicSnapshot({ stylesheets: ['https://example.com/usr/themes/private-theme/style.css'] }), {
    cmsThemes: [{ name: 'Private Theme', patterns: ['/usr/themes/private-theme/'], resourceOnly: true }]
  })
  const theme = technologies.find(tech => tech.name === 'Private Theme')
  assert.ok(theme)
  assert.equal(theme.url, undefined)
})
