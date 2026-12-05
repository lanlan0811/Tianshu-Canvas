/**
 * 独立装饰风格库运行时：读取 dist/design/art-styles/，检测页面/项目标记，幂等注入。
 *
 * 与 token 风格（design.ts）的关系：
 *  - 装饰风格**依赖** token 风格：它只写纹理/构图/构件，颜色全部来自 --ts-* 变量；
 *    未锁定 token 风格时变量会悬空，因此不注入（同一守卫在调用点与本模块各有一处）。
 *  - 注入块独立（tianshu-art），与 ds 块互不覆盖；导出时保留（与页面同貌）。
 *
 * 标记：
 *  - 页面级 data-ts-as-<id>（任意元素，每页最多一种）；
 *  - 项目级 data-ts-as-project="<id>"（只加在 <html>，由工具写入）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { designDir } from './design.js'

export interface ArtStyleSummary {
  id: string
  name: string
  tagline: string
  description: string
  rootAttr: string
  classes: string[]
  swatches: string[]
}

export interface ArtCatalog {
  schemaVersion: 1
  notice: string
  artStyles: ArtStyleSummary[]
}

const ART_DIR = (): string => join(designDir(), 'art-styles')
const BLOCK_START = '<!--tianshu-art:start'
const BLOCK_END = '<!--tianshu-art:end-->'
const START_RE = /\n?<!--tianshu-art:start[^>]*-->[\s\S]*?<!--tianshu-art:end-->\n?/g

let catalogCache: ArtCatalog | null = null

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T
}

/** 只读装饰风格清单；产物缺失时抛错（调用方决定如何提示）。 */
export function loadArtCatalog(): ArtCatalog {
  if (catalogCache) return catalogCache
  const file = join(ART_DIR(), 'index.json')
  if (!existsSync(file)) {
    throw new Error('装饰风格库构建产物缺失（dist/design/art-styles/index.json），请先运行 npm run build。')
  }
  catalogCache = readJson<ArtCatalog>(file)
  return catalogCache
}

/** 用于生成参数清单：读不到产物时返回空数组，绝不抛错。 */
export function artStyleIds(): string[] {
  try {
    return loadArtCatalog().artStyles.map((s) => s.id)
  } catch {
    return []
  }
}

export function artStyleExists(id: unknown): id is string {
  return typeof id === 'string' && artStyleIds().includes(id)
}

export function artStyleSummary(id: string): ArtStyleSummary | null {
  try {
    return loadArtCatalog().artStyles.find((s) => s.id === id) ?? null
  } catch {
    return null
  }
}

/** 读某套装饰风格的 CSS；未知 id 返回 null。 */
export function readArtCss(id: string): string | null {
  if (!artStyleExists(id)) return null
  const file = join(ART_DIR(), `${id}.css`)
  if (!existsSync(file)) return null
  return readFileSync(file, 'utf8')
}

/** 全部装饰类（供 lint/审计把 ts-as-* 计入合法类）。 */
export function artClassList(): string[] {
  try {
    return loadArtCatalog().artStyles.flatMap((s) => s.classes)
  } catch {
    return []
  }
}

/** 扫描页面级标记（排除项目级 data-ts-as-project）。返回出现过的 id 顺序去重。 */
export function detectArtMarkers(html: string): string[] {
  const out: string[] = []
  for (const match of html.matchAll(/\bdata-ts-as-(?!project\b)([a-z0-9-]+)\b/g)) {
    const id = match[1]!
    if (!out.includes(id)) out.push(id)
  }
  return out
}

/** 去掉所有已注入块（幂等注入前先剥离）。 */
export function stripArt(html: string): string {
  return html.replace(START_RE, '')
}

/** 去掉页面级装饰标记（只用于解锁：让页面回到完全没有装饰的状态）。 */
export function stripArtMarkers(html: string): string {
  return html.replace(/\s+\bdata-ts-as-(?!project\b)[a-z0-9-]+\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g, '')
}

function escapeStyleText(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style')
}

/** 在 <html ...> 上设置/移除项目级标记；没有 <html> 时不强行制造。 */
function setProjectMarker(html: string, id: string | null): string {
  const match = /<html\b([^>]*)>/i.exec(html)
  if (!match) return html
  const attrs = match[1]!
  const cleaned = attrs.replace(/\s*data-ts-as-project\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
  const next = id ? `${cleaned} data-ts-as-project="${id}"` : cleaned
  const tag = `<html${next}>`
  return html.slice(0, match.index) + tag + html.slice(match.index + match[0].length)
}

/**
 * 注入装饰风格（幂等）。
 *
 * 规则：
 *  - `styleId === null`（未锁定 token 风格）时不注入，并剥离旧块 —— 变量会悬空；
 *  - 注入内容 = 项目级 id + 页面级标记（去重、保持目录顺序）；
 *  - 项目级 id 会写到 <html data-ts-as-project>，解锁时移除残留属性；
 *  - 页面级标记原样保留（它是作者的选择，工具只负责注入 CSS，不删标记）。
 */
export function injectArtStyle(html: string, projectArtId: string | null, tokenStyleId: string | null): string {
  // 先归一化项目级属性：它与项目状态必须一致，否则页面会在解锁后继续带着旧装饰。
  let out = stripArt(html)
  out = setProjectMarker(out, projectArtId)
  if (tokenStyleId === null) return out

  const ids: string[] = []
  if (projectArtId && artStyleExists(projectArtId)) ids.push(projectArtId)
  for (const id of detectArtMarkers(out)) {
    if (artStyleExists(id) && !ids.includes(id)) ids.push(id)
  }
  if (ids.length === 0) return out

  const css = ids.map((id) => readArtCss(id) ?? '').filter(Boolean).join('\n')
  if (!css) return out

  const block =
    `${BLOCK_START} art=${ids.join(',')} project=${projectArtId ?? 'none'}-->\n` +
    `<style id="tianshu-art" data-tianshu-ds="art">${escapeStyleText(css)}</style>\n` +
    `${BLOCK_END}\n`

  const head = /<\/head\s*>/i.exec(out)
  if (head) return out.slice(0, head.index) + '\n' + block + out.slice(head.index)
  const htmlTag = /<html\b[^>]*>/i.exec(out)
  if (htmlTag) {
    const at = htmlTag.index + htmlTag[0].length
    return out.slice(0, at) + '\n' + block + out.slice(at)
  }
  // 无 <html> 的片段页（画布接受 body 片段）：即便不带作用域根，也照样带上样式，
  // 让画布预览与导出站一致；作用域选择器在这种情况下只作用于带 data-ts-as-* 的元素。
  return block + out
}
