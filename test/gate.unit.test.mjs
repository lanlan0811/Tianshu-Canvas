/**
 * 交付闸门的单元测试：不启动浏览器。
 *
 * 用依赖注入替换所有审计函数，逐条覆盖检查矩阵的 pass / fail / not-applicable，
 * 以及 fail-closed、回执内容、只读约束。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const apiDir = mkdtempSync(join(tmpdir(), 'tsc-gate-unit-'))
await build({
  stdin: {
    contents: "export { runGate, formatGateResult, readGateReceipt, gateReceiptStale, GATE_MIN_UX_PERCENT } from './src/audit/gate.ts'",
    resolveDir: root,
  },
  outfile: join(apiDir, 'gate.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  logLevel: 'silent',
})
mkdirSync(join(apiDir, 'design', 'rubrics'), { recursive: true })
writeFileSync(join(apiDir, 'design', 'rubrics', 'ux-review.json'), readFileSync(join(root, 'design-systems', 'rubrics', 'ux-review.json')))
/* bundle 的 import.meta.url 指向临时目录，因此设计系统产物要整份就位（同 dist/design）。 */
cpSync(join(root, 'dist', 'design'), join(apiDir, 'design'), { recursive: true })
const m = await import(pathToFileURL(join(apiDir, 'gate.mjs')).href)
test.after(() => rmSync(apiDir, { recursive: true, force: true }))

const sha256 = (value) => createHash('sha256').update(value).digest('hex')

const CLEAN_HTML = `<!doctype html><html lang="zh-CN"><head><style>
body{color:var(--ts-color-text-primary);background:var(--ts-color-bg-canvas)}
</style></head><body><main><h1>标题</h1><p>正文内容足够长，用来通过空扫描检查。</p>
<div class="ts-card"><button class="ts-btn ts-btn--primary">主要操作</button></div></main></body></html>`

/** 建一个最小工作区：锁风格、一个页面、无 UX 评审。 */
function workspace({ html = CLEAN_HTML, style = 'tianshu-original', brief = null } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-gate-ws-'))
  mkdirSync(join(cwd, '.tianshu-canvas', 'pages'), { recursive: true })
  writeFileSync(join(cwd, '.tianshu-canvas', 'pages', 'p1.html'), html)
  const project = {
    version: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [{ id: 'p1', type: 'page', title: '页', x: 0, y: 0, width: 1440, height: 900, deviceType: 'desktop', htmlPath: '.tianshu-canvas/pages/p1.html', createdAt: 1, updatedAt: 1, ...(brief?.mode ? { mode: brief.mode } : {}) }],
    edges: [],
    ...(style ? { design: { styleId: style, updatedAt: 1 } } : {}),
    ...(brief ? { pageBriefs: { p1: brief } } : {}),
  }
  writeFileSync(join(cwd, '.tianshu-canvas', 'project.json'), JSON.stringify(project))
  return { cwd, html }
}

/** 把所有浏览器侧审计替换成「全绿」桩；逐项覆盖某个检查。 */
function greenDeps(over = {}) {
  return {
    auditPage: async () => ({ elements: 12, textElements: 12, issues: [], counts: { error: 0, warning: 0, info: 0 }, byRule: {}, skipped: [], empty: false }),
    auditQuality: async () => ({ elements: 12, multiLine: 3, issues: [], counts: { warning: 0, advisory: 0 }, byRule: {}, skipped: [], empty: false }),
    auditStates: async () => ({ containers: 1, rows: 3, issues: [], counts: { warning: 0, advisory: 0 }, byRule: {}, skipped: [] }),
    auditSlop: async () => ({ elements: 12, issues: [], counts: { fail: 0, warn: 0 }, byRule: {}, skipped: [] }),
    reviewPage: async (cwd, pageId) => ({
      pageId,
      title: '页',
      outputDir: join(cwd, '.tianshu-canvas', 'audit', 'review'),
      reportFile: 'review.json',
      sourceSha256: sha256(readFileSync(join(cwd, '.tianshu-canvas', 'pages', 'p1.html'), 'utf8')),
      capturedAt: new Date().toISOString(),
      captures: [
        { width: 1440, height: 1000, path: 'a.png', bytes: 1, captureMode: 'viewport', capturedHeight: 1000, metrics: { viewportWidth: 1440, viewportHeight: 1000, contentWidth: 1440, contentHeight: 1000, elements: 12, headings: 1, controls: 1, fontStatus: 'ready', reducedMotion: true, internalScrollRegions: 0, isolatedOrigin: true }, issues: [] },
      ],
      visualAssessment: 'requires-human-review',
      limitations: [],
    }),
    compareWithBaselines: async (cwd) => ({ baselineDir: join(cwd, '.tianshu-canvas', 'audit', 'baseline'), written: [], compared: [], missing: ['页（p1）'] }),
    ...over,
  }
}

/** 写一份合格的 UX 评审（schema 2，哈希与当前页一致）。 */
function writeUx(cwd, { percentScore = 3, priority = 'P2', pageSha } = {}) {
  const reviewId = 'p1-1700000000000-abcdef'
  const dir = join(cwd, '.tianshu-canvas', 'audit', 'ux', reviewId)
  mkdirSync(dir, { recursive: true })
  const html = readFileSync(join(cwd, '.tianshu-canvas', 'pages', 'p1.html'), 'utf8')
  const sourceSha256 = pageSha ?? sha256(html)
  const session = {
    schema: 2, reviewId, pageId: 'p1', title: '页', mode: null, outputDir: dir, shots: [],
    facts: {}, sourceSha256, styleId: 'tianshu-original', createdAt: '2026-01-01T00:00:00.000Z',
  }
  writeFileSync(join(dir, 'session.json'), JSON.stringify(session))
  const a = {
    specificity: { verdict: '专用版式', evidence: ['x'] },
    heuristics: Array.from({ length: 10 }, (_, i) => ({ id: `h${i}`, score: percentScore, keyIssue: '无' })),
    cognitiveLoad: { failed: [] },
    personas: [],
    priorityIssues: [
      { severity: priority, what: 'a', why: 'b', fix: 'c' },
      { severity: 'P3', what: 'a', why: 'b', fix: 'c' },
      { severity: 'P3', what: 'a', why: 'b', fix: 'c' },
    ],
    strengths: ['清晰'],
    sessionSha256: sha256(JSON.stringify(session)),
    sourceSha256,
    recordedAt: '2026-01-01T00:01:00.000Z',
  }
  writeFileSync(join(dir, 'a.json'), JSON.stringify(a))
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ ranAt: '2026-01-01T00:02:00.000Z', pageSha256: sourceSha256, sessionSha256: sha256(JSON.stringify(session)) }))
  const percent = Math.round((percentScore * 10) / 40 * 1000) / 10
  writeFileSync(join(dir, 'ux.json'), JSON.stringify({
    schema: 2,
    reviewId,
    pageId: 'p1',
    inputs: { pageSha256: sourceSha256, aRecordedAt: '2026-01-01T00:01:00.000Z', bRanAt: '2026-01-01T00:02:00.000Z' },
    score: { percent, p0: priority === 'P0' ? 1 : 0, band: '良好' },
    source: 'model',
    generatedAt: '2026-01-01T00:03:00.000Z',
  }))
  return reviewId
}

const browser = {}
const urlFor = (id) => `http://127.0.0.1:1/page/${id}`

test('全绿：11 项检查都通过时 verdict=pass，并落盘回执', async () => {
  const { cwd } = workspace()
  writeUx(cwd)
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(result.verdict, 'pass', JSON.stringify(result.checks, null, 2))
  const ids = result.checks.map((c) => c.id)
  assert.deepEqual(ids, ['contract', 'style-slop', 'a11y', 'content', 'quality', 'states', 'render-slop', 'review', 'motion', 'visual', 'ux'])
  assert.ok(existsSync(result.receiptFile))
  const saved = JSON.parse(readFileSync(result.receiptFile, 'utf8'))
  assert.equal(saved.verdict, 'pass')
  assert.equal(saved.pageSha256, sha256(readFileSync(join(cwd, '.tianshu-canvas', 'pages', 'p1.html'), 'utf8')))
  assert.equal(saved.ux.source, 'model')
  assert.match(m.formatGateResult(result), /^GATE PASS page=p1/)
  assert.match(m.formatGateResult(result), /审美优秀仍需读图与用户评审/)
})

test('fail-closed：没有 UX 评审时 gate 必须失败（不能默认通过）', async () => {
  const { cwd } = workspace()
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(result.verdict, 'fail')
  const ux = result.checks.find((c) => c.id === 'ux')
  assert.equal(ux.status, 'fail')
  assert.ok(ux.failures.some((f) => f.rule === 'ux-missing'))
})

test('UX 自评低于合格线时失败', async () => {
  const { cwd } = workspace()
  writeUx(cwd, { percentScore: 2 })
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(result.verdict, 'fail')
  assert.ok(result.checks.find((c) => c.id === 'ux').failures.some((f) => f.rule === 'ux-score'))
})

test('UX 存在 P0 时失败', async () => {
  const { cwd } = workspace()
  writeUx(cwd, { priority: 'P0' })
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(result.verdict, 'fail')
  assert.ok(result.checks.find((c) => c.id === 'ux').failures.some((f) => f.rule === 'ux-p0'))
})

test('UX 评审对应旧页面版本时失败（改页后不能拿旧评审交差）', async () => {
  const { cwd } = workspace()
  writeUx(cwd, { pageSha: 'deadbeef' })
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(result.verdict, 'fail')
  assert.ok(result.checks.find((c) => c.id === 'ux').failures.some((f) => f.rule === 'ux-stale'))
})

test('lint-disable all 不能削弱闸门：豁免被发现且失败', async () => {
  const html = `<!doctype html><html lang="zh-CN"><head><!-- tianshu-lint-disable all --><style>
body{color:#ff00aa;background:#faf9f5}
h1{background:linear-gradient(90deg,#7c3aed,#06b6d4);-webkit-background-clip:text;color:transparent}
</style></head><body><h1>标题</h1><p>正文</p><button>按钮</button></body></html>`
  const { cwd } = workspace({ html })
  writeUx(cwd)
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(result.verdict, 'fail')
  const styleSlop = result.checks.find((c) => c.id === 'style-slop')
  assert.equal(styleSlop.status, 'fail')
  assert.ok(styleSlop.failures.some((f) => f.rule === 'lint-suppressed'), JSON.stringify(styleSlop.failures))
  assert.ok(result.slop.suppressed > 0)
})

test('未锁定风格：contract 记 not-applicable，src-slop 仍执行', async () => {
  const { cwd } = workspace({ style: null })
  writeUx(cwd)
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(result.checks.find((c) => c.id === 'contract').status, 'not-applicable')
  assert.equal(result.verdict, 'pass')
})

test('manifest 不可用（风格产物缺失）时 contract 失败而不是跳过', async () => {
  const { cwd } = workspace({ style: '不存在的风格' })
  writeUx(cwd)
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  const contract = result.checks.find((c) => c.id === 'contract')
  assert.equal(contract.status, 'fail')
  assert.ok(contract.failures.some((f) => f.rule === 'manifest-unavailable'))
})

test('空渲染：a11y 与 content 都失败', async () => {
  const { cwd } = workspace()
  writeUx(cwd)
  const deps = greenDeps({
    auditPage: async () => ({ elements: 0, textElements: 0, issues: [], counts: { error: 0, warning: 0, info: 0 }, byRule: {}, skipped: [], empty: true }),
  })
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, deps)
  assert.equal(result.checks.find((c) => c.id === 'a11y').status, 'fail')
  assert.equal(result.checks.find((c) => c.id === 'content').status, 'fail')
})

test('render-slop 硬禁令命中 → 失败并带 fix', async () => {
  const { cwd } = workspace()
  writeUx(cwd)
  const deps = greenDeps({
    auditSlop: async () => ({
      elements: 12,
      issues: [{ rule: 'eyebrow-above-heading', severity: 'fail', selector: 'main > span.kicker', snippet: '', message: '标题上方有 eyebrow', fix: '删掉这个小标签' }],
      counts: { fail: 1, warn: 0 },
      byRule: { 'eyebrow-above-heading': 1 },
      skipped: [],
    }),
  })
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, deps)
  const slop = result.checks.find((c) => c.id === 'render-slop')
  assert.equal(slop.status, 'fail')
  assert.equal(slop.failures[0].fix, '删掉这个小标签')
  assert.match(m.formatGateResult(result), /FAIL render-slop\/eyebrow-above-heading/)
})

test('visual：有基线且偏离 → 失败；缺基线默认 not-applicable，require_baseline 时失败', async () => {
  const { cwd } = workspace()
  writeUx(cwd)
  const drifted = greenDeps({
    compareWithBaselines: async () => ({
      baselineDir: join(cwd, 'b'),
      written: [],
      compared: [{ pageId: 'p1', title: '页', baseline: 'b.png', diff: { score: 0.9, changed: 120, total: 1200, bbox: null } }],
      missing: [],
    }),
  })
  const failed = await m.runGate(cwd, 'p1', browser, urlFor, {}, drifted)
  assert.equal(failed.checks.find((c) => c.id === 'visual').status, 'fail')

  const missing = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(missing.checks.find((c) => c.id === 'visual').status, 'not-applicable')

  const required = await m.runGate(cwd, 'p1', browser, urlFor, { requireBaseline: true }, greenDeps())
  assert.equal(required.checks.find((c) => c.id === 'visual').status, 'fail')
})

test('motion：未传选择器 → not-applicable；传了就必须真的测到', async () => {
  const { cwd } = workspace()
  writeUx(cwd)
  const skipped = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(skipped.checks.find((c) => c.id === 'motion').status, 'not-applicable')

  const frame = (t) => ({ elapsedMs: t, buffer: Buffer.from([1]), width: 10, height: 10, diff: t === 0 ? 0 : 0.5, bbox: null })
  let calls = 0
  const deps = greenDeps({
    captureMotion: async (b, u, opts, write, label) => {
      calls++
      return {
        label,
        dir: join(cwd, 'm'),
        frames: [{ elapsedMs: 0, diff: 0 }, { elapsedMs: 120, diff: 0.3 }, { elapsedMs: 240, diff: 0.6 }],
        filmstrip: '',
        viewer: '',
        report: '',
        durationMs: 240,
        totalSpan: 10,
      }
    },
  })
  const result = await m.runGate(cwd, 'p1', browser, urlFor, { motionSelector: '#open' }, deps)
  assert.equal(calls, 2, '正常与 reduced 各抓一次')
  assert.equal(result.checks.find((c) => c.id === 'motion').status, 'pass')
})

test('闸门只读：除回执外不改动页面与其他数据', async () => {
  const { cwd } = workspace()
  writeUx(cwd)
  const pageFile = join(cwd, '.tianshu-canvas', 'pages', 'p1.html')
  const projectFile = join(cwd, '.tianshu-canvas', 'project.json')
  const beforePage = sha256(readFileSync(pageFile))
  const beforeProject = sha256(readFileSync(projectFile))
  const uxFile = join(cwd, '.tianshu-canvas', 'audit', 'ux', 'p1-1700000000000-abcdef', 'ux.json')
  const beforeUx = sha256(readFileSync(uxFile))
  await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  assert.equal(sha256(readFileSync(pageFile)), beforePage)
  assert.equal(sha256(readFileSync(projectFile)), beforeProject)
  assert.equal(sha256(readFileSync(uxFile)), beforeUx)
})

test('回执过期检测：改页面后判定为 stale', async () => {
  const { cwd } = workspace()
  writeUx(cwd)
  const result = await m.runGate(cwd, 'p1', browser, urlFor, {}, greenDeps())
  const receipt = m.readGateReceipt(cwd, 'p1')
  assert.ok(receipt)
  assert.equal(m.gateReceiptStale(cwd, 'p1', receipt), false)
  writeFileSync(join(cwd, '.tianshu-canvas', 'pages', 'p1.html'), readFileSync(join(cwd, '.tianshu-canvas', 'pages', 'p1.html'), 'utf8') + '\n<!-- 改动 -->')
  assert.equal(m.gateReceiptStale(cwd, 'p1', receipt), true)
  assert.ok(statSync(result.receiptFile).size > 0)
})
