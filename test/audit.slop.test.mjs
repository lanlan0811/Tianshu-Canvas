/**
 * 渲染级反 slop 判定的纯逻辑测试（零浏览器）。
 *
 * analyzeSlop 只吃采集证据，因此可以直接构造 SlopRawScan。
 * 重点是两条边界：硬禁令（eyebrow）不能漏，合规版式不能误报。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const apiDir = mkdtempSync(join(tmpdir(), 'tsc-slop-unit-'))
await build({
  stdin: { contents: "export * from './src/audit/slop.ts';", resolveDir: root },
  outfile: join(apiDir, 'slop.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  logLevel: 'silent',
})
const m = await import(pathToFileURL(join(apiDir, 'slop.mjs')).href)
test.after(() => rmSync(apiDir, { recursive: true, force: true }))

const VIEWPORT = { width: 1440, height: 900 }

function item(overrides = {}) {
  return {
    tag: 'p',
    selector: 'main > p',
    snippet: '<p>正文</p>',
    text: '正文',
    textChars: 2,
    rect: { x: 100, y: 200, w: 600, h: 24 },
    fontSize: 16,
    fontWeight: 400,
    letterSpacing: 0,
    textTransform: 'none',
    backgroundColor: 'rgba(0, 0, 0, 0)',
    backgroundImage: 'none',
    boxShadow: 'none',
    radius: 0,
    isHeading: false,
    headingLevel: 0,
    insideNav: false,
    insideLabel: false,
    childElementCount: 0,
    parentSelector: 'main',
    textAlign: 'left',
    ...overrides,
  }
}

function surface(overrides = {}) {
  return {
    selector: 'main > section',
    rect: { x: 0, y: 0, w: 1200, h: 600 },
    area: 720000,
    backgroundColor: 'rgb(255, 255, 255)',
    backgroundImage: 'none',
    boxShadow: 'none',
    radius: 0,
    textChars: 0,
    tag: 'section',
    ...overrides,
  }
}

function scan(items, surfaces = [], extra = {}) {
  return {
    elements: items.length,
    items,
    surfaces,
    headings: items.filter((i) => i.isHeading).map((i) => ({ level: i.headingLevel, rect: i.rect, selector: i.selector, fontSize: i.fontSize })),
    skipped: [],
    viewport: VIEWPORT,
    ...extra,
  }
}

const rulesOf = (report) => report.issues.map((i) => i.rule)

/* ---------------- eyebrow：量表里唯一的硬禁令 ---------------- */

const heading = item({ tag: 'h1', selector: 'main > h1', isHeading: true, headingLevel: 1, rect: { x: 100, y: 200, w: 600, h: 60 }, fontSize: 48, text: '标题', textChars: 2 })

test('硬禁令：标题上方的宽字距小标签必须 FAIL', () => {
  const kicker = item({
    selector: 'main > span.kicker',
    rect: { x: 100, y: 160, w: 120, h: 18 },
    fontSize: 12,
    letterSpacing: 1.2, // 0.1em
    text: 'PRODUCT LAUNCH',
    textChars: 14,
  })
  const report = m.analyzeSlop(scan([kicker, heading]))
  assert.deepEqual(rulesOf(report), ['eyebrow-above-heading'])
  assert.equal(report.issues[0].severity, 'fail')
  assert.ok(report.issues[0].fix.includes('删掉'))
})

test('硬禁令：全大写或明显更小的标签也算 eyebrow', () => {
  const caps = item({ selector: 'main > span.caps', rect: { x: 100, y: 162, w: 100, h: 16 }, fontSize: 12, textTransform: 'uppercase', text: 'NEW', textChars: 3 })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([caps, heading]))), ['eyebrow-above-heading'])
  const tiny = item({ selector: 'main > span.tiny', rect: { x: 100, y: 170, w: 100, h: 14 }, fontSize: 10, text: '新品', textChars: 2 })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([tiny, heading]))), ['eyebrow-above-heading'])
})

test('硬禁令不误报：导航内、label 内、标题下方、普通同尺寸文本都不算', () => {
  const base = item({ rect: { x: 100, y: 160, w: 120, h: 18 }, fontSize: 12, letterSpacing: 1.2, text: 'PRODUCT' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([{ ...base, insideNav: true }, heading]))), [])
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([{ ...base, insideLabel: true }, heading]))), [])
  // 在标题下方 → 不是 eyebrow
  const below = { ...base, rect: { x: 100, y: 280, w: 120, h: 18 } }
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([heading, below]))), [])
  // 与标题同字号、无字距、非大写 → 不是 eyebrow
  const plain = item({ rect: { x: 100, y: 160, w: 120, h: 18 }, fontSize: 48, text: '副标题' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([plain, heading]))), [])
  // 紧跟 h4-h6 不判（只对 h1-h3 生效）
  const h4 = { ...heading, tag: 'h4', selector: 'main > h4', headingLevel: 4 }
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([base, h4]))), [])
})

/* ---------------- 其余 warn 级模式 ---------------- */

test('零偏移彩色光晕命中；带偏移或中性色不命中', () => {
  const glow = item({ selector: 'main > .card', boxShadow: 'rgba(124, 58, 237, 0.55) 0px 0px 40px 0px' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([glow]))), ['colored-glow'])
  const offset = item({ selector: 'main > .card', boxShadow: 'rgba(124, 58, 237, 0.55) 0px 8px 40px 0px' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([offset]))), [])
  const neutral = item({ selector: 'main > .card', boxShadow: 'rgba(0, 0, 0, 0.2) 0px 0px 40px 0px' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([neutral]))), [])
})

test('大面积无文字渐变命中；有文字或面积不足不命中', () => {
  const big = surface({ backgroundImage: 'linear-gradient(135deg, rgb(80, 40, 200), rgb(20, 200, 180))' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([], [big]))), ['large-gradient-surface'])
  const withText = surface({ backgroundImage: 'linear-gradient(135deg, rgb(80, 40, 200), rgb(20, 200, 180))', textChars: 40 })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([], [withText]))), [])
  const small = surface({ area: 40000, rect: { x: 0, y: 0, w: 300, h: 133 }, backgroundImage: 'linear-gradient(135deg, rgb(80, 40, 200), rgb(20, 200, 180))' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([], [small]))), [])
})

test('同质卡片墙：6 个同圆角同阴影同底色的卡片命中；5 个不命中', () => {
  const card = (i) => surface({ selector: `main > .card-${i}`, rect: { x: 100 * i, y: 300, w: 200, h: 150 }, area: 30000, radius: 12, boxShadow: 'rgba(0, 0, 0, 0.1) 0px 4px 12px 0px', backgroundColor: 'rgb(255, 255, 255)' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([], [1, 2, 3, 4, 5].map(card)))), [])
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([], [1, 2, 3, 4, 5, 6].map(card)))), ['uniform-card-chrome'])
})

test('药丸标签堆叠：同父 4 个全圆角短标签命中；普通标签不命中', () => {
  const pill = (i) => item({ selector: `main > .tag-${i}`, radius: 999, text: '标签', textChars: 2, parentSelector: 'main > .tags' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([pill(1), pill(2), pill(3)]))), [])
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([pill(1), pill(2), pill(3), pill(4)]))), ['pill-spam'])
  const plain = (i) => item({ selector: `main > .tag-${i}`, radius: 4, text: '标签', textChars: 2, parentSelector: 'main > .tags' })
  assert.deepEqual(rulesOf(m.analyzeSlop(scan([plain(1), plain(2), plain(3), plain(4)]))), [])
})

test('空扫描必须显式标记，不能当通过', () => {
  const report = m.analyzeSlop({ elements: 0, items: [], surfaces: [], headings: [], skipped: [], viewport: VIEWPORT })
  assert.deepEqual(report.issues, [])
  assert.ok(report.skipped.some((s) => s.includes('没有可渲染元素')))
})

test('read / operate 下装饰类模式降级为 warn，但 eyebrow 仍是 fail', () => {
  const glow = item({ selector: 'main > .card', boxShadow: 'rgba(124, 58, 237, 0.55) 0px 0px 40px 0px' })
  const report = m.analyzeSlop(scan([glow]), { mode: 'operate' })
  assert.equal(report.issues[0].severity, 'warn')
  const kicker = item({ selector: 'main > span.kicker', rect: { x: 100, y: 160, w: 120, h: 18 }, fontSize: 12, letterSpacing: 1.2, text: 'PRODUCT' })
  const eyebrowReport = m.analyzeSlop(scan([kicker, heading]), { mode: 'operate' })
  assert.equal(eyebrowReport.issues[0].severity, 'fail')
})

test('颜色与阴影解析：rgba 与多层阴影取第一层', () => {
  assert.deepEqual(m.parseColor('rgba(10, 20, 30, 0.5)'), { r: 10, g: 20, b: 30, a: 0.5 })
  assert.equal(m.parseColor('oklch(0.5 0.1 200)'), null)
  const shadow = m.parseShadow('rgba(0, 0, 0, 0.2) 0px 4px 12px 0px, rgb(255, 0, 0) 0px 0px 6px 0px')
  assert.equal(shadow.offsetY, 4)
  assert.equal(shadow.blur, 12)
  assert.equal(shadow.color.a, 0.2)
  assert.equal(m.parseShadow('none'), null)
})
