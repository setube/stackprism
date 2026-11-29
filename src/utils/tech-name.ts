export const normalizeTechName = (name: unknown): string =>
  String(name ?? '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\+/g, 'plus')
    .replace(/[^a-z0-9一-龥]+/g, '')

const FRONTEND_TECHNOLOGY_CATEGORIES = new Set(['前端库', '前端框架', 'UI / CSS 框架'])

const normalizeFrontendTechnologyKey = (name: unknown): string =>
  String(name || '')
    .trim()
    .replace(/^疑似前端库:\s*/i, '')
    .replace(/(?:\.js|js)$/i, '')
    .replace(/(?:[._-]pkgd)$/i, '')
    .replace(/[^a-z0-9一-龥]+/gi, '')
    .toLowerCase()

export type CanonicalTechnologyIdentity = {
  name: string
  category?: string
  key: string
  url?: string
}

// Only aliases with one confirmed project identity belong here. Similar names
// such as Angular/AngularJS, Sortable/SortableJS, and vendor-specific packages
// intentionally have no entry.
const FRONTEND_TECHNOLOGY_ALIASES: Record<string, { name: string; category: string; url?: string }> = {
  angular: { name: 'Angular', category: '前端框架' },
  bootstrap: { name: 'Bootstrap', category: 'UI / CSS 框架' },
  blueprintjscore: { name: 'Blueprint', category: 'UI / CSS 框架', url: 'https://blueprintjs.com' },
  jquery: { name: 'jQuery', category: '前端框架' },
  jquerycompat: { name: 'jQuery', category: '前端框架' },
  layer: { name: 'Layer.js', category: '前端库', url: 'https://layer.layui.com' },
  layerjs: { name: 'Layer.js', category: '前端库', url: 'https://layer.layui.com' },
  preact: { name: 'Preact', category: '前端框架' },
  react: { name: 'React', category: '前端框架' },
  svelte: { name: 'Svelte', category: '前端框架' },
  twitterbootstrap: { name: 'Bootstrap', category: 'UI / CSS 框架' },
  vue: { name: 'Vue', category: '前端框架' },
  vuejs: { name: 'Vue', category: '前端框架' }
}

export const canonicalizeTechnologyIdentity = (name: unknown, category?: unknown): CanonicalTechnologyIdentity => {
  const originalName = String(name || '').trim()
  const originalCategory = String(category || '').trim()
  const key = normalizeFrontendTechnologyKey(originalName)
  // Palantir Blueprint and the unrelated avinoamr `blueprint` package differ
  // only by catalog casing; preserve that reviewed distinction.
  if (originalCategory === '前端库' && originalName === 'Blueprint') {
    return { name: originalName, category: originalCategory, key: `${originalCategory}::blueprintjs` }
  }
  // AngularJS's angular.js bundle is a separate project from modern Angular.
  // Keep the package spelling intact instead of letting the `.js` normalizer
  // turn it into the modern `angular` alias.
  if (FRONTEND_TECHNOLOGY_CATEGORIES.has(originalCategory) && !/^angular\.js$/i.test(originalName)) {
    const alias = FRONTEND_TECHNOLOGY_ALIASES[key]
    if (alias) return { ...alias, key: `${alias.category}::${normalizeTechName(alias.name)}` }
  }
  return {
    name: originalName,
    ...(originalCategory ? { category: originalCategory } : {}),
    key: `${originalCategory}::${normalizeTechName(originalName)}`
  }
}

export const canonicalizeTechnologyRecord = <T extends { name?: unknown; category?: unknown; url?: unknown }>(item: T): T => {
  const identity = canonicalizeTechnologyIdentity(item?.name, item?.category)
  if (
    identity.name === String(item?.name || '').trim() &&
    identity.category === String(item?.category || '').trim() &&
    (!identity.url || item.url)
  ) {
    return item
  }
  return {
    ...item,
    name: identity.name,
    category: identity.category || item.category,
    ...(identity.url && !item.url ? { url: identity.url } : {})
  }
}
