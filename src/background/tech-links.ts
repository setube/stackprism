import { normalizeTechName } from '@/utils/tech-name'

interface TechLinksData {
  links: Record<string, string>
  normalizedLinks: Map<string, string>
  assetSlugLinks: Map<string, string>
  assetNameLinks: Map<string, string>
  normalizedAssetNameLinks: Map<string, string>
}

let techLinksPromise: Promise<TechLinksData> | null = null

const buildNormalizedTechLinks = (links: Record<string, string>): Map<string, string> => {
  const normalized = new Map<string, string>()
  for (const [name, url] of Object.entries(links || {})) {
    normalized.set(normalizeTechName(name), url)
  }
  return normalized
}

// 仅从已有的官方目录链接建立别名，避免将不同 CMS 的同名目录关联到一起。
const buildAssetTechLinks = (links: Record<string, string>) => {
  const assetSlugLinks = new Map<string, string>()
  const assetNameLinks = new Map<string, string>()
  const normalizedAssetNameLinks = new Map<string, string>()
  for (const [name, url] of Object.entries(links || {})) {
    try {
      const parsed = new URL(url)
      if (!/^https?:$/.test(parsed.protocol)) continue
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
      const wordpress = host === 'wordpress.org' && parsed.pathname.match(/^\/(themes|plugins)\/([a-z0-9_-]+)\/?$/i)
      const drupal = host === 'drupal.org' && parsed.pathname.match(/^\/project\/([a-z0-9_-]+)\/?$/i)
      const labels = wordpress
        ? [wordpress[1].toLowerCase() === 'themes' ? 'WordPress 主题' : 'WordPress 插件']
        : drupal
          ? ['Drupal 主题', 'Drupal 模块']
          : []
      const slug = String(wordpress ? wordpress[2] : drupal ? drupal[1] : '').toLowerCase()
      for (const label of labels) {
        assetSlugLinks.set(`${label.toLowerCase()}::${slug}`, url)
        assetNameLinks.set(`${label.toLowerCase()}::${name}`, url)
        const nameKey = `${label.toLowerCase()}::${normalizeTechName(name)}`
        const previousUrl = normalizedAssetNameLinks.get(nameKey)
        // News Express 与 Newsexpress 等名称归一化后相同，只保留无歧义的别名。
        normalizedAssetNameLinks.set(nameKey, previousUrl === undefined || previousUrl === url ? url : '')
      }
    } catch {
      // 非 URL 的目录值不参与主题、插件别名匹配。
    }
  }
  return { assetSlugLinks, assetNameLinks, normalizedAssetNameLinks }
}

export const loadTechLinks = async (): Promise<TechLinksData> => {
  if (!techLinksPromise) {
    techLinksPromise = fetch(chrome.runtime.getURL('tech-links.json'))
      .then(response => {
        if (!response.ok) {
          throw new Error(`链接文件加载失败：${response.status}`)
        }
        return response.json()
      })
      .then(json => {
        const links = json?.links || {}
        return { links, normalizedLinks: buildNormalizedTechLinks(links), ...buildAssetTechLinks(links) }
      })
      .catch(error => {
        techLinksPromise = null
        throw error
      })
  }
  return techLinksPromise
}

export const getTechnologyUrl = async (name: string, settings: any = {}): Promise<string> => {
  if (/^疑似前端库:/i.test(String(name || '').trim())) {
    return ''
  }

  const customRule = (settings.customRules || []).find((rule: any) => normalizeTechName(rule.name) === normalizeTechName(name) && rule.url)
  if (customRule) {
    return customRule.url
  }

  const { links, normalizedLinks, assetSlugLinks, assetNameLinks, normalizedAssetNameLinks } = await loadTechLinks()
  const direct = links[name]
  if (direct) {
    return direct
  }

  const normalized = normalizeTechName(name)
  if (normalizedLinks.has(normalized)) {
    return normalizedLinks.get(normalized) || ''
  }

  const asset = String(name)
    .trim()
    .match(/^(WordPress 主题|WordPress 插件|Drupal 主题|Drupal 模块):\s*(.+)$/i)
  if (asset) {
    const scope = asset[1].toLowerCase()
    const value = asset[2].trim()
    return (
      assetSlugLinks.get(`${scope}::${value.toLowerCase()}`) ||
      assetNameLinks.get(`${scope}::${value}`) ||
      normalizedAssetNameLinks.get(`${scope}::${normalizeTechName(value)}`) ||
      ''
    )
  }

  const simplified = normalizeTechName(
    String(name)
      .replace(/\s+CDN$/i, '')
      .replace(/\s+Cloud CDN$/i, '')
      .replace(/\s*\/\s*.*$/, '')
      .replace(/\s*\([^)]*\)/g, '')
  )
  return normalizedLinks.get(simplified) || ''
}

export const attachTechnologyLinks = async (technologies: any[], settings: any) =>
  Promise.all(
    technologies.map(async tech => {
      const url = tech.url || (await getTechnologyUrl(tech.name, settings).catch(() => ''))
      return { ...tech, url }
    })
  )
