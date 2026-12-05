/**
 * 风格一致性检查（只报告，不阻塞写入）。
 *
 * 服务端没有 DOM，因此用「等长掩码 + 正则」做轻量解析：把脚本、注释、注入块、
 * url(...) 与 data: 值替换成等长空白，保证报告里的行号与原文件一致。
 *
 * 已知限制：font 简写里的字体族不检查；颜色只在声明的值里查，
 * 其中命名色只查 color/background/border 等颜色相关属性。
 */
import { findBlockedResources } from './resources.js'
import { resolveDesignStyle, type DesignManifest } from './design.js'
import { artClassList, detectArtMarkers } from './artStyles.js'
import { prototypeClasses } from './prototypes.js'
import type { SurfaceMode } from './modes.js'
import { getRule, ruleIds } from './rules/registry.js'
import { runSourceRules } from './rules/engine.js'
import { directiveUsed, isIgnored, parseIgnores } from './rules/ignores.js'
import {
  CLASS_ATTR_RE as CLASS_ATTR,
  COLOR_PROP,
  CSS_WORD,
  declarations,
  DATA_ICON,
  EMPTY_SVG,
  FONT_PROP,
  FUNC_COLOR,
  HEX_COLOR,
  lineIndex,
  lineOf,
  mask,
  NAMED_COLORS,
  pxValues,
  RADIUS_PROP,
  snippetAt,
  SPACING_PROPS,
  styleSegments,
  VAR_REF,
  maskUrls,
} from './cssParse.js'

export type LintRule = 'color' | 'font' | 'spacing' | 'radius' | 'icon' | 'component' | 'interaction' | 'motion' | 'art' | 'token' | 'resource'

export interface LintFinding {
  rule: string
  line: number
  message: string
  snippet: string
  /** 建议级（advisory）发现不阻塞交付；缺省为既定严重度。 */
  severity?: 'warning' | 'advisory'
  /** 编辑期提示档：immediate 才进 craftHint；deferred 留到交付前一次性报告。 */
  tier?: 'immediate' | 'deferred'
}

/** 检测器选项：原有风格规则与工艺规则（detector）可以分别开关。 */
export interface LintOptions {
  /** 是否运行工艺规则（slop / quality）；默认 true。 */
  detector?: boolean
  /** 是否运行原有风格一致性规则；默认 true。 */
  style?: boolean
  /** 只运行这些工艺规则 id（空或未提供表示全部）。 */
  rules?: string[]
  /** 本次运行额外忽略的规则 id。 */
  ignore?: string[]
  /** 页面模式；未提供时按无模式处理。 */
  mode?: SurfaceMode | null
  /**
   * 是否采信页面里的 `<!-- tianshu-lint-disable ... -->` 指令；默认 true。
   * 交付闸门传 false：豁免仍然计数（`suppressed`），但不会让发现消失。
   */
  respectIgnores?: boolean
}

export interface LintReport {
  styleId: string | null
  /** 风格名（用于报告标题）；由 lintHtml 解析后写入，避免格式化层再触磁盘。 */
  styleName?: string | null
  findings: LintFinding[]
  counts: Record<string, number>
  truncated: boolean
  total: number
  /** 页面指令挡下的发现数量（respectIgnores=false 时这些发现仍被报告）。 */
  suppressed: number
}

const MAX_FINDINGS = 40

const RULES: LintRule[] = ['color', 'font', 'spacing', 'radius', 'icon', 'component', 'interaction', 'motion', 'art', 'token', 'resource']

/**
 * 风格规则的编辑期档位。判据同 register 里的 RuleTier：
 * 只有「机械、无歧义、在编辑点就能改对」的才 immediate——
 * 资源被 CSP 拦截属于输出坏掉，其余都是设计系统漂移。
 */
const IMMEDIATE_STYLE_RULES = new Set<LintRule>([
  'resource', 'color', 'font', 'spacing', 'radius', 'icon', 'component', 'interaction', 'motion', 'art', 'token',
])

/** 装饰类全集：页面用到 ts-as-* 时用于合法性判断（读不到产物时为空集）。 */
const artClassSet = new Set(artClassList())

function nearest<T extends number>(values: T[], target: number): T[] {
  const sorted = [...values].sort((a, b) => Math.abs(a - target) - Math.abs(b - target))
  return sorted.slice(0, 2)
}

export function nearestTokenHint(kind: 'space' | 'radius', value: number, manifest: DesignManifest): string {
  const pool = kind === 'space' ? manifest.spacing : manifest.radius
  const close = nearest(pool, value)
  return close.map((v) => `--ts-${kind === 'space' ? 'space' : 'radius'}-${keyFor(pool, v, kind)}`).join(' / ')
}

function keyFor(pool: number[], value: number, kind: 'space' | 'radius'): string {
  const names = kind === 'radius'
    ? { 0: 'none', 4: 'sm', 6: 'sm', 8: 'md', 10: 'md', 12: 'lg', 14: 'lg', 16: 'xl', 18: 'xl', 20: 'xl', 9999: 'full' }
    : {}
  return names[value as keyof typeof names] ?? String(value)
}

/**
 * 检查一段页面 HTML。
 * styleId 为 null 时只检查资源引用（自由发挥模式）。
 *
 * `options.detector` 控制是否运行工艺规则（AI 套路 / 通用质量问题）；
 * 契约审计（audit/contract.ts）必须显式关掉它，否则符合度分数会被工艺发现污染。
 */
export function lintHtml(html: string, styleId: string | null, cwd?: string, options: LintOptions = {}): LintReport {
  const runStyle = options.style !== false
  const counts: Record<string, number> = Object.fromEntries(RULES.map((r) => [r, 0]))
  const findings: LintFinding[] = []
  const index = lineIndex(html)
  let suppressed = 0

  const add = (
    rule: string,
    offset: number,
    message: string,
    severity?: 'warning' | 'advisory',
    tier?: 'immediate' | 'deferred',
  ): void => {
    counts[rule] = (counts[rule] ?? 0) + 1
    if (findings.length < MAX_FINDINGS) {
      const resolvedTier = tier ?? (IMMEDIATE_STYLE_RULES.has(rule as LintRule) ? 'immediate' : 'deferred')
      findings.push({ rule, line: lineOf(index, offset), message, snippet: snippetAt(html, offset), tier: resolvedTier, ...(severity ? { severity } : {}) })
    }
  }

  const blocked = findBlockedResources(html)
  if (blocked.length) {
    const first = blocked[0]!
    const at = Math.max(0, html.indexOf(first))
    add('resource', at, `将被画布 CSP 拦截：${blocked.slice(0, 3).join('、')}${blocked.length > 3 ? ` 等 ${blocked.length} 处` : ''}`)
  }

  const style = styleId ? resolveDesignStyle(cwd, styleId) : null

  /** 收尾：排序、截断判定、总数。 */
  const finalize = (resolvedStyleId: string | null, styleName?: string | null): LintReport => {
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule))
    return {
      styleId: resolvedStyleId,
      ...(styleName !== undefined ? { styleName } : {}),
      findings,
      counts,
      truncated: total > MAX_FINDINGS,
      total,
      suppressed,
    }
  }

  // 掩码：注入块（含装饰块）、脚本、注释、url()、data:
  let masked = html
    .replace(/<!--tianshu-ds:start[^>]*-->[\s\S]*?<!--tianshu-ds:end-->/g, mask)
    .replace(/<!--tianshu-art:start[^>]*-->[\s\S]*?<!--tianshu-art:end-->/g, mask)
    .replace(/<script\b[\s\S]*?<\/script>/gi, mask)
    .replace(/<!--[\s\S]*?-->/g, mask)
  masked = maskUrls(masked)

  if (!style || !runStyle) {
    // 风格不可用时只查了资源与工艺规则，报告里不能显示成按某个风格检查过。
    // 装饰标记与注入块与 token 风格无关，仍要检查（自由发挥时 art 不会注入，但非法类依然要报）。
    reportArt(html, masked, (rule, offset, message) => add(rule, offset, message))
    suppressed += runDetector(html, index, style, options, add)
    return finalize(null, style?.summary.name)
  }

  const manifest = style.manifest
  const varSet = new Set(manifest.vars)
  const iconSet = new Set(manifest.iconNames)
  // 交互库独有类与装饰库类也是合法 ts-* 类，与组件类合并，避免误报「组件目录无此类」。
  const classSet = new Set([...manifest.componentClasses, ...(manifest.interactionClasses ?? []), ...artClassSet])
  const compositionClasses = new Set(prototypeClasses())
  const interactionClassSet = new Set(manifest.interactionClasses ?? [])
  const familySet = new Set(manifest.fontFamilies.map((f) => f.split(',')[0]!.trim().replace(/^['"]|['"]$/g, '').toLowerCase()))
  const spacing = new Set(manifest.spacing)
  const radius = new Set(manifest.radius)

  // 1) 变量引用（整份 HTML，排除已掩码区域）
  for (const match of masked.matchAll(VAR_REF)) {
    const name = match[1]!
    if (!varSet.has(name)) add('token', match.index ?? 0, `未知 token：${name}`)
  }

  // 2) CSS 声明
  for (const segment of styleSegments(masked)) {
    for (const decl of declarations(segment.text)) {
      const offset = segment.start + decl.offset
      if (FONT_PROP.test(decl.prop)) {
        const first = decl.value.split(',')[0]!.trim().replace(/^['"]|['"]$/g, '').toLowerCase()
        if (first && !first.startsWith('var(') && first !== 'inherit' && !familySet.has(first)) {
          add('font', offset, `字体 ${first} 不在当前风格字体栈内，改用 var(--ts-font-sans)`)
        }
        continue
      }
      if (RADIUS_PROP.test(decl.prop)) {
        for (const px of pxValues(decl.value)) {
          if (px !== 0 && !radius.has(px)) {
            add('radius', offset, `圆角 ${px}px 不在尺度上，最近：${nearestTokenHint('radius', px, manifest)}`)
          }
        }
        continue
      }
      if (SPACING_PROPS.test(decl.prop)) {
        for (const px of pxValues(decl.value)) {
          if (px !== 0 && px !== 1 && !spacing.has(px)) {
            add('spacing', offset, `间距 ${px}px 不在尺度上，最近：${nearestTokenHint('space', px, manifest)}`)
          }
        }
      }
    }
  }

  // 3) 裸色值：只查声明的值。整段匹配会把 #face 这样的 id 选择器也当成颜色。
  for (const segment of styleSegments(masked)) {
    for (const decl of declarations(segment.text)) {
      const offset = segment.start + decl.offset
      const reportColor = (index: number, color: string): void =>
        add('color', offset + index, `裸色值 ${color}，改用 var(--ts-color-*)`)
      for (const match of decl.raw.matchAll(HEX_COLOR)) reportColor(match.index ?? 0, match[0])
      for (const match of decl.raw.matchAll(FUNC_COLOR)) {
        if (!match[0].includes('var(')) reportColor(match.index ?? 0, match[0])
      }
      if (COLOR_PROP.test(decl.prop)) {
        // var() 里的名字（如 --ts-color-red）不是颜色；等长替换以保持下标。
        const words = decl.raw.replace(/var\([^)]*\)/gi, mask)
        for (const match of words.matchAll(CSS_WORD)) {
          if (NAMED_COLORS.has(match[0].toLowerCase())) reportColor(match.index ?? 0, match[0])
        }
      }
    }
  }

  // 4) 图标
  for (const match of masked.matchAll(DATA_ICON)) {
    const name = (match[1] ?? match[2] ?? '').trim()
    if (name && !iconSet.has(name)) add('icon', match.index ?? 0, `图标目录无此名：${name}`)
  }
  for (const match of masked.matchAll(EMPTY_SVG)) {
    if (!/data-icon/.test(match[1] ?? '')) add('icon', match.index ?? 0, '空 <svg> 缺少 data-icon 名称')
  }

  // 5) 组件类（只查 ts- 前缀，避免误报页面自有布局类）
  for (const match of masked.matchAll(CLASS_ATTR)) {
    const value = match[1] ?? match[2] ?? ''
    for (const cls of value.split(/\s+/).filter(Boolean)) {
      if (cls.startsWith('ts-') && !classSet.has(cls)) {
        add('component', match.index ?? 0, `组件目录无此类：${cls}`)
      }
      if (cls.startsWith('tp-') && !compositionClasses.has(cls)) {
        add('component', match.index ?? 0, `原型目录未登记此类：${cls}`)
      }
    }
  }

  // 6) 交互：用到交互标记/类，但注入块里没有交互运行时 → 交互不会生效。
  //    注入的运行时在被掩码的 ds 块里，所以「是否已注入」要用原始 html 判断。
  if (!hasRuntimeInjection(html)) {
    const used = usedInteractions(masked, interactionClassSet, [...style.interactions.rootAttrs, ...(style.interactions.bindings ?? []).map(b => b.rootAttr)])
    if (used.length) {
      add('interaction', 0, `用到交互（${used.slice(0, 6).join('、')}${used.length > 6 ? ' 等' : ''}）但缺少交互运行时；请用 canvas_upsert_page 重新写入以自动注入`)
    }
  }

  // 6.5) 动效：用到动效标记/类但缺动效样式 → 动效不会生效（与交互检查独立）。
  if (!hasMotionInjection(html)) {
    const motionSet = new Set((style.manifest.motionClasses ?? []).filter((c) => c.startsWith('ts-m-')))
    const used = usedMotions(masked, motionSet, motionRoots(style))
    if (used.length) {
      add('motion', 0, `用到动效（${used.slice(0, 6).join('、')}${used.length > 6 ? ' 等' : ''}）但缺少动效库样式；请用 canvas_upsert_page 重新写入以自动注入`)
    }
  }

  // 6.6) 装饰风格：标记与注入块必须匹配；非法类与多标记直接报错。
  //     注入块被掩码，所以「是否已注入」用原始 html 判断（与交互/动效一致）。
  reportArt(html, masked, add)

  // 7) 工艺规则（AI 套路 / 通用质量问题）。契约审计显式关闭。
  suppressed += runDetector(html, index, style, options, add)

  return finalize(styleId, style.summary.name)
}

/**
 * 工艺规则的接入点；规则实现见 rules/engine。
 * 返回被页面指令挡下的发现数（respectIgnores=false 时不挡，全部如实报告）。
 */
function runDetector(
  html: string,
  index: number[],
  style: { manifest: DesignManifest } | null,
  options: LintOptions,
  add: (rule: string, offset: number, message: string, severity?: 'warning' | 'advisory', tier?: 'immediate' | 'deferred') => void,
): number {
  if (options.detector === false) return 0
  const respectIgnores = options.respectIgnores !== false
  const ignores = parseIgnores(html)
  const findings = runSourceRules(html, {
    manifest: style?.manifest ?? null,
    mode: options.mode ?? null,
    only: options.rules && options.rules.length > 0 ? new Set(options.rules) : null,
    ignore: new Set(options.ignore ?? []),
  })
  let suppressed = 0
  for (const finding of findings) {
    const line = lineOf(index, finding.offset)
    if (isIgnored(ignores, finding.rule, line)) {
      suppressed++
      if (respectIgnores) continue
    }
    /* 工艺规则的 tier 来自注册表（唯一真源），不在 lint 层二次猜测。 */
    add(finding.rule, finding.offset, finding.message, finding.severity, getRule(finding.rule)?.tier)
  }
  if (!respectIgnores) return suppressed
  // 未匹配到任何发现的豁免：点名，避免豁免长期腐烂。
  for (const directive of ignores.directives) {
    if (directiveUsed(ignores, directive, findings.map((f) => ({ rule: f.rule, line: lineOf(index, f.offset) })))) continue
    add('unused-ignore', 0, `第 ${directive.line} 行的忽略没有匹配到任何发现：${directive.rules.join(', ')}`, 'advisory')
  }
  return suppressed
}

/** 原始 HTML 里是否存在注入的交互运行时（style/script）。 */
function hasRuntimeInjection(html: string): boolean {
  return /id="tianshu-interactions"/.test(html)
}

/** 原始 HTML 里是否存在注入的动效库样式。 */
function hasMotionInjection(html: string): boolean {
  return /id="tianshu-motions"/.test(html)
}

/**
 * 装饰风格检查（与 token 风格是否锁定无关）：
 *  - 一页最多一种页面级标记；
 *  - 有标记就必须有注入的装饰样式块；
 *  - ts-as-* 类必须来自装饰目录。
 */
function reportArt(
  html: string,
  masked: string,
  add: (rule: string, offset: number, message: string) => void,
): void {
  const markers = detectArtMarkers(html)
  const injected = /id="tianshu-art"/.test(html)
  if (markers.length > 1) {
    add('art', 0, `一页最多使用一种页面级装饰标记，当前出现 ${markers.length} 种：${markers.join('、')}；请只保留一种，其余改用项目级锁定。`)
  }
  if (markers.length > 0 && !injected) {
    add('art', 0, `用到装饰标记（${markers.slice(0, 6).join('、')}）但缺少装饰样式块；请用 canvas_upsert_page 重新写入（需先锁定 token 风格）以自动注入`)
  }
  for (const match of masked.matchAll(CLASS_ATTR)) {
    const value = match[1] ?? match[2] ?? ''
    for (const cls of value.split(/\s+/).filter(Boolean)) {
      if (cls.startsWith('ts-as-') && !artClassSet.has(cls)) {
        add('art', match.index ?? 0, `装饰类不在装饰风格目录中：${cls}；用 canvas_style（action=art）查看可用类`)
      }
    }
  }
}

/** 掩码后的页面正文里用到了哪些动效（命中 data-ts-m-* 根属性或动效独有类）。 */
/** 动效根属性：来自风格 manifest 的动效模式 id 对应的 rootAttr 无法直接查，
    统一按 data-ts-m-* 约定匹配（与交互的 data-ts-* 前缀天然区分）。 */
function motionRoots(_style: { motions: { rootAttrs: string[] } }): string[] {
  return _style.motions.rootAttrs
}

function usedMotions(masked: string, motionClasses: Set<string>, roots: string[]): string[] {
  const out = new Set<string>()
  for (const root of roots) if (new RegExp('\\b' + root + '(?=[\\s=>])').test(masked)) out.add(root)
  for (const match of masked.matchAll(CLASS_ATTR)) {
    const value = match[1] ?? match[2] ?? ''
    for (const cls of value.split(/\s+/).filter(Boolean)) {
      if (motionClasses.has(cls)) out.add(cls)
    }
  }
  return [...out]
}

/** 掩码后的页面正文里用到了哪些交互（命中 data-ts-* 根属性或交互独有类）。 */
function usedInteractions(masked: string, interactionClasses: Set<string>, roots: string[]): string[] {
  const out = new Set<string>()
  for (const root of roots) if (new RegExp('\\b' + root + '(?=[\\s=>])').test(masked)) out.add(root)
  for (const match of masked.matchAll(CLASS_ATTR)) {
    const value = match[1] ?? match[2] ?? ''
    for (const cls of value.split(/\s+/).filter(Boolean)) {
      if (interactionClasses.has(cls)) out.add(cls)
    }
  }
  return [...out]
}

export function formatLintReport(report: LintReport, label: string): string {
  const styleName = report.styleId ? (report.styleName ?? report.styleId) : null
  const head = styleName
    ? `风格检查：${styleName}（${report.styleId}）· ${label}`
    : `风格检查：未锁定风格 · ${label}（仅检查资源引用）`

  if (report.total === 0) {
    return `${head}\n未发现不符合项（0 处）。`
  }

  const lines = report.findings.map(
    (f, i) => `${i + 1}. [${f.rule}${f.severity === 'advisory' ? '·建议' : ''}] 第 ${f.line} 行 ${f.message}\n   ${f.snippet}`,
  )
  // 固定顺序：原有风格规则在前，工艺规则按注册表顺序在后。
  const ordered = [...RULES, ...ruleIds().filter((id) => !(RULES as string[]).includes(id))]
  const summary = ordered
    .filter((r) => (report.counts[r] ?? 0) > 0)
    .map((r) => `${r} ${report.counts[r]}`)
    .join('、')
  const unused = report.counts['unused-ignore'] ?? 0
  const unusedNote = unused > 0 ? `\n未生效的忽略：${unused} 条（已无对应发现，请删除或修正规则名）。` : ''
  const suppressedNote = report.suppressed > 0 ? `\n页面指令豁免的 ${report.suppressed} 条已计入（交付闸门不采信豁免）。` : ''
  const tail = report.truncated ? `\n…另有 ${report.total - report.findings.length} 处未显示。` : ''
  return `${head}\n发现 ${report.total} 处（仅报告，未修改文件）：\n${lines.join('\n')}\n汇总：${summary}${tail}${unusedNote}${suppressedNote}`
}
