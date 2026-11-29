/**
 * 渲染级反 AI slop 检查。
 *
 * 与 rules/registry 的源码规则互补：那里只能读 CSS 文本，这里读**渲染结果**
 * （computed style + 几何），因此能抓到源码里看不出来的组合，例如
 * 「标题上方的小字标签」这种依赖层级与间距的模式。
 *
 * 判据全部是相对量与结构条件，不使用绝对时间或机器相关的度量；
 * 采集与判定分离，判定是纯函数（可脱浏览器单测）。
 *
 * 精度优先：任何一条在 design-systems/prototypes 的合规原型上命中都视为回归。
 */

import type { Browser, Page } from 'puppeteer-core'
import type { SurfaceMode } from '../modes.js'

export type SlopSeverity = 'fail' | 'warn'

export interface SlopIssue {
  rule: string
  severity: SlopSeverity
  selector: string
  snippet: string
  message: string
  /** 修复线索，直接进交付闸门的失败清单。 */
  fix: string
}

export interface SlopReport {
  /** 参与检查的元素数。 */
  elements: number
  issues: SlopIssue[]
  counts: Record<SlopSeverity, number>
  byRule: Record<string, number>
  /** 未判定的项与原因（不能把「没检查」说成「通过」）。 */
  skipped: string[]
}

export interface SlopOptions {
  mode?: SurfaceMode | null
}

/** 采集上限：超过就停止检查并写进 skipped，避免大页面线性放大。 */
const MAX_ELEMENTS = 1500
const MAX_SURFACES = 800

const COLLECT_SCRIPT = `(() => {
  const out = { elements: 0, items: [], surfaces: [], headings: [], skipped: [] }
  const css = (el, prop) => getComputedStyle(el).getPropertyValue(prop).trim()
  const hidden = (el) => {
    let n = el
    while (n && n.nodeType === 1) {
      const s = getComputedStyle(n)
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return true
      n = n.parentElement
    }
    return false
  }
  const path = (el) => {
    const parts = []
    let n = el
    while (n && n.nodeType === 1 && parts.length < 5) {
      let s = n.tagName.toLowerCase()
      if (n.id) { s += '#' + n.id; parts.unshift(s); break }
      const cls = (n.getAttribute('class') || '').split(/\\s+/).filter(Boolean).slice(0, 2).join('.')
      if (cls) s += '.' + cls
      parts.unshift(s)
      n = n.parentElement
    }
    return parts.join(' > ')
  }
  const ownText = (el) => {
    let t = ''
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue || ''
    return t.replace(/\\s+/g, ' ').trim()
  }
  const rectOf = (el) => {
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }
  }
  const num = (value) => parseFloat(value) || 0
  /** border-radius 的最大 px 分量（50% 之类按元素短边折算）。 */
  const radiusOf = (el) => {
    const raw = css(el, 'border-top-left-radius') || css(el, 'border-radius')
    const parts = raw.split(/\\s+/).filter(Boolean)
    let max = 0
    for (const part of parts) {
      if (part.endsWith('%')) {
        const r = el.getBoundingClientRect()
        max = Math.max(max, (num(part) / 100) * Math.min(r.width, r.height))
      } else max = Math.max(max, num(part))
    }
    return Math.round(max)
  }
  const MAX = ${MAX_ELEMENTS}
  const body = document.body
  if (!body) return out
  const all = body.querySelectorAll('*')
  for (const el of all) {
    if (out.items.length >= MAX) { out.skipped.push('元素超过 ' + MAX + ' 个，只检查了前 ' + MAX + ' 个'); break }
    const tag = el.tagName.toLowerCase()
    if (['script', 'style', 'svg', 'path', 'head', 'meta', 'link', 'title', 'br', 'hr'].includes(tag)) continue
    if (hidden(el)) continue
    const rect = rectOf(el)
    if (rect.w <= 0 || rect.h <= 0) continue
    out.elements++
    const own = ownText(el)
    const headingMatch = /^h([1-6])$/.exec(tag)
    const item = {
      tag,
      selector: path(el),
      snippet: (el.outerHTML || '').slice(0, 140),
      text: own.slice(0, 80),
      textChars: own.length,
      rect,
      fontSize: num(css(el, 'font-size')),
      fontWeight: Number(css(el, 'font-weight')) || 400,
      letterSpacing: css(el, 'letter-spacing') === 'normal' ? 0 : num(css(el, 'letter-spacing')),
      textTransform: css(el, 'text-transform'),
      backgroundColor: css(el, 'background-color'),
      backgroundImage: css(el, 'background-image'),
      boxShadow: css(el, 'box-shadow'),
      radius: radiusOf(el),
      isHeading: !!headingMatch,
      headingLevel: headingMatch ? Number(headingMatch[1]) : 0,
      insideNav: !!el.closest('nav, header, [role="navigation"], [role="banner"]'),
      insideLabel: !!el.closest('label, legend, caption, figcaption'),
      childElementCount: el.childElementCount,
      parentSelector: el.parentElement ? path(el.parentElement) : '',
      textAlign: css(el, 'text-align'),
    }
    out.items.push(item)
    if (item.isHeading && own) out.headings.push({ level: item.headingLevel, rect, selector: item.selector, fontSize: item.fontSize })
    /* 大面积块：用于卡片 / 渐变面判定。 */
    const area = rect.w * rect.h
    if (area > 4000 && out.surfaces.length < ${MAX_SURFACES}) {
      out.surfaces.push({
        selector: item.selector,
        rect,
        area,
        backgroundColor: item.backgroundColor,
        backgroundImage: item.backgroundImage,
        boxShadow: item.boxShadow,
        radius: item.radius,
        textChars: item.textChars,
        tag,
      })
    }
  }
  out.viewport = { width: window.innerWidth, height: window.innerHeight }
  return out
})()`

export interface SlopRawItem {
  tag: string
  selector: string
  snippet: string
  text: string
  textChars: number
  rect: { x: number; y: number; w: number; h: number }
  fontSize: number
  fontWeight: number
  letterSpacing: number
  textTransform: string
  backgroundColor: string
  backgroundImage: string
  boxShadow: string
  radius: number
  isHeading: boolean
  headingLevel: number
  insideNav: boolean
  insideLabel: boolean
  childElementCount: number
  parentSelector: string
  textAlign: string
}

export interface SlopRawSurface {
  selector: string
  rect: { x: number; y: number; w: number; h: number }
  area: number
  backgroundColor: string
  backgroundImage: string
  boxShadow: string
  radius: number
  textChars: number
  tag: string
}

export interface SlopRawScan {
  elements: number
  items: SlopRawItem[]
  surfaces: SlopRawSurface[]
  headings: Array<{ level: number; rect: { x: number; y: number; w: number; h: number }; selector: string; fontSize: number }>
  skipped: string[]
  viewport?: { width: number; height: number }
}

const NONE_VALUES = new Set(['', 'none', 'normal', 'auto', 'transparent', 'rgba(0, 0, 0, 0)'])

/** 解析 rgb()/rgba() 颜色；失败返回 null。 */
export function parseColor(value: string): { r: number; g: number; b: number; a: number } | null {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i.exec(value.trim())
  if (!m) return null
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) }
}

/** 是否是中性灰（三通道最大差 < 12）。 */
export function isNeutral(color: { r: number; g: number; b: number }): boolean {
  return Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b) < 12
}

/** 解析 box-shadow 里的第一层，取出偏移、模糊与颜色。 */
export function parseShadow(value: string): { offsetX: number; offsetY: number; blur: number; color: { r: number; g: number; b: number; a: number } | null } | null {
  if (!value || NONE_VALUES.has(value.trim())) return null
  const first = value.split(/,(?![^(]*\))/)[0]?.trim()
  if (!first) return null
  const colorMatch = /(rgba?\([^)]*\))/i.exec(first)
  const color = colorMatch ? parseColor(colorMatch[1]!) : null
  const nums = (first.replace(/rgba?\([^)]*\)/gi, ' ').match(/-?[\d.]+px/g) ?? []).map((n) => parseFloat(n))
  if (nums.length < 2) return null
  return { offsetX: nums[0] ?? 0, offsetY: nums[1] ?? 0, blur: nums[2] ?? 0, color }
}

function xOverlapRatio(a: { x: number; w: number }, b: { x: number; w: number }): number {
  const left = Math.max(a.x, b.x)
  const right = Math.min(a.x + a.w, b.x + b.w)
  const overlap = Math.max(0, right - left)
  return overlap / Math.max(1, Math.min(a.w, b.w))
}

/** 纯判定：把渲染证据转成 slop 问题列表。 */
export function analyzeSlop(raw: SlopRawScan, options: SlopOptions = {}): SlopReport {
  const mode = options.mode ?? null
  const issues: SlopIssue[] = []
  const skipped: string[] = [...(raw.skipped ?? [])]
  const push = (rule: string, severity: SlopSeverity, item: { selector: string; snippet?: string }, message: string, fix: string): void => {
    issues.push({ rule, severity, selector: item.selector, snippet: item.snippet ?? '', message, fix })
  }

  /* 1) 标题上方的 eyebrow / kicker 小标签 —— 量表里唯一的硬禁令。 */
  for (const item of raw.items) {
    if (item.isHeading || item.textChars === 0 || item.textChars > 40) continue
    if (item.insideNav || item.insideLabel) continue
    if (item.childElementCount > 0) continue
    const below = raw.headings.filter((h) => h.level <= 3 && h.rect.y >= item.rect.y)
    const heading = below.sort((a, b) => a.rect.y - b.rect.y)[0]
    if (!heading) continue
    const gap = heading.rect.y - (item.rect.y + item.rect.h)
    if (gap < 0 || gap > 24) continue
    if (xOverlapRatio(item.rect, heading.rect) < 0.5) continue
    const tracking = item.fontSize > 0 ? item.letterSpacing / item.fontSize : 0
    const small = heading.fontSize > 0 && item.fontSize < heading.fontSize * 0.8
    const caps = item.textTransform === 'uppercase'
    if (tracking >= 0.05 || caps || small) {
      push(
        'eyebrow-above-heading',
        'fail',
        item,
        `标题上方出现了 eyebrow / kicker 小标签「${item.text.slice(0, 20)}」；量表里这是唯一硬禁令，任何简报都换不回来。`,
        '删掉这个小标签，让标题自己承担层级；若确有分类信息，改用面包屑或标题内的从句',
      )
    }
  }

  /* 2) 零偏移彩色光晕 —— 装饰性 glow。 */
  for (const item of raw.items) {
    const shadow = parseShadow(item.boxShadow)
    if (!shadow || !shadow.color) continue
    if (shadow.offsetX !== 0 || shadow.offsetY !== 0) continue
    if (shadow.blur < 20) continue
    if (shadow.color.a < 0.25) continue
    if (isNeutral(shadow.color)) continue
    push(
      'colored-glow',
      'warn',
      item,
      `零偏移的彩色光晕（blur ${shadow.blur}px，alpha ${shadow.color.a}）；这是装饰，不是层级。`,
      '换成带偏移与柔和模糊的中性阴影，或直接去掉',
    )
  }

  /* 3) 大面积渐变面 —— 没有文字承载的大块渐变通常只是「氛围装饰」。 */
  const viewportArea = raw.viewport ? raw.viewport.width * raw.viewport.height : 1440 * 900
  for (const surface of raw.surfaces) {
    if (!/gradient\(/i.test(surface.backgroundImage)) continue
    if (surface.textChars > 0) continue
    if (surface.area < viewportArea * 0.15) continue
    push(
      'large-gradient-surface',
      'warn',
      surface,
      '大面积纯装饰渐变（占视口 15% 以上且没有文字）；渐变在承担视觉重量却没有信息。',
      '让渐变承载内容（图表、图像），或改成纯色并靠排版建立层级',
    )
  }

  /* 4) 同质卡片墙 —— 同圆角 + 同阴影 + 同底色的重复卡片。 */
  const cards = raw.surfaces.filter((s) => s.area > 8000 && s.radius >= 8 && !NONE_VALUES.has(s.boxShadow.trim()) && s.backgroundColor)
  const cardKey = (s: SlopRawSurface): string => `${s.radius}|${s.boxShadow}|${s.backgroundColor}`
  const cardTally = new Map<string, SlopRawSurface[]>()
  for (const card of cards) {
    const key = cardKey(card)
    const list = cardTally.get(key)
    if (list) list.push(card)
    else cardTally.set(key, [card])
  }
  for (const [, list] of cardTally) {
    if (list.length < 6) continue
    push(
      'uniform-card-chrome',
      'warn',
      list[0]!,
      `${list.length} 个卡片共用同一套圆角 ${list[0]!.radius}px、阴影与底色；同尺寸卡片网格是最典型的模板骨架。`,
      '按信息重要性区分卡片（去掉部分容器、改变分组或密度），而不是所有内容都装进同一个盒子',
    )
    break
  }

  /* 5) 药丸标签堆叠 —— 同父下大量全圆角短标签。 */
  const pillsByParent = new Map<string, SlopRawItem[]>()
  for (const item of raw.items) {
    if (item.radius < 999) continue
    if (item.textChars === 0 || item.textChars > 12) continue
    const list = pillsByParent.get(item.parentSelector)
    if (list) list.push(item)
    else pillsByParent.set(item.parentSelector, [item])
  }
  for (const [, list] of pillsByParent) {
    if (list.length < 4) continue
    push(
      'pill-spam',
      'warn',
      list[0]!,
      `同一容器里堆了 ${list.length} 个全圆角短标签；药丸标签被当成通用装饰。`,
      '只保留真正需要「独立可移除」的标签，其余改成普通文本或分隔符',
    )
    break
  }

  /* 6) 卡中卡 —— 两级容器都用了大圆角。 */
  const bigRadiusSurfaces = raw.surfaces.filter((s) => s.radius >= 12 && s.area > 2000)
  for (const inner of bigRadiusSurfaces) {
    const outer = bigRadiusSurfaces.find(
      (s) => s !== inner && s.area > inner.area && s.selector !== inner.selector &&
        inner.rect.x >= s.rect.x - 2 && inner.rect.y >= s.rect.y - 2 &&
        inner.rect.x + inner.rect.w <= s.rect.x + s.rect.w + 2 &&
        inner.rect.y + inner.rect.h <= s.rect.y + s.rect.h + 2,
    )
    if (!outer) continue
    push(
      'nested-card-radius',
      'warn',
      inner,
      `卡片套卡片，两层圆角都 ≥12px（内 ${inner.radius}px / 外 ${outer.radius}px）；嵌套圆角在视觉上会互相打架。`,
      '去掉内层容器，或让内层用直角/更小圆角与外层的曲率同心',
    )
    break
  }

  if (raw.elements === 0) skipped.push('页面没有可渲染元素，渲染级 slop 规则未判定')

  /* read / operate 页面里，装饰类模式降级为建议；eyebrow 是硬禁令，不降级。 */
  const downgrade = new Set(['large-gradient-surface', 'uniform-card-chrome', 'pill-spam', 'nested-card-radius', 'colored-glow'])
  const finalIssues = mode === 'read' || mode === 'operate'
    ? issues.map((issue) => (downgrade.has(issue.rule) ? { ...issue, severity: 'warn' as SlopSeverity } : issue))
    : issues

  const counts: Record<SlopSeverity, number> = { fail: 0, warn: 0 }
  const byRule: Record<string, number> = {}
  for (const issue of finalIssues) {
    counts[issue.severity]++
    byRule[issue.rule] = (byRule[issue.rule] ?? 0) + 1
  }
  return { elements: raw.elements, issues: finalIssues, counts, byRule, skipped: [...new Set(skipped)] }
}

/** 在真实页面上跑渲染级 slop 检查。 */
export async function auditSlop(browser: Browser, url: string, options: SlopOptions = {}): Promise<SlopReport> {
  const page: Page = await browser.newPage()
  try {
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 })
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.waitForSelector('body', { timeout: 10000 })
    await new Promise((r) => setTimeout(r, 200))
    const raw = (await page.evaluate(COLLECT_SCRIPT)) as SlopRawScan
    return analyzeSlop(raw, options)
  } finally {
    await page.close().catch(() => {})
  }
}

/** 人类可读报告。 */
export function formatSlopReport(report: SlopReport, label: string): string {
  const lines = [
    `渲染级反 slop 检查：${label}`,
    `扫描 ${report.elements} 个元素 · fail ${report.counts.fail} / warn ${report.counts.warn}`,
  ]
  if (report.issues.length === 0) lines.push(report.elements === 0 ? '空扫描：0 个可渲染元素，不能视为通过。' : '未发现渲染级 slop 模式。')
  for (const issue of report.issues) {
    lines.push(`- [${issue.severity}] ${issue.rule} · ${issue.message}`)
    lines.push(`    选择器：${issue.selector}`)
    lines.push(`    修复：${issue.fix}`)
  }
  if (report.skipped.length) lines.push(`未判定 ${report.skipped.length} 项（不得当成通过）：${report.skipped.join('；')}`)
  return lines.join('\n')
}
