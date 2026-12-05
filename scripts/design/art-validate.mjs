/**
 * 独立装饰风格库（art-styles）构建期校验。
 *
 * 与 token 风格完全不同：装饰风格只描述纹理/构图/构件，不产生变量。
 * 因此这里校验的是「作用域、类与 CSS 一一对应、只用变量、无外链/脚本/hex」。
 *
 * 纯函数：由 build-design.mjs 调用，错误汇总后统一中断构建。
 */

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const CLASS_RE = /^ts-as-([a-z0-9]+(?:-[a-z0-9]+)*?)__?[a-z0-9-]*$/ // 允许 ts-as-<id>-* 与 ts-as-<id>__*
const CSS_VAR = /var\(\s*(--[A-Za-z0-9-]+)/g
const LOCAL_VAR_DEF = /(?:^|[;{\s])(--as-[A-Za-z0-9-]+)\s*:/g
const DEFINE_VAR = /(?:^|[;{\s])(--[A-Za-z0-9-]+)\s*:/g
const TS_VAR_USE = /var\(\s*(--ts-[A-Za-z0-9-]+)/g

/** 去掉选择器前的作用域限定，判断剩余选择器是否都带作用域。 */
const SCOPE_PREFIX = /^:where\(\[data-ts-as-[a-z0-9-]+\],\s*\[data-ts-as-project="[a-z0-9-]+"\]\)/

/** 解析 CSS 里所有顶层与嵌套的选择器（大括号前的片段）。 */
function selectors(css) {
  const out = []
  let depth = 0
  let start = 0
  let quote = ''
  let paren = 0
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (quote) {
      if (ch === quote && css[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '(') paren++
    else if (ch === ')') paren = Math.max(0, paren - 1)
    else if (ch === '{' && paren === 0) {
      out.push(css.slice(start, i).trim())
      depth++
    } else if (ch === '}' && paren === 0) {
      depth = Math.max(0, depth - 1)
      if (depth === 0) start = i + 1
    }
  }
  return out
}

/** 把选择器列表按逗号拆开（忽略括号与引号里的逗号）。 */
function selectorList(text) {
  const parts = []
  let current = ''
  let quote = ''
  let paren = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      current += ch
      if (ch === quote && text[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === '(') paren++
    if (ch === ')') paren = Math.max(0, paren - 1)
    if (ch === ',' && paren === 0) {
      parts.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

export function artClassNames(artDoc) {
  const out = new Set()
  for (const style of artDoc?.artStyles ?? []) {
    for (const className of style.classes ?? []) out.add(className)
  }
  return out
}

/**
 * 校验 index.json 与各 CSS。
 * @param {object} artDoc design-systems/art-styles/index.json
 * @param {Record<string,string>} cssById 每个 id 对应的 CSS 文本
 * @param {{ vars: string[] }} manifest 代表 token 风格的 manifest（校验 --ts-* 变量）
 * @param {string[]} errors
 */
export function validateArtStyles(artDoc, cssById, manifest, errors) {
  if (artDoc?.schemaVersion !== 1) errors.push('art-styles/index.json schemaVersion 必须是 1')
  if (!artDoc?.notice) errors.push('art-styles/index.json 缺少 notice')
  const styles = Array.isArray(artDoc?.artStyles) ? artDoc.artStyles : []
  if (styles.length === 0) errors.push('装饰风格库至少需要一套风格')

  const ids = new Set()
  const rootAttrs = new Set()
  const allClasses = new Set()
  for (const style of styles) {
    const id = style?.id
    if (!ID_RE.test(String(id ?? ''))) {
      errors.push(`装饰风格 id 不合法：${id}`)
      continue
    }
    if (ids.has(id)) errors.push(`装饰风格 id 重复：${id}`)
    ids.add(id)
    if (!style.name || !style.tagline || !style.description) errors.push(`装饰风格 ${id} 缺少 name/tagline/description`)
    if (style.rootAttr !== `data-ts-as-${id}`) errors.push(`装饰风格 ${id} 的 rootAttr 必须是 data-ts-as-${id}：${style.rootAttr}`)
    if (rootAttrs.has(style.rootAttr)) errors.push(`装饰风格 rootAttr 重复：${style.rootAttr}`)
    rootAttrs.add(style.rootAttr)
    const css = cssById[id]
    if (typeof css !== 'string') {
      errors.push(`装饰风格 ${id} 缺少 CSS 文件 art-styles/${id}.css`)
      continue
    }
    if (!Array.isArray(style.classes) || style.classes.length === 0) {
      errors.push(`装饰风格 ${id} 缺少 classes`)
      continue
    }

    // 1) 类必须 ts-as-<id>-* 前缀，唯一，且在 CSS 中有定义。
    const defined = new Set([...css.matchAll(/\.(ts-as-[A-Za-z0-9_-]+)/g)].map((m) => m[1]))
    for (const className of style.classes) {
      if (!className.startsWith(`ts-as-${id}-`) && !className.startsWith(`ts-as-${id}__`)) {
        errors.push(`装饰风格 ${id} 的类必须以 ts-as-${id}- 开头：${className}`)
      }
      if (allClasses.has(className)) errors.push(`装饰类名重复：${className}`)
      allClasses.add(className)
      if (!defined.has(className)) errors.push(`装饰类在 art-styles/${id}.css 中没有定义：.${className}`)
      if (!CLASS_RE.test(className) && !className.startsWith(`ts-as-${id}-`)) errors.push(`装饰类名不合法：${className}`)
    }
    // 2) CSS 里出现的 ts-as-* 类必须全部登记。
    for (const className of defined) {
      if (!style.classes.includes(className)) errors.push(`art-styles/${id}.css 使用了未登记的装饰类：${className}`)
    }

    // 3) 每个选择器都必须带作用域前缀（防止装饰泄漏到其它页面/项目）。
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
    for (const selectorText of selectors(withoutComments)) {
      for (const selector of selectorList(selectorText)) {
        if (!selector) continue
        if (!SCOPE_PREFIX.test(selector)) {
          errors.push(`art-styles/${id}.css 的选择器缺少作用域前缀：${selector.slice(0, 80)}`)
        }
      }
    }

    // 4) 变量：--ts-* 必须在代表风格 manifest 中；自定义属性只允许 --as-*。
    const knownVars = new Set(manifest?.vars ?? [])
    for (const match of css.matchAll(TS_VAR_USE)) {
      if (!knownVars.has(match[1])) errors.push(`art-styles/${id}.css 使用了未定义的 token：${match[1]}`)
    }
    for (const match of css.matchAll(DEFINE_VAR)) {
      if (!match[1].startsWith('--as-')) errors.push(`art-styles/${id}.css 只能定义 --as-* 局部变量：${match[1]}`)
    }
    for (const match of css.matchAll(CSS_VAR)) {
      if (!match[1].startsWith('--ts-') && !match[1].startsWith('--as-')) {
        errors.push(`art-styles/${id}.css 使用了非法变量：${match[1]}`)
      }
      if (match[1].startsWith('--as-') && !css.includes(`${match[1]}:`)) {
        errors.push(`art-styles/${id}.css 使用了未定义的局部变量：${match[1]}`)
      }
    }

    // 5) 禁止 hex 颜色、外链、url()、脚本与 @import。
    if (/#[0-9a-fA-F]{3,8}\b/.test(withoutComments)) errors.push(`art-styles/${id}.css 不得出现裸 hex 颜色`)
    if (/https?:\/\//.test(withoutComments)) errors.push(`art-styles/${id}.css 不得出现外链 URL`)
    if (/url\s*\(/i.test(withoutComments)) errors.push(`art-styles/${id}.css 不得使用 url()`)
    if (/@import/i.test(withoutComments)) errors.push(`art-styles/${id}.css 不得使用 @import`)
    if (/<script|javascript:/i.test(withoutComments)) errors.push(`art-styles/${id}.css 不得包含脚本`)
    if (/@keyframes|animation\s*:/i.test(withoutComments)) errors.push(`art-styles/${id}.css 不得包含动画（装饰风格是全静态的）`)
  }
  return { ids: [...ids], classes: [...allClasses] }
}
