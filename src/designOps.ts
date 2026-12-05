/**
 * 项目级设计风格操作：锁定、切换、解绑。
 *
 * 切换语义：只替换「可用的 token 与组件实现」，不会把页面里的裸 hex 改写成 var()。
 * 遵守技能写的页面自动换肤；自由发挥时期写的裸值保持不变，由 canvas_check_style 指出。
 * 解绑（free）不剥离旧样式块，避免页面突然失去样式；新页面不再注入。
 */
import { InvalidInputError } from './ids.js'
import { backfillNavigation } from './navigation.js'
import type { ResolvedStyle } from './design.js'
import { injectDesign, resolveDesignStyle, designStyleExists, designStyleSummary } from './design.js'
import { artStyleExists, artStyleSummary, injectArtStyle, stripArtMarkers } from './artStyles.js'
import {
  projectIssue,
  readPageHtml,
  readProject,
  writePageHtml,
  writeProject,
  type ProjectArtStyle,
  type ProjectDesign,
  withProjectTransaction,
  type ProjectTransaction,
} from './project.js'

export interface StyleChangeResult {
  styleId: string | null
  name: string | null
  pagesUpdated: number
  missingIcons: string[]
  scriptIcons: string[]
  warnings: string[]
}

export function currentStyleId(cwd: string, tx?: ProjectTransaction): string | null {
  return readProject(cwd, tx).design?.styleId ?? null
}

/** 当前项目锁定的装饰风格 id（未锁定为 null）。 */
export function currentArtStyleId(cwd: string, tx?: ProjectTransaction): string | null {
  return readProject(cwd, tx).artStyle?.id ?? null
}

export function applyProjectStyle(cwd: string, styleId: string | null, tx?: ProjectTransaction, preparedStyle?: ResolvedStyle): StyleChangeResult {
  if (!tx) return withProjectTransaction(cwd, (transaction) => applyProjectStyle(cwd, styleId, transaction, preparedStyle))
  if (styleId !== null && !preparedStyle && !designStyleExists(cwd, styleId)) {
    throw new InvalidInputError(`未知的设计风格：${styleId}。可用 canvas_style（action=list）查看可选风格。`)
  }
  // 与 setViewport 同策略：项目文件损坏时不做破坏性写入。
  if (projectIssue(cwd, tx)) {
    throw new InvalidInputError('project.json 已损坏或含无效条目，请先修复后再切换设计风格。')
  }

  const project = readProject(cwd, tx)
  if (styleId === null) {
    delete project.design
  } else {
    const design: ProjectDesign = { styleId, updatedAt: Date.now() }
    project.design = design
  }

  const missing = new Set<string>()
  const scriptIcons = new Set<string>()
  let pagesUpdated = 0
  const now = Date.now()
  // 解绑（styleId=null）不重写页面：已有样式块保留，避免页面突然失去样式。
  if (styleId !== null) {
    for (const node of project.nodes) {
      const html = readPageHtml(cwd, node.id, tx)
      if (html === null || html.trim() === '') continue
      const injected = injectDesign(html, styleId, cwd, preparedStyle)
      for (const name of injected.missingIcons) missing.add(name)
      for (const name of injected.scriptIcons) scriptIcons.add(name)
      if (injected.html === html) continue
      writePageHtml(cwd, node.id, injected.html, tx)
      node.htmlRev = Math.max(now, (node.htmlRev ?? 0) + 1)
      pagesUpdated++
    }
  } else if (project.artStyle) {
    // 解除 token 风格后装饰风格失去变量来源，必须一并解除并清理页面（含页面级标记）。
    delete project.artStyle
    for (const node of project.nodes) {
      const html = readPageHtml(cwd, node.id, tx)
      if (html === null || html.trim() === '') continue
      const cleaned = injectArtStyle(stripArtMarkers(html), null, null)
      if (cleaned === html) continue
      writePageHtml(cwd, node.id, cleaned, tx)
      node.htmlRev = Math.max(now, (node.htmlRev ?? 0) + 1)
      pagesUpdated++
    }
  }

  writeProject(cwd, project, tx)
  const navigation = backfillNavigation(cwd, tx)
  return {
    styleId,
    name: styleId === null ? null : (preparedStyle?.summary.name ?? designStyleSummary(cwd, styleId)?.name ?? styleId),
    pagesUpdated,
    missingIcons: [...missing],
    scriptIcons: [...scriptIcons],
    warnings: navigation.warnings,
  }
}

export interface ArtStyleChangeResult {
  artStyleId: string | null
  name: string | null
  pagesUpdated: number
  warnings: string[]
}

/**
 * 项目级装饰风格：锁定 / 解锁。
 *
 * 语义：
 *  - 装饰风格依赖 token 风格（颜色全部来自 --ts-* 变量）：未锁定 token 风格时拒绝锁定；
 *  - 锁定/解锁都会全量重写页面（注入或清理 tianshu-art 块与 <html data-ts-as-project>）；
 *  - 项目文件损坏时不做破坏性写入（与 applyProjectStyle 同策略）。
 */
export function applyProjectArtStyle(cwd: string, artStyleId: string | null, tx?: ProjectTransaction): ArtStyleChangeResult {
  if (!tx) return withProjectTransaction(cwd, (transaction) => applyProjectArtStyle(cwd, artStyleId, transaction))
  if (artStyleId !== null && !artStyleExists(artStyleId)) {
    throw new InvalidInputError(`未知的装饰风格：${artStyleId}。可用 canvas_style（action=art）查看可选装饰风格。`)
  }
  if (projectIssue(cwd, tx)) {
    throw new InvalidInputError('project.json 已损坏或含无效条目，请先修复后再切换装饰风格。')
  }
  const project = readProject(cwd, tx)
  if (artStyleId !== null) {
    const tokenStyleId = project.design?.styleId ?? null
    if (!tokenStyleId) {
      throw new InvalidInputError('装饰风格需要先锁定一套 token 风格：请先 canvas_style（action=set, style_id=<id>）锁定风格，再锁定装饰风格。')
    }
    const art: ProjectArtStyle = { id: artStyleId, updatedAt: Date.now() }
    project.artStyle = art
  } else {
    delete project.artStyle
  }

  const tokenStyleId = project.design?.styleId ?? null
  let pagesUpdated = 0
  const now = Date.now()
  for (const node of project.nodes) {
    const html = readPageHtml(cwd, node.id, tx)
    if (html === null || html.trim() === '') continue
    // 解锁时连页面级标记一起清掉，页面回到完全无装饰的状态；
    // 锁定/切换时页面级标记保留（那是作者的选择）。
    const base = artStyleId === null ? stripArtMarkers(html) : html
    const next = injectArtStyle(base, project.artStyle?.id ?? null, tokenStyleId)
    if (next === html) continue
    writePageHtml(cwd, node.id, next, tx)
    node.htmlRev = Math.max(now, (node.htmlRev ?? 0) + 1)
    pagesUpdated++
  }

  writeProject(cwd, project, tx)
  const navigation = backfillNavigation(cwd, tx)
  return {
    artStyleId,
    name: artStyleId === null ? null : (artStyleSummary(artStyleId)?.name ?? artStyleId),
    pagesUpdated,
    warnings: navigation.warnings,
  }
}

/** 取一份模板，组装成可直接交给 canvas_upsert_page 的完整 HTML。 */
export function templateDocument(cwd: string, styleId: string, templateId: string): { html: string; device: string; name: string } | null {
  const style = resolveDesignStyle(cwd, styleId)
  if (!style) return null
  const template = style.templates[templateId]
  if (!template) return null
  const html =
    '<!doctype html>\n<html lang="zh-CN">\n<head>\n  <meta charset="utf-8" />\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />\n' +
    `  <title>${template.name}</title>\n</head>\n<body>\n` +
    `${template.html.trim()}\n</body>\n</html>\n`
  return { html, device: template.device, name: template.name }
}

/** 取一个动效模式的骨架与用法说明（供 canvas_style action=motion）。 */
export function motionDocument(cwd: string, styleId: string, motionId: string): {
  name: string
  category: string
  requiresScript: boolean
  rootAttr: string
  trigger: string
  requiredStructure: string[]
  requiredAttrs: string[]
  api: string
  classes: string[]
  skeletonHtml: string
  reducedMotion: string
} | null {
  const style = resolveDesignStyle(cwd, styleId)
  if (!style) return null
  const entry = style.motions.catalog[motionId]
  if (!entry) return null
  return {
    name: entry.name,
    category: entry.category,
    requiresScript: entry.requiresScript,
    rootAttr: entry.rootAttr,
    trigger: entry.trigger ?? 'load',
    requiredStructure: entry.requiredStructure ?? [],
    requiredAttrs: entry.requiredAttrs ?? [],
    api: entry.api ?? '',
    classes: entry.classes ?? [],
    skeletonHtml: entry.skeletonHtml ?? '',
    reducedMotion: entry.reducedMotion,
  }
}

/** 取一个交互模式的骨架与用法说明（供 canvas_style action=interaction）。 */
export function interactionDocument(cwd: string, styleId: string, interactionId: string): {
  name: string
  category: string
  requiresScript: boolean
  rootAttr: string
  requiredStructure: string[]
  requiredAttrs: string[]
  api: string
  classes: string[]
  skeletonHtml: string
} | null {
  const style = resolveDesignStyle(cwd, styleId)
  if (!style) return null
  const entry = style.interactions.catalog[interactionId]
  if (!entry) return null
  return {
    name: entry.name,
    category: entry.category,
    requiresScript: entry.requiresScript,
    rootAttr: entry.rootAttr,
    requiredStructure: entry.requiredStructure ?? [],
    requiredAttrs: entry.requiredAttrs ?? [],
    api: entry.api ?? '',
    classes: entry.classes ?? [],
    skeletonHtml: entry.skeletonHtml ?? '',
  }
}
