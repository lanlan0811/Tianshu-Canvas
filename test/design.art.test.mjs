/**
 * 独立装饰风格库契约：目录完整性、作用域、注入幂等、工具、lint 与导出。
 *
 * 装饰风格与 token 风格是两条正交的轴：
 *   - token 风格决定颜色/字体/圆角/阴影；
 *   - 装饰风格只做纹理/构图/构件，颜色全部来自 --ts-* 变量。
 * 因此这里既验证正向产物，也用负例证明校验器会拒绝越界 CSS。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import test from 'node:test'
import { validateArtStyles } from '../scripts/design/art-validate.mjs'
import { loadPlugin } from './helpers/host.mjs'

const root = resolve(import.meta.dirname, '..')
const artDir = join(root, 'design-systems', 'art-styles')
const doc = JSON.parse(readFileSync(join(artDir, 'index.json'), 'utf8'))
const manifest = JSON.parse(readFileSync(join(root, 'dist/design/styles/tianshu-original/tokens.manifest.json'), 'utf8'))
const cssById = Object.fromEntries(
  doc.artStyles.map((s) => [s.id, readFileSync(join(artDir, `${s.id}.css`), 'utf8')]),
)

function artErrors(docValue, cssValue) {
  const errors = []
  validateArtStyles(docValue, cssValue, manifest, errors)
  return errors
}

test('装饰风格目录：5 套、id 唯一、rootAttr 与 id 一致、类与 CSS 一一对应', () => {
  assert.equal(doc.schemaVersion, 1)
  assert.ok(doc.notice.includes('无隶属'), '必须声明与品牌无隶属关系')
  assert.deepEqual(doc.artStyles.map((s) => s.id), ['pixel', 'constructivist', 'contour', 'industrial', 'abstract'])
  const classes = new Set()
  for (const style of doc.artStyles) {
    assert.equal(style.rootAttr, `data-ts-as-${style.id}`)
    assert.ok(style.name && style.tagline && style.description)
    assert.ok(Array.isArray(style.swatches) && style.swatches.length > 0)
    const css = cssById[style.id]
    const defined = new Set([...css.matchAll(/\.(ts-as-[A-Za-z0-9_-]+)/g)].map((m) => m[1]))
    assert.deepEqual([...defined].sort(), [...style.classes].sort(), `${style.id} 的类与 CSS 定义必须一致`)
    for (const cls of style.classes) {
      assert.ok(!classes.has(cls), `装饰类重复：${cls}`)
      classes.add(cls)
    }
  }
  assert.deepEqual(artErrors(doc, cssById), [])
})

test('装饰风格 CSS：全静态、无 hex/外链/url()/脚本，每条选择器都带作用域', () => {
  for (const [id, css] of Object.entries(cssById)) {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '')
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(body), `${id} 不得出现裸 hex`)
    assert.ok(!/https?:\/\//.test(body), `${id} 不得出现外链`)
    assert.ok(!/url\s*\(/i.test(body), `${id} 不得使用 url()`)
    assert.ok(!/@import/i.test(body), `${id} 不得使用 @import`)
    assert.ok(!/@keyframes|animation\s*:/i.test(body), `${id} 不得包含动画`)
    for (const selector of topLevelSelectorLists(body)) {
      assert.match(
        selector,
        /^:where\(\[data-ts-as-[a-z0-9-]+\],\s*\[data-ts-as-project="[a-z0-9-]+"\]\)/,
        `${id} 的选择器缺少作用域：${selector.slice(0, 60)}`,
      )
    }
  }
})

/** 抽出每个规则块的顶层选择器列表（按括号配对，忽略 :where() 里的逗号与大括号）。 */
function topLevelSelectorLists(css) {
  const out = []
  let start = 0
  let depth = 0
  let paren = 0
  let quote = ''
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
      const selector = css.slice(start, i).trim()
      if (selector) out.push(selector)
      depth++
    } else if (ch === '}' && paren === 0) {
      depth = Math.max(0, depth - 1)
      if (depth === 0) start = i + 1
    }
  }
  return out
}

test('负例：art CSS 写 hex / 外链 / 未登记类 / 缺作用域 / 动画必须报错', () => {
  const ghost = { ...cssById, pixel: cssById.pixel + '\n.pixel-ghost { color: #fff; }\n' }
  assert.ok(artErrors(doc, ghost).some((e) => e.includes('作用域')))
  const unregistered = { ...cssById, pixel: cssById.pixel + '\n:where([data-ts-as-pixel], [data-ts-as-project="pixel"]) .ts-as-pixel-ghost { color: var(--ts-color-text-primary); }\n' }
  assert.ok(artErrors(doc, unregistered).some((e) => e.includes('未登记')))
  const hex = { ...cssById, pixel: cssById.pixel.replace('var(--ts-color-bg-surface)', '#ffffff') }
  assert.ok(artErrors(doc, hex).some((e) => e.includes('hex')))
  const anim = { ...cssById, pixel: cssById.pixel + '\n:where([data-ts-as-pixel]) .ts-as-pixel-badge { animation: x 1s; }\n' }
  assert.ok(artErrors(doc, anim).some((e) => e.includes('动画')))
  const unknownVar = { ...cssById, pixel: cssById.pixel.replace('var(--ts-color-bg-surface)', 'var(--ts-nope)') }
  assert.ok(artErrors(doc, unknownVar).some((e) => e.includes('未定义的 token')))
})

async function withWorkspace(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-art-'))
  try {
    return await fn(cwd)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

const { tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)

test('工具：action=art list / get / set / free，未知 id 报错，工具仍为 9 个', async () => {
  await withWorkspace(async (cwd) => {
    const list = await tools.canvas_style.execute({ input: { action: 'art' }, cwd })
    assert.ok(!list.isError, list.content)
    for (const id of ['pixel', 'constructivist', 'contour', 'industrial', 'abstract']) {
      assert.ok(list.content.includes(id), `list 缺少 ${id}`)
    }
    const one = await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'contour' }, cwd })
    assert.ok(!one.isError, one.content)
    assert.ok(one.content.includes('data-ts-as-contour'))
    assert.ok(one.content.includes('ts-as-contour-lines'))

    const bad = await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'nope' }, cwd })
    assert.equal(bad.isError, true)

    // 未锁定 token 风格时拒绝锁定装饰风格（变量会悬空）。
    const tooEarly = await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'industrial', set_current: true }, cwd })
    assert.equal(tooEarly.isError, true)
    assert.ok(tooEarly.content.includes('token 风格'))

    // 解除锁定必须显式 set_current=true，避免误解锁。
    const noFlag = await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'free' }, cwd })
    assert.equal(noFlag.isError, true)

    const toolNames = Object.keys(tools)
    assert.equal(toolNames.length, 9, `工具数量必须保持 9 个：${toolNames.join(',')}`)
  })
})

test('注入：项目级锁定 → 全量重写；解锁 → 属性与块干净移除；幂等', async () => {
  await withWorkspace(async (cwd) => {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    const html = '<html><head></head><body><div class="ts-card ts-as-industrial-panel">x</div></body></html>'
    const r = await tools.canvas_upsert_page.execute({ input: { html, title: '面板' }, cwd })
    const id = r.content.match(/id=([\w-]+)/)[1]
    const file = join(cwd, '.tianshu-canvas', 'pages', `${id}.html`)

    const locked = await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'industrial', set_current: true }, cwd })
    assert.ok(!locked.isError, locked.content)
    const saved = readFileSync(file, 'utf8')
    assert.ok(saved.includes('<style id="tianshu-art"'), '应注入装饰样式块')
    assert.ok(saved.includes('data-ts-as-project="industrial"'), '应写入项目级属性')
    assert.ok(saved.includes('<!--tianshu-art:start'), '应带注入块标记')
    assert.ok(saved.indexOf('tianshu-art:start') < saved.indexOf('</head>'), '装饰块必须在 head 内')

    // 幂等：再锁一次字节不变。
    await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'industrial', set_current: true }, cwd })
    assert.equal(readFileSync(file, 'utf8'), saved)

    const freed = await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'free', set_current: true }, cwd })
    assert.ok(!freed.isError, freed.content)
    const cleaned = readFileSync(file, 'utf8')
    assert.ok(!cleaned.includes('tianshu-art'), '解锁后不得残留装饰块')
    assert.ok(!cleaned.includes('data-ts-as-project'), '解锁后不得残留项目级属性')

    // 项目锁存在，画布任何写入都不能丢锁。
    const state = await tools.canvas_get_state.execute({ input: {}, cwd })
    assert.ok(!state.content.includes('装饰风格：'), '解锁后不应显示装饰风格')
  })
})

test('注入：页面级标记自动注入；data-ts-as-* 不再被误判为缺交互运行时', async () => {
  await withWorkspace(async (cwd) => {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    const html = '<html><head></head><body><section data-ts-as-pixel><div class="ts-card ts-as-pixel-frame">像素</div></section></body></html>'
    const r = await tools.canvas_upsert_page.execute({ input: { html, title: '像素页' }, cwd })
    const id = r.content.match(/id=([\w-]+)/)[1]
    const saved = readFileSync(join(cwd, '.tianshu-canvas', 'pages', `${id}.html`), 'utf8')
    assert.ok(saved.includes('<style id="tianshu-art"'), '页面级标记应触发注入')
    assert.ok(saved.includes('art=pixel'), '注入块应记录 art=pixel')
    assert.ok(!saved.includes('id="tianshu-interactions"'), '装饰标记不应触发交互运行时')

    const check = await tools.canvas_check_style.execute({ input: { page_id: id }, cwd })
    assert.ok(!check.isError, check.content)
    assert.ok(check.content.includes('未发现不符合项'), `合法装饰类不应报错：\n${check.content}`)

    const audit = await tools.canvas_audit.execute({ input: { action: 'contract', page_id: id }, cwd })
    assert.ok(!audit.isError, audit.content)
    assert.ok(!audit.content.includes('契约外类'), audit.content)

    // 项目级锁定后页面级标记保留；解锁项目级时页面回到完全无装饰。
    await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'contour', set_current: true }, cwd })
    const locked = readFileSync(join(cwd, '.tianshu-canvas', 'pages', `${id}.html`), 'utf8')
    assert.ok(locked.includes('data-ts-as-pixel'), '项目级锁定不应删除页面级标记')
    assert.ok(locked.includes('art=pixel,contour') || locked.includes('art=contour,pixel'), locked.match(/art=[a-z,]+/)?.[0] ?? '')
    await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'free', set_current: true }, cwd })
    const freed = readFileSync(join(cwd, '.tianshu-canvas', 'pages', `${id}.html`), 'utf8')
    assert.ok(!freed.includes('data-ts-as-'), '解除锁定后页面级标记也应清除')
    assert.ok(!freed.includes('tianshu-art'), '解除锁定后不得残留装饰块')
  })
})

test('lint：非法装饰类、缺注入、双标记都要报错', async () => {
  await withWorkspace(async (cwd) => {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    const bad = await tools.canvas_check_style.execute({
      input: { html: '<html><head></head><body><div class="ts-as-pixel-ghost">x</div></body></html>', style_id: 'deepseek-harness' },
      cwd,
    })
    assert.ok(bad.content.includes('装饰类不在装饰风格目录中'), bad.content)

    const missing = await tools.canvas_check_style.execute({
      input: { html: '<html><head></head><body><div data-ts-as-pixel>x</div></body></html>', style_id: 'deepseek-harness' },
      cwd,
    })
    assert.ok(missing.content.includes('缺少装饰样式块'), missing.content)

    const double = await tools.canvas_check_style.execute({
      input: { html: '<html><head></head><body><div data-ts-as-pixel data-ts-as-contour>x</div></body></html>', style_id: 'deepseek-harness' },
      cwd,
    })
    assert.ok(double.content.includes('一页最多使用一种页面级装饰标记'), double.content)
  })
})

test('lint / 规则引擎：art 注入块被掩码，装饰 CSS 不会被误报为作者页面样式', async () => {
  await withWorkspace(async (cwd) => {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    // 等高线的重复渐变与工业斜纹在规则引擎里命中过 `repeating-stripes-gradient`；
    // 像素风的裸描边在风格规则里会命中 spacing/color —— 都只应出现在注入块里，不得报给作者。
    const html = '<html><head></head><body><section class="ts-as-contour-lines ts-as-industrial-hazard">x</section><div class="ts-card ts-as-pixel-frame">卡片</div></body></html>'
    const r = await tools.canvas_upsert_page.execute({ input: { html, title: '装饰掩码' }, cwd })
    const id = r.content.match(/id=([\w-]+)/)[1]
    const check = await tools.canvas_check_style.execute({ input: { page_id: id }, cwd })
    assert.ok(!check.isError, check.content)
    assert.ok(!/repeating-stripes-gradient|codex-grid-background/.test(check.content), `装饰注入块不应触发工艺规则：\n${check.content}`)
    assert.ok(check.content.includes('未发现不符合项'), check.content)
  })
})

test('导出 ZIP：页面保留 art 块，交互资产判断不被误触发', async () => {
  await withWorkspace(async (cwd) => {
    await tools.canvas_style.execute({ input: { action: 'set', style_id: 'deepseek-harness' }, cwd })
    const html = '<html><head></head><body><div class="ts-card ts-as-contour-card" data-ts-m-view-fade>等高线</div></body></html>'
    await tools.canvas_upsert_page.execute({ input: { html, title: '导出页' }, cwd })
    await tools.canvas_style.execute({ input: { action: 'art', art_style_id: 'contour', set_current: true }, cwd })

    const open = await tools.canvas_open.execute({ input: { port: 0 }, cwd })
    assert.ok(!open.isError, open.content)
    const m = open.content.match(/http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}/)
    assert.ok(m, `未返回合法 URL: ${open.content}`)
    const token = new URL(m[0]).searchParams.get('ws')
    const base = new URL(m[0]).origin
    const zipRes = await fetch(`${base}/api/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tianshu-Canvas': '1' },
      body: JSON.stringify({ ws: token, kind: 'zip' }),
    })
    assert.equal(zipRes.status, 200)
    const payload = await zipRes.json()
    assert.ok(payload.ok, JSON.stringify(payload))
    const zipFile = payload.files.find((f) => f.name.endsWith('.zip'))
    assert.ok(zipFile, '应产出 ZIP')

    const entries = zipEntries(readFileSync(zipFile.path))
    const names = [...entries.keys()]
    const pageName = names.find((n) => n.startsWith('pages/'))
    assert.ok(pageName, 'ZIP 应包含页面文件')
    const pageHtml = entries.get(pageName).toString('utf8')
    assert.ok(pageHtml.includes('id="tianshu-art"'), '导出页应保留装饰样式块')
    assert.ok(!names.includes('assets/interactions.css'), '装饰与动效标记不应触发交互资产')
    assert.ok(names.includes('assets/motions.css'), '动效会被单独导出')
  })
})

/** 最小 ZIP 中央目录解析：只取文件名 → 内容（导出 ZIP 用 deflate 或 store）。 */
function zipEntries(bytes) {
  const entries = new Map()
  let eocd = -1
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  assert.ok(eocd >= 0, '不是合法 ZIP')
  const count = bytes.readUInt16LE(eocd + 10)
  let offset = bytes.readUInt32LE(eocd + 16)
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50)
    const method = bytes.readUInt16LE(offset + 10)
    const compressed = bytes.readUInt32LE(offset + 20)
    const nameLen = bytes.readUInt16LE(offset + 28)
    const extraLen = bytes.readUInt16LE(offset + 30)
    const commentLen = bytes.readUInt16LE(offset + 32)
    const localOffset = bytes.readUInt32LE(offset + 42)
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLen)
    const localNameLen = bytes.readUInt16LE(localOffset + 26)
    const localExtraLen = bytes.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const raw = bytes.subarray(dataStart, dataStart + compressed)
    entries.set(name, method === 0 ? raw : inflateRawSync(raw))
    offset += 46 + nameLen + extraLen + commentLen
  }
  return entries
}
