/**
 * 独立动效库契约：与交互库平行、互不侵入、可被真实页面注入并生效。
 *
 * 动效库和交互库的分工是硬边界：动效只管「怎么动」，交互只管「怎么响应操作」。
 * 因此这里既验证正向产物，也用负例证明校验器会在两个库互相侵入时失败。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { validateMotions } from '../scripts/design/design-validate.mjs'
import { loadPlugin } from './helpers/host.mjs'

const root = resolve(import.meta.dirname, '..')
const doc = JSON.parse(readFileSync(join(root, 'design-systems', 'motions', 'motions.json'), 'utf8'))
const css = readFileSync(join(root, 'design-systems', 'motions', 'motions.css'), 'utf8')
const js = readFileSync(join(root, 'design-systems', 'motions', 'motions.js'), 'utf8')
const manifest = JSON.parse(readFileSync(join(root, 'dist/design/styles/tianshu-original/tokens.manifest.json'), 'utf8'))

function motionErrors(docValue, cssValue, jsValue) {
  const errors = []
  validateMotions(docValue, cssValue, jsValue, { vars: manifest.vars, componentClasses: manifest.componentClasses }, errors)
  return errors
}

test('真实动效库通过契约校验', () => {
  assert.deepEqual(motionErrors(doc, css, js), [])
})

test('动效库 45 个模式，id 唯一，全部 ts-m- 前缀与 data-ts-m-* 根属性', () => {
  assert.equal(doc.motions.length, 45)
  const ids = new Set()
  const triggers = new Set(['load', 'hover', 'scroll', 'loop', 'interaction'])
  for (const entry of doc.motions) {
    assert.ok(!ids.has(entry.id), `动效 id 重复：${entry.id}`)
    ids.add(entry.id)
    assert.match(entry.rootAttr, /^data-ts-m-/)
    for (const cls of entry.classes) assert.ok(cls.startsWith('ts-m-'), `${entry.id} 的类 ${cls} 不是 ts-m- 前缀`)
    assert.ok(['shorten', 'disable'].includes(entry.reducedMotion))
    assert.ok(triggers.has(entry.trigger), `${entry.id} 的 trigger 非法：${entry.trigger}`)
    assert.ok(entry.skeletonHtml.length > 0)
  }
})

test('动效库与交互库完全独立：动效源码不引用交互运行时与类', () => {
  for (const source of [css, js]) {
    assert.ok(!/tianshu-interactions/.test(source), '动效库不得引用交互运行时')
    assert.ok(!/\bts-i-[a-z]/.test(source), '动效库不得使用交互类')
    assert.ok(!/\bdata-ts-(?!m-)[a-z]/.test(source), '动效库不得使用交互根属性')
  }
  for (const entry of doc.motions) {
    for (const cls of entry.classes) assert.ok(!cls.startsWith('ts-i-'), `${entry.id} 使用了交互类 ${cls}`)
  }
})

test('动效运行时禁用的能力与减少动效策略', () => {
  assert.ok(!/\bfetch\s*\(/.test(js))
  assert.ok(!/localStorage|sessionStorage/.test(js))
  assert.ok(!/https?:\/\//.test(js))
  assert.ok(/prefers-reduced-motion/.test(css), 'motions.css 必须有减少动效块')
  assert.ok(!/(?:^|[;{\s])animation\s*:\s*none/.test(css), '不能用 animation: none（会吞掉 animationend）')
})

test('负例：动效骨架使用交互根属性必须报错', () => {
  const broken = JSON.parse(JSON.stringify(doc))
  broken.motions[0].skeletonHtml = '<div class="ts-m-enter" data-ts-tabs>x</div>'
  assert.ok(motionErrors(broken, css, js).some((e) => e.includes('交互根属性')))
})

test('负例：动效条目声明 ts-i- 类必须报错', () => {
  const broken = JSON.parse(JSON.stringify(doc))
  broken.motions[0].classes.push('ts-i-tabs')
  assert.ok(motionErrors(broken, css, js).some((e) => e.includes('交互类')))
})

test('负例：动效 CSS 使用未定义变量必须报错', () => {
  assert.ok(motionErrors(doc, css + '\n.ts-m-ghost { color: var(--ts-nope); }', js).some((e) => e.includes('未定义的变量')))
})

test('负例：非法 rootAttr 与重复 id 必须报错', () => {
  const broken = JSON.parse(JSON.stringify(doc))
  broken.motions[0].rootAttr = 'data-ts-enter'
  broken.motions.push({ ...broken.motions[1] })
  const errors = motionErrors(broken, css, js)
  assert.ok(errors.some((e) => e.includes('data-ts-m-*')))
  assert.ok(errors.some((e) => e.includes('重复')))
})

test('负例：非法 trigger 与重复 rootAttr 必须报错', () => {
  const broken = JSON.parse(JSON.stringify(doc))
  broken.motions[0].trigger = 'click'
  broken.motions[1].rootAttr = broken.motions[0].rootAttr
  const errors = motionErrors(broken, css, js)
  assert.ok(errors.some((e) => e.includes('trigger')))
  assert.ok(errors.some((e) => e.includes('rootAttr 重复')))
})

test('注入链路：只写根属性、不写类也能识别（view-fade 纯 CSS 注入，不带运行时）', async () => {
  const { tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-motion-root-'))
  try {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    const html = '<html><head></head><body><section data-ts-m-view-fade>滚动淡现</section></body></html>'
    const r = await tools.canvas_upsert_page.execute({ input: { html, title: '根属性页' }, cwd })
    const id = r.content.match(/id=([\w-]+)/)[1]
    const saved = readFileSync(join(cwd, '.tianshu-canvas', 'pages', `${id}.html`), 'utf8')
    assert.ok(saved.includes('<style id="tianshu-motions"'), '只用根属性也应注入动效样式')
    assert.ok(!saved.includes('<script id="tianshu-motions"'), '滚动时间线是纯 CSS，不应注入运行时')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('注入链路：只用动效的页面注入 motions.css；纯 CSS 动效不注入运行时', async () => {
  const { tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-motion-'))
  try {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    const html = '<html><head></head><body><div class="ts-m-enter" data-ts-m-enter>标题</div><div class="ts-m-pulse" data-ts-m-pulse></div></body></html>'
    const r = await tools.canvas_upsert_page.execute({ input: { html, title: '动效页' }, cwd })
    const id = r.content.match(/id=([\w-]+)/)[1]
    const saved = readFileSync(join(cwd, '.tianshu-canvas', 'pages', `${id}.html`), 'utf8')
    assert.ok(saved.includes('<style id="tianshu-motions"'), '应注入动效样式')
    assert.ok(!saved.includes('<script id="tianshu-motions"'), '纯 CSS 动效不应注入运行时')
    assert.ok(!saved.includes('id="tianshu-interactions"'), '未用交互不应注入交互运行时')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('注入链路：用到 rise-in 时注入动效运行时，且与交互运行时互不重复', async () => {
  const { tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-motion-js-'))
  try {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    const html = '<html><head></head><body><div class="ts-m-rise" data-ts-m-rise>区块</div><div class="ts-tabs" data-ts-tabs><button class="ts-tab" data-ts-tab="a">A</button></div><div data-ts-panel="a">A</div></body></html>'
    const r = await tools.canvas_upsert_page.execute({ input: { html, title: '动效+交互' }, cwd })
    const id = r.content.match(/id=([\w-]+)/)[1]
    const saved = readFileSync(join(cwd, '.tianshu-canvas', 'pages', `${id}.html`), 'utf8')
    assert.ok(saved.includes('<script id="tianshu-motions"'), 'rise-in 需要动效运行时')
    assert.ok(saved.includes('<script id="tianshu-interactions"'), 'tabs 需要交互运行时')
    // 两份运行时各注入一次，互不覆盖
    assert.equal(saved.split('id="tianshu-motions"').length - 1, 2, 'motions 样式 + 脚本各一处')
    assert.equal(saved.split('id="tianshu-interactions"').length - 1, 2, 'interactions 样式 + 脚本各一处')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('canvas_style action=motion 取骨架，未知 id 报错', async () => {
  const { tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-motion-get-'))
  try {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    const one = await tools.canvas_style.execute({ input: { action: 'motion', motion_id: 'enter-blur' }, cwd })
    assert.ok(!one.isError, one.content)
    assert.ok(one.content.includes('data-ts-m-enter'))
    const bad = await tools.canvas_style.execute({ input: { action: 'motion', motion_id: 'nope' }, cwd })
    assert.equal(bad.isError, true)
    const list = await tools.canvas_style.execute({ input: { action: 'get' }, cwd })
    assert.match(list.content, /动效库（45，独立于交互库）/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
