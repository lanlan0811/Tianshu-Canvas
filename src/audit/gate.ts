/**
 * 交付闸门：把「合格」变成机器可判定的确定性结论。
 *
 * 设计立场：
 *  - **fail-closed**：缺证据即失败；唯一 not-applicable 是「该页结构上不存在该检测面」；
 *  - **不接受弱化参数**：阈值、忽略、基线更新等一律固定或拒绝，只允许页面 mode 降级规则而不关闭；
 *  - **回执不含模型文本**：message / fix 来自规则或检查器，模型自评分数只以 source:'model' 标注并受下限约束；
 *  - **只读**：除回执文件外不改动任何工作区数据（有专门测试守着）。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from 'puppeteer-core'
import { resolveDesignStyle, type DesignManifest } from '../design.js'
import { InvalidInputError } from '../ids.js'
import { lintHtml } from '../lint.js'
import { projectDir, readPageHtml, readProject } from '../project.js'
import { writeFileInWorkspace } from '../paths.js'
import { getRule } from '../rules/registry.js'
import { auditPage, type A11yReport } from './a11y.js'
import { computeContract, type ContractResult } from './contract.js'
import { auditQuality, type QualityReport } from './quality.js'
import { auditSlop, type SlopReport } from './slop.js'
import { auditStates, type StatesReport } from './states.js'
import { reviewPage, type PageReviewResult } from './review.js'
import { compareWithBaselines, defaultBaselineDir, type VisualResult } from './visual.js'
import { analyzeMotion, captureMotion } from './motion.js'

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex')

export type GateStatus = 'pass' | 'fail' | 'not-applicable'

export interface GateFailure {
  rule: string
  message: string
  /** 修复线索（来自规则定义或检查器，不是模型文本）。 */
  fix: string
  selector?: string
  line?: number
  viewport?: string
}

export interface GateCheck {
  id: string
  status: GateStatus
  failures: GateFailure[]
  /** 该检查的确定性摘要（数字/计数），不含模型文本。 */
  summary?: string
}

export interface GateResult {
  schema: 1
  pageId: string
  pageSha256: string
  styleId: string | null
  verdict: 'pass' | 'fail'
  checks: GateCheck[]
  slop: { suppressed: number; warn: number }
  ux: { reviewId: string; percent: number; p0: number; source: 'model' } | null
  direction: { directionId?: string; confirmedVia?: string } | null
  toolVersion: '1.1.0'
  generatedAt: string
  receiptFile: string
  /** 工作区相对路径，用于在输出里展示（绝对路径会被错误边界隐藏）。 */
  receiptRelative: string
}

export interface GateOptions {
  requireBaseline?: boolean
  motionSelector?: string
  motionRegion?: string
  motionFrames?: number
  motionWindowMs?: number
}

/** 闸门允许的页面模式（来自节点，不接受调用方覆盖）。 */
type Mode = 'persuade' | 'operate' | 'read' | 'experience' | null

/** 语料相关、噪声偏高的规则只计 WARN，不阻塞交付。 */
const WARN_ONLY_RULES = new Set([
  'marketing-buzzword',
  'monotonous-spacing',
  'overused-font',
  'em-dash-overuse',
  'aphoristic-cadence',
])

/** UX 合格线：自评分数低于此值的页面不能签发合格回执。 */
export const GATE_MIN_UX_PERCENT = 70

/** 闸门固定的像素阈值（吸收抗锯齿）。 */
const GATE_PIXEL_THRESHOLD = 8
/** 闸门固定的正文对比度下限。 */
const GATE_MIN_CONTRAST = 4.5

export interface GateDeps {
  auditPage?: typeof auditPage
  auditQuality?: typeof auditQuality
  auditStates?: typeof auditStates
  auditSlop?: typeof auditSlop
  reviewPage?: typeof reviewPage
  compareWithBaselines?: typeof compareWithBaselines
  captureMotion?: typeof captureMotion
  /** 只读探测：供测试断言闸门没有改动数据。 */
}

function check(id: string, status: GateStatus, failures: GateFailure[] = [], summary?: string): GateCheck {
  return { id, status: status === 'pass' && failures.length > 0 ? 'fail' : status, failures, ...(summary ? { summary } : {}) }
}

/** 读取该页最新一份 ux.json；没有则返回 null。 */
function latestUxReceipt(cwd: string, pageId: string): {
  file: string
  payload: {
    schema?: number
    reviewId?: string
    score?: { percent?: number; p0?: number; band?: string }
    inputs?: { pageSha256?: string; aRecordedAt?: string | null; bRanAt?: string }
    source?: string
  }
} | null {
  const dir = join(projectDir(cwd), 'audit', 'ux')
  if (!existsSync(dir)) return null
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return null
  }
  const candidates: Array<{ file: string; generatedAt: number; payload: ReturnType<typeof JSON.parse> }> = []
  for (const entry of entries) {
    if (!entry.startsWith(`${pageId}-`)) continue
    const file = join(dir, entry, 'ux.json')
    if (!existsSync(file)) continue
    try {
      const payload = JSON.parse(readFileSync(file, 'utf8'))
      const generatedAt = Date.parse(payload.generatedAt ?? '') || 0
      candidates.push({ file, generatedAt, payload })
    } catch {
      continue
    }
  }
  if (candidates.length === 0) return null
  candidates.sort((a, b) => b.generatedAt - a.generatedAt)
  return { file: candidates[0]!.file, payload: candidates[0]!.payload }
}

/** 读取该页节点与其 brief（用于 mode 与方向来源）。 */
function pageContext(cwd: string, pageId: string) {
  const project = readProject(cwd)
  const node = project.nodes.find((item) => item.id === pageId)
  if (!node) throw new InvalidInputError(`页面不存在：${pageId}`)
  const html = readPageHtml(cwd, pageId)
  if (html === null) throw new InvalidInputError(`页面 HTML 不存在：${pageId}`)
  const brief = project.pageBriefs?.[pageId] ?? null
  return { project, node, html, brief, mode: (node.mode ?? null) as Mode }
}

/** 跑一次完整闸门。浏览器由调用方传入；所有检查共用它。 */
export async function runGate(
  cwd: string,
  pageId: string,
  browser: Browser,
  urlFor: (pageId: string) => string,
  options: GateOptions = {},
  deps: GateDeps = {},
): Promise<GateResult> {
  const { project, html, brief, mode } = pageContext(cwd, pageId)
  const styleId = project.design?.styleId ?? null
  let manifest: DesignManifest | null = null
  let manifestError: string | null = null
  if (styleId) {
    try {
      manifest = resolveDesignStyle(cwd, styleId)?.manifest ?? null
      if (!manifest) manifestError = `风格「${styleId}」的 manifest 不可用`
    } catch (err) {
      manifestError = (err as Error).message
    }
  }
  const checks: GateCheck[] = []
  const url = urlFor(pageId)
  const pageSha = sha256(html)

  /* ---- 1) contract：只衡量是否符合设计系统 ---- */
  let contract: ContractResult | null = null
  if (manifestError) {
    checks.push(check('contract', 'fail', [{ rule: 'manifest-unavailable', message: manifestError, fix: '重新构建设计系统产物（npm run build），或解除/切换风格后重试' }]))
  } else if (!styleId) {
    checks.push(check('contract', 'not-applicable', [], '未锁定风格，契约检查不适用（style-slop / render-slop 仍然执行）'))
  } else {
    contract = computeContract(html, styleId, cwd, manifest)
    const failures: GateFailure[] = []
    if (contract.total > 0) {
      for (const [rule, count] of Object.entries(contract.byRule)) {
        failures.push({ rule, message: `${rule} ×${count}`, fix: '按 canvas_check_style 的报告逐条修复' })
      }
    }
    if (contract.usage.unknownVars.length) failures.push({ rule: 'unknown-vars', message: `契约外变量：${contract.usage.unknownVars.join('、')}`, fix: '改用风格 manifest 里的 --ts-* 变量' })
    if (contract.usage.unknownClasses.length) failures.push({ rule: 'unknown-classes', message: `契约外类：${contract.usage.unknownClasses.join('、')}`, fix: '改用组件目录里的 ts-* 类' })
    if (contract.usage.missingInteractionRuntime) failures.push({ rule: 'missing-interaction-runtime', message: '页面用到交互但缺少运行时', fix: '用 canvas_upsert_page 重新写入以自动注入交互运行时' })
    checks.push(check('contract', failures.length ? 'fail' : 'pass', failures, `符合度 ${(contract.score * 100).toFixed(1)}%`))
  }

  /* ---- 2) style-slop：源码级反 slop；不采信页面豁免 ---- */
  const lint = lintHtml(html, styleId, cwd, { mode, respectIgnores: false })
  const lintFailures: GateFailure[] = []
  let lintWarn = 0
  for (const finding of lint.findings) {
    const severity = finding.severity === 'advisory' ? 'advisory' : 'warning'
    const rule = getRule(finding.rule)
    const immediateWarn = rule?.tier === 'immediate' && severity === 'warning'
    const blocking = !WARN_ONLY_RULES.has(finding.rule) && severity === 'warning' && (immediateWarn || rule?.tier === 'deferred')
    if (!blocking) {
      lintWarn++
      continue
    }
    lintFailures.push({
      rule: finding.rule,
      message: finding.message,
      fix: rule?.fix ?? '按 canvas_check_style 的报告修复',
      line: finding.line,
    })
  }
  if (lint.suppressed > 0) {
    lintFailures.push({
      rule: 'lint-suppressed',
      message: `页面用 tianshu-lint-disable 挡下了 ${lint.suppressed} 条发现；交付闸门不采信页面豁免`,
      fix: '删掉 lint-disable 指令并实际修复对应问题',
    })
  }
  checks.push(check('style-slop', lintFailures.length ? 'fail' : 'pass', lintFailures, `源码发现 ${lint.total} 处（其中豁免 ${lint.suppressed} 处）`))

  /* ---- 3) a11y：桌面 1440 + 移动 375 ---- */
  const runA11y = deps.auditPage ?? auditPage
  let a11yDesktop: A11yReport | null = null
  try {
    a11yDesktop = await runA11y(browser, url, { minContrast: GATE_MIN_CONTRAST, minTargetSize: 24, viewport: { width: 1440, height: 900 }, viewportLabel: '桌面 1440' })
    const mobile = await runA11y(browser, url, { minContrast: GATE_MIN_CONTRAST, minTargetSize: 44, viewport: { width: 375, height: 812 }, spacingExemption: false, only: ['target-size'], viewportLabel: '移动 375' })
    const failures: GateFailure[] = []
    if (a11yDesktop.empty) failures.push({ rule: 'empty-render', message: '桌面视口 0 个可测元素；空页或渲染失败不能视为通过', fix: '检查页面 HTML 是否有实际内容，并确认没有脚本错误' })
    for (const issue of a11yDesktop.issues) {
      if (issue.severity !== 'error') continue
      failures.push({ rule: issue.rule, message: issue.message, fix: '按 canvas_audit action=a11y 的报告修复', selector: issue.selector, viewport: '1440×900' })
    }
    for (const issue of mobile.issues) {
      if (issue.severity !== 'error') continue
      failures.push({ rule: issue.rule, message: `移动 375：${issue.message}`, fix: '把点击目标放大到至少 44×44 CSS px', selector: issue.selector, viewport: '375×812' })
    }
    checks.push(check('a11y', failures.length ? 'fail' : 'pass', failures, `error ${a11yDesktop.counts.error + mobile.counts.error} · 元素 ${a11yDesktop.elements}`))
  } catch (err) {
    checks.push(check('a11y', 'fail', [{ rule: 'audit-error', message: (err as Error).message, fix: '确认浏览器可用后重试' }]))
  }

  /* ---- 4) content：不能是空白页 ---- */
  checks.push(
    a11yDesktop && a11yDesktop.elements > 0
      ? check('content', 'pass', [], `可测元素 ${a11yDesktop.elements}`)
      : check('content', 'fail', [{ rule: 'empty-page', message: '页面没有可测内容', fix: '写入实际页面内容' }]),
  )

  /* ---- 5) quality ---- */
  const runQuality = deps.auditQuality ?? auditQuality
  try {
    const quality: QualityReport = await runQuality(browser, url, { mode })
    const failures: GateFailure[] = []
    for (const issue of quality.issues) {
      if (issue.severity !== 'warning') continue
      failures.push({ rule: issue.rule, message: issue.message, fix: '按 canvas_audit action=quality 的报告修复', selector: issue.selector })
    }
    checks.push(
      quality.empty
        ? check('quality', 'not-applicable', [], '没有可测文字元素')
        : check('quality', failures.length ? 'fail' : 'pass', failures, `warning ${quality.counts.warning} · advisory ${quality.counts.advisory}`),
    )
  } catch (err) {
    checks.push(check('quality', 'fail', [{ rule: 'audit-error', message: (err as Error).message, fix: '确认浏览器可用后重试' }]))
  }

  /* ---- 6) states ---- */
  const runStates = deps.auditStates ?? auditStates
  try {
    const states: StatesReport = await runStates(browser, url, {})
    const failures: GateFailure[] = []
    for (const issue of states.issues) {
      if (issue.severity !== 'warning') continue
      failures.push({ rule: issue.rule, message: issue.message, fix: '按 canvas_audit action=states 的报告修复', selector: issue.selector })
    }
    const empty = states.containers === 0 && states.rows === 0
    checks.push(empty ? check('states', 'not-applicable', [], '页面没有列表/表格/表单') : check('states', failures.length ? 'fail' : 'pass', failures, `容器 ${states.containers} · 行 ${states.rows}`))
  } catch (err) {
    checks.push(check('states', 'fail', [{ rule: 'audit-error', message: (err as Error).message, fix: '确认浏览器可用后重试' }]))
  }

  /* ---- 7) render-slop ---- */
  const runSlop = deps.auditSlop ?? auditSlop
  let slopFails = 0
  let slopWarns = 0
  try {
    const slop: SlopReport = await runSlop(browser, url, { mode })
    slopFails = slop.counts.fail
    slopWarns = slop.counts.warn
    const failures: GateFailure[] = slop.issues
      .filter((issue) => issue.severity === 'fail')
      .map((issue) => ({ rule: issue.rule, message: issue.message, fix: issue.fix, selector: issue.selector }))
    if (slop.elements === 0) failures.push({ rule: 'empty-render', message: '0 个可渲染元素，渲染级 slop 规则未判定', fix: '确认页面有实际内容' })
    checks.push(check('render-slop', failures.length ? 'fail' : 'pass', failures, `fail ${slopFails} · warn ${slopWarns}`))
  } catch (err) {
    checks.push(check('render-slop', 'fail', [{ rule: 'audit-error', message: (err as Error).message, fix: '确认浏览器可用后重试' }]))
  }

  /* ---- 8) review：自己截一套新图（旧截图不能当证据） ---- */
  const runReview = deps.reviewPage ?? reviewPage
  try {
    const review: PageReviewResult = await runReview(cwd, pageId, {})
    const failures: GateFailure[] = []
    if (review.captures.length === 0) failures.push({ rule: 'no-captures', message: '没有生成任何截图', fix: '确认浏览器可用后重试' })
    if (review.sourceSha256 !== pageSha) failures.push({ rule: 'stale-evidence', message: '审阅期间页面被修改，截图与当前页不一致', fix: '重新运行 gate' })
    for (const capture of review.captures) {
      if (capture.metrics.elements < 3) {
        failures.push({ rule: 'empty-render', message: `${capture.width}×${capture.height} 只渲染出 ${capture.metrics.elements} 个元素`, fix: '确认页面内容实际渲染', viewport: `${capture.width}×${capture.height}` })
      }
      for (const issue of capture.issues) {
        if (issue.severity !== 'error') continue
        failures.push({ rule: issue.rule, message: issue.message, fix: '按 canvas_audit action=review 的报告修复', viewport: `${capture.width}×${capture.height}` })
      }
    }
    checks.push(check('review', failures.length ? 'fail' : 'pass', failures, `${review.captures.length} 个视口`))
  } catch (err) {
    checks.push(check('review', 'fail', [{ rule: 'audit-error', message: (err as Error).message, fix: '确认浏览器可用后重试' }]))
  }

  /* ---- 9) motion：仅在调用方指定选择器时 ---- */
  if (options.motionSelector) {
    const runMotion = deps.captureMotion ?? captureMotion
    try {
      const dir = join(projectDir(cwd), 'audit', 'gate', `${pageId}-motion-${Date.now()}`)
      const save = (path: string, data: Buffer | string): void => { writeFileInWorkspace(cwd, path, data, '动效抓帧') }
      const motionOptions = {
        selector: options.motionSelector,
        ...(options.motionRegion ? { region: options.motionRegion } : {}),
        ...(options.motionFrames ? { frames: options.motionFrames } : {}),
        ...(options.motionWindowMs ? { windowMs: options.motionWindowMs } : {}),
      }
      const normalDir = join(dir, 'normal')
      mkdirSync(normalDir, { recursive: true })
      const normal = await runMotion(browser, url, motionOptions, { dir: normalDir, save }, 'normal')
      const reducedDir = join(dir, 'reduced')
      mkdirSync(reducedDir, { recursive: true })
      const reduced = await runMotion(browser, url, { ...motionOptions, reducedMotion: true }, { dir: reducedDir, save }, 'reduced')
      const findings = analyzeMotion(normal, reduced)
      const failures: GateFailure[] = findings
        .filter((finding) => finding.severity === 'warning')
        .map((finding) => ({ rule: finding.kind, message: finding.message, fix: '按 canvas_audit action=motion 的报告修复' }))
      const tooFew = normal.frames.length < 3
      if (tooFew && failures.length === 0) failures.push({ rule: 'motion-unmeasured', message: `只采到 ${normal.frames.length} 帧，动效未判定`, fix: '确认 motion_selector 命中可点击元素且动画确实发生' })
      checks.push(check('motion', failures.length ? 'fail' : 'pass', failures, `帧 ${normal.frames.length}`))
    } catch (err) {
      checks.push(check('motion', 'fail', [{ rule: 'motion-error', message: (err as Error).message, fix: '检查 motion_selector 是否命中可点击元素' }]))
    }
  } else {
    checks.push(check('motion', 'not-applicable', [], '未提供 motion_selector'))
  }

  /* ---- 10) visual：只读比较，绝不自动更新基线 ---- */
  const runVisual = deps.compareWithBaselines ?? compareWithBaselines
  try {
    const dir = defaultBaselineDir(cwd)
    const visual: VisualResult = await runVisual(cwd, styleId ?? 'free', dir, { threshold: GATE_PIXEL_THRESHOLD, updateMissing: false })
    const failures: GateFailure[] = visual.compared
      .filter((item) => item.diff.changed > 0)
      .map((item) => ({
        rule: 'visual-drift',
        message: `${item.title} 与基线偏离 ${((1 - item.diff.score) * 100).toFixed(2)}%（${item.diff.changed} 像素）`,
        fix: '确认变化是有意的；接受新外观用 canvas_audit action=baseline 显式重打基线',
      }))
    if (visual.missing.length && options.requireBaseline) {
      failures.push({ rule: 'baseline-missing', message: `缺少基线：${visual.missing.join('、')}`, fix: '先运行 canvas_audit action=baseline 建立基线' })
    }
    const status: GateStatus = failures.length ? 'fail' : visual.compared.length === 0 ? 'not-applicable' : 'pass'
    checks.push(check('visual', status, failures, visual.compared.length ? `比较 ${visual.compared.length} 页` : `缺少基线 ${visual.missing.length} 页`))
  } catch (err) {
    checks.push(check('visual', 'fail', [{ rule: 'visual-error', message: (err as Error).message, fix: '确认浏览器可用后重试' }]))
  }

  /* ---- 11) ux：证据链完整 + 自评下限 + P0 封顶 ---- */
  const uxReceipt = latestUxReceipt(cwd, pageId)
  if (!uxReceipt) {
    checks.push(check('ux', 'fail', [{ rule: 'ux-missing', message: '没有 UX 评审记录', fix: '先跑 canvas_audit action=ux phase=a → 回填 a_assessment → phase=b → phase=synthesize' }]))
  } else {
    const payload = uxReceipt.payload
    const failures: GateFailure[] = []
    if (payload.schema !== 2) failures.push({ rule: 'ux-legacy', message: 'UX 评审是旧版格式，没有页面版本绑定', fix: '重新 phase=a 开新一轮评审' })
    if (payload.source !== 'model') failures.push({ rule: 'ux-source', message: 'UX 评审来源标记缺失或非法', fix: '重新 synthesize' })
    if (payload.inputs?.pageSha256 !== pageSha) failures.push({ rule: 'ux-stale', message: 'UX 评审对应的页面版本与当前页不一致', fix: '页面已改动：重新 phase=a → b → synthesize' })
    const aAt = Date.parse(payload.inputs?.aRecordedAt ?? '')
    const bAt = Date.parse(payload.inputs?.bRanAt ?? '')
    if (Number.isFinite(aAt) && Number.isFinite(bAt) && aAt > bAt) failures.push({ rule: 'ux-order', message: 'A 阶段结论晚于 B 阶段检测', fix: '重跑评审，A 必须在 B 之前完成' })
    const percent = payload.score?.percent ?? 0
    const p0 = payload.score?.p0 ?? 0
    if (p0 > 0) failures.push({ rule: 'ux-p0', message: `存在 ${p0} 条 P0 阻塞问题`, fix: '修复 P0 问题后重新评审' })
    if (percent < GATE_MIN_UX_PERCENT) failures.push({ rule: 'ux-score', message: `UX 自评 ${percent}% 低于合格线 ${GATE_MIN_UX_PERCENT}%`, fix: '按评审报告修复后重新 synthetic（ux phase=a → b → synthesize）' })
    checks.push(check('ux', failures.length ? 'fail' : 'pass', failures, `自评 ${percent}% · ${payload.score?.band ?? '—'} · P0 ${p0}`))
  }

  const verdict = checks.some((item) => item.status === 'fail') ? 'fail' : 'pass'
  const receiptDir = join(projectDir(cwd), 'audit', 'gate')
  const receiptFile = join(receiptDir, `${pageId}.json`)
  const result: GateResult = {
    schema: 1,
    pageId,
    pageSha256: pageSha,
    styleId,
    verdict,
    checks,
    slop: { suppressed: lint.suppressed, warn: lintWarn + slopWarns },
    ux: uxReceipt && uxReceipt.payload.score
      ? { reviewId: String(uxReceipt.payload.reviewId ?? ''), percent: uxReceipt.payload.score.percent ?? 0, p0: uxReceipt.payload.score.p0 ?? 0, source: 'model' }
      : null,
    direction: brief?.confirmedDirection
      ? { directionId: brief.confirmedDirection.directionId, confirmedVia: brief.confirmedDirection.via ?? 'agent' }
      : brief?.directionId
        ? { directionId: brief.directionId }
        : null,
    toolVersion: '1.1.0',
    generatedAt: new Date().toISOString(),
    receiptFile,
    receiptRelative: `.tianshu-canvas/audit/gate/${pageId}.json`,
  }
  writeFileInWorkspace(cwd, receiptFile, JSON.stringify(result, null, 2) + '\n', '交付回执')
  return result
}

/** 机器可读的闸门输出：失败的每一行都能直接驱动修复。 */
export function formatGateResult(result: GateResult): string {
  const lines: string[] = []
  if (result.verdict === 'pass') lines.push(`GATE PASS page=${result.pageId}`)
  else {
    const failed = result.checks.filter((item) => item.status === 'fail')
    const total = failed.reduce((n, item) => n + item.failures.length, 0)
    lines.push(`GATE FAIL ${total} 项未通过（${failed.length} 个检查）page=${result.pageId}`)
  }
  for (const item of result.checks) {
    if (item.status === 'fail') {
      for (const failure of item.failures) {
        const at = failure.selector ? `@${failure.selector}` : failure.line !== undefined ? `@line=${failure.line}` : failure.viewport ? `@${failure.viewport}` : ''
        lines.push(`FAIL ${item.id}/${failure.rule} page=${result.pageId} ${at} :: ${failure.message} :: fix: ${failure.fix}`.replace(/\s+@/, ' @').replace(/ :: :: /g, ' :: '))
      }
    } else if (item.status === 'not-applicable') {
      lines.push(`N/A ${item.id}${item.summary ? ' · ' + item.summary : ''}`)
    }
  }
  const passed = result.checks.filter((item) => item.status === 'pass').length
  const napp = result.checks.filter((item) => item.status === 'not-applicable').length
  lines.push('')
  lines.push(`通过 ${passed} / 不适用 ${napp} / 共 ${result.checks.length} 项检查 · 页面 sha ${result.pageSha256.slice(0, 12)} · 回执 ${result.receiptRelative}`)
  if (result.ux) lines.push(`UX 自评 ${result.ux.percent}% · P0 ${result.ux.p0} · 来源 ${result.ux.source}（模型自评，不等于审美通过）`)
  if (result.direction) lines.push(`方向 ${result.direction.directionId ?? '—'} · 确认来源 ${result.direction.confirmedVia ?? '未确认'}`)
  if (result.verdict === 'pass') lines.push('本回执只代表确定性门禁通过；审美优秀仍需读图与用户评审。')
  return lines.join('\n')
}

/** 读取最近一次回执（供 canvas_get_state 回显与过期检测）。 */
export function readGateReceipt(cwd: string, pageId: string): GateResult | null {
  const file = join(projectDir(cwd), 'audit', 'gate', `${pageId}.json`)
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as GateResult
  } catch {
    return null
  }
}

/** 回执是否已过期（页面在签发后被修改）。 */
export function gateReceiptStale(cwd: string, pageId: string, receipt: GateResult): boolean {
  const html = readPageHtml(cwd, pageId)
  if (html === null) return true
  return sha256(html) !== receipt.pageSha256
}
