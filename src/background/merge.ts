import { canonicalizeTechnologyIdentity, canonicalizeTechnologyRecord, normalizeTechName } from '@/utils/tech-name'
import { safeDecodeURIComponent } from '@/utils/url'
import { cleanStringArray } from '@/utils/normalize-settings'

export const cleanWordPressThemeSlug = (value: unknown): string => {
  const decoded = safeDecodeURIComponent(String(value || ''))
    .replace(/\\/g, '/')
    .replace(/['")<>]/g, '')
    .trim()
  if (!decoded || decoded.includes('/') || decoded.length > 90) return ''
  return decoded
}

export const normalizeWordPressThemeSlug = (value: unknown): string => cleanWordPressThemeSlug(value).toLowerCase()

export const strongerConfidence = (a: string, b: string) => {
  const ranks: Record<string, number> = { 高: 3, 中: 2, 低: 1 }
  return (ranks[b] || 1) > (ranks[a] || 1) ? b : a
}

export const shortHeaderUrl = (raw: unknown): string => {
  try {
    const url = new URL(String(raw))
    return `${url.hostname}${url.pathname}`.slice(0, 120)
  } catch {
    return String(raw).slice(0, 120)
  }
}

const normalizeFrontendTechKey = (name: unknown): string =>
  String(name || '')
    .toLowerCase()
    .replace(/^疑似前端库:\s*/, '')
    .replace(/(?:\.js|js)$/i, '')
    .replace(/(?:[._-]pkgd)$/i, '')
    .replace(/[^a-z0-9一-龥]+/g, '')

export const normalizeDynamicFallbackTechName = (name: unknown): string => {
  const normalized = normalizeFrontendTechKey(String(name || '').replace(/\s+\([^()]+\)$/, ''))
  const aliases: Record<string, string> = {
    clipboardjs: 'clipboard',
    jquerycompat: 'jquery',
    imagesloadedjs: 'imagesloaded',
    layerjs: 'layer',
    slickcarousel: 'slick',
    twitterbootstrap: 'bootstrap',
    vuejs: 'vue'
  }
  return aliases[normalized] || normalized
}

export const isFrontendFallback = (item: any) => item?.category === '前端库' && /^疑似前端库:/i.test(String(item?.name || '').trim())

const frontendTechnologyCategories = new Set(['前端库', '前端框架', 'UI / CSS 框架'])
const frontendFallbackEvidencePattern = /^兜底识别：/
const phpRuntimeTechnologyNames = new Set(
  [
    'WordPress',
    'ThinkPHP',
    'Discuz!',
    'phpBB',
    'Drupal',
    'Joomla',
    'Typecho',
    'Z-BlogPHP',
    'Emlog',
    'Magento / Adobe Commerce',
    'OpenCart',
    'PrestaShop',
    'DedeCMS',
    'EmpireCMS',
    'PHPCMS',
    'PHPWind',
    'BBSXP',
    'HDWiki',
    'MediaWiki',
    'Laravel',
    'Laravel Livewire',
    'Symfony',
    'Yii',
    'CodeIgniter',
    'CakePHP',
    'Laminas / Zend Framework',
    'Zend Framework',
    'Swoole',
    'OpenSwoole',
    'FrankenPHP'
  ].map(normalizeTechName)
)

export const canonicalizeFrontendAliasTechnologies = (items: any[]) => {
  if (!Array.isArray(items) || !items.length) return []
  return items.map(item => canonicalizeTechnologyRecord(item))
}

export const isFrontendFallbackEvidence = (value: unknown): boolean => frontendFallbackEvidencePattern.test(String(value || '').trim())

const hasOnlyFrontendFallbackEvidence = (item: any) => {
  if (!frontendTechnologyCategories.has(item?.category)) return false
  const evidence = cleanStringArray(item?.evidence)
  return Boolean(evidence.length) && evidence.every(isFrontendFallbackEvidence)
}

export const cleanMergedTechnologyEvidence = (items: any[]) => {
  const evidence = cleanStringArray(items)
  if (!evidence.some(item => !isFrontendFallbackEvidence(item))) return evidence
  return evidence.filter(item => !isFrontendFallbackEvidence(item))
}

const isPhpRuntimeTechnology = (item: any) =>
  item?.category === '开发语言 / 运行时' && normalizeTechName(item?.name) === normalizeTechName('PHP')

const SPOOF_EVIDENCE_MARK = '响应头里同时出现多种不同主体身份字段'

const isSpoofTaintedTechnology = (item: any): boolean => {
  if (!item) return false
  if (item.confidence === '低') return true
  if (!Array.isArray(item.evidence)) return false
  return item.evidence.some((line: unknown) => typeof line === 'string' && line.includes(SPOOF_EVIDENCE_MARK))
}

const isPhpRuntimeSourceTechnology = (item: any) =>
  phpRuntimeTechnologyNames.has(normalizeTechName(item?.name)) && !isSpoofTaintedTechnology(item)

const phpRuntimeInferenceEvidence = (item: any) => {
  const name = String(item?.name || '').trim() || 'PHP 系技术'
  if (item?.category === '后端 / 服务器框架') {
    return `由 ${name} 后端框架推断 PHP 后端运行时`
  }
  if (item?.category === '网站程序' || item?.category === 'CMS / 电商平台') {
    return `由 ${name} 站点程序推断 PHP 后端运行时`
  }
  return `由 ${name} 技术线索推断 PHP 后端运行时`
}

export const inferRuntimeTechnologiesFromDetectedTechnologies = (items: any[]) => {
  if (!Array.isArray(items) || !items.length || items.some(isPhpRuntimeTechnology)) return items
  const source = items.find(isPhpRuntimeSourceTechnology)
  if (!source) return items
  return [
    ...items,
    {
      category: '开发语言 / 运行时',
      name: 'PHP',
      confidence: '中',
      evidence: [phpRuntimeInferenceEvidence(source)],
      source: '派生推断'
    }
  ]
}

const isWordPressThemeDirectoryFallbackEvidence = (evidenceText: string) =>
  /(?:资源或源码路径包含|动态资源路径包含)/i.test(evidenceText) && /\/wp-content\/themes\//i.test(evidenceText)

const extractWordPressStyleThemeSlug = (item: any) => {
  if (String(item?.category || '') !== '主题 / 模板') return ''
  const evidenceText = cleanStringArray(item?.evidence).join('\n')
  if (item?.source !== '主题样式表' && !/WordPress style\.css 主题头/i.test(evidenceText)) return ''
  const slug =
    item.themeSlug ||
    evidenceText.match(/目录:\s*([^，,\s]+)/)?.[1] ||
    evidenceText.match(/\/wp-content\/themes\/([^/?#"' <>)]+)\/style\.css/i)?.[1]
  return normalizeWordPressThemeSlug(slug)
}

const extractWordPressDirectoryThemeSlug = (item: any) => {
  if (String(item?.category || '') !== '主题 / 模板') return ''
  const nameMatch = String(item?.name || '').match(/^WordPress 主题:\s*(.+)$/i)
  if (!nameMatch) return ''
  if (extractWordPressStyleThemeSlug(item)) return ''

  const evidenceText = cleanStringArray(item?.evidence).join('\n')
  const nameSlug = normalizeWordPressThemeSlug(nameMatch[1])
  const evidenceSlug = normalizeWordPressThemeSlug(evidenceText.match(/\/wp-content\/themes\/([^/?#"' <>)]+)/i)?.[1])
  if (nameSlug && evidenceSlug && nameSlug !== evidenceSlug) return ''
  if (!isWordPressThemeDirectoryFallbackEvidence(evidenceText) && !evidenceSlug) return nameSlug
  return evidenceSlug || nameSlug
}

export const suppressFrontendFallbackDuplicates = (items: any[], additionalKnownItems: any[] = []) => {
  if (!Array.isArray(items) || !items.length) return []

  // 任何已识别的技术（包括 SaaS / 统计 / 第三方登录 / 支付 等非前端类目）都用来消重，
  // 比如 filestack.min.js 被 SaaS / Filestack 高置信识别后，动态监控兜底里「疑似前端库: filestack」就应该消失
  const knownNames = new Set(
    [...items, ...additionalKnownItems]
      .filter(item => !isFrontendFallback(item) && !hasOnlyFrontendFallbackEvidence(item))
      .map(item => normalizeDynamicFallbackTechName(item.name))
      .filter(Boolean)
  )
  if (!knownNames.size) return items

  return items.filter(item => {
    const normalized = normalizeDynamicFallbackTechName(item.name)
    if (!knownNames.has(normalized)) return true
    return !isFrontendFallback(item) && !hasOnlyFrontendFallbackEvidence(item)
  })
}

export const suppressDuplicateWebsiteProgramCategories = (items: any[]) => {
  if (!Array.isArray(items) || !items.length) return []

  const websiteProgramNames = new Set(
    items
      .filter(item => item?.category === '网站程序')
      .map(item => normalizeTechName(item.name))
      .filter(Boolean)
  )
  if (!websiteProgramNames.size) return items

  return items.filter(item => item?.category !== 'CMS / 电商平台' || !websiteProgramNames.has(normalizeTechName(item.name)))
}

export const suppressWordPressThemeDirectoryFallbacks = (items: any[]) => {
  if (!Array.isArray(items) || !items.length) return []

  const styleHeaderSlugs = new Set(items.map(extractWordPressStyleThemeSlug).filter(Boolean))
  if (!styleHeaderSlugs.size) return items

  return items.filter(item => {
    const directorySlug = extractWordPressDirectoryThemeSlug(item)
    return !directorySlug || !styleHeaderSlugs.has(directorySlug)
  })
}

// 按 semver 数字段比较版本号(避免 "3.10.0" 字典序 < "3.9.0" 的坑)
const compareSemver = (a: string, b: string): number => {
  const parse = (s: string) =>
    String(s || '')
      .split('.')
      .map(x => parseInt(x, 10) || 0)
  const aa = parse(a)
  const bb = parse(b)
  const len = Math.max(aa.length, bb.length)
  for (let i = 0; i < len; i++) {
    const av = aa[i] || 0
    const bv = bb[i] || 0
    if (av !== bv) return av - bv
  }
  return 0
}

export const mergeTechnologyRecords = (items: any[]) => {
  const map = new Map<string, any>()
  const normalizedItems = suppressDuplicateWebsiteProgramCategories(
    suppressWordPressThemeDirectoryFallbacks(canonicalizeFrontendAliasTechnologies(suppressFrontendFallbackDuplicates(items)))
  )
  for (const item of inferRuntimeTechnologiesFromDetectedTechnologies(normalizedItems)) {
    const identity = canonicalizeTechnologyIdentity(item?.name, item?.category)
    const normalizedItem = canonicalizeTechnologyRecord(item)
    const key = identity.key.toLowerCase()
    const current = map.get(key) || { ...normalizedItem, evidence: [] }
    const itemSources = [...(Array.isArray(normalizedItem.sources) ? normalizedItem.sources : []), normalizedItem.source].filter(
      (source): source is string => typeof source === 'string' && Boolean(source)
    )
    if (itemSources.length) {
      current.sources = [...new Set([...(Array.isArray(current.sources) ? current.sources : []), ...itemSources])]
    }
    if (!current.url && normalizedItem.url) {
      current.url = normalizedItem.url
    }
    // 多次扫描合并:取数值更大的版本号(按 semver 比较)
    if (normalizedItem.version && (!current.version || compareSemver(normalizedItem.version, current.version) > 0)) {
      current.version = normalizedItem.version
    }
    for (const evidence of normalizedItem.evidence || []) {
      if (!current.evidence.includes(evidence)) {
        current.evidence.push(evidence)
      }
    }
    current.confidence = strongerConfidence(current.confidence, normalizedItem.confidence)
    map.set(key, current)
  }
  return [...map.values()].map(item => ({
    ...item,
    evidence: cleanMergedTechnologyEvidence(item.evidence)
  }))
}
