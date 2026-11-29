/**
 * 渲染级反 slop 的真实浏览器验收（需要 Chrome/Edge，无则跳过）。
 *
 * 两个方向都要证明：
 *  - 合规语料不能误报（精度）——用原创原型跑一遍；
 *  - 硬禁令必须真抓（召回）——构造一个带 eyebrow 的页面必须 FAIL。
 *
 * 只跑 1440 单视口，复用同一插件实例；每个用例结束 dispose（关本地服务）。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadPlugin } from './helpers/host.mjs'
import { resolveTestBrowser } from './helpers/browser.mjs'

const root = resolve(import.meta.dirname, '..')
const browserPath = resolveTestBrowser()
const browserTest = { skip: !browserPath && '未找到浏览器', timeout: 300_000 }

const CLEAN_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
body{margin:0;background:#f7f5f0;color:#1a1a1a;font:16px/1.6 system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:64px 24px}
h1{font-size:40px;line-height:1.2;margin:0 0 24px}
p{margin:0 0 16px;max-width:65ch}
.card{background:#fff;border:1px solid #e5e1d8;padding:20px;margin:24px 0}
</style></head><body><main>
<h1>把阅读计划做成一张纸</h1>
<p>这是正文段落，用来验证合规页面不会被渲染级规则误报。</p>
<div class="card"><p>普通容器，没有圆角、没有阴影、没有渐变。</p></div>
</main></body></html>`

const EYEBROW_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
body{margin:0;background:#0b0b12;color:#f5f5ff;font:16px/1.6 system-ui,sans-serif}
main{max-width:900px;margin:0 auto;padding:96px 24px}
.kicker{display:block;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#a78bfa;margin:0 0 12px}
h1{font-size:56px;line-height:1.1;margin:0}
</style></head><body><main>
<span class="kicker">Introducing the future</span>
<h1>重新发明你的工作流</h1>
</main></body></html>`

async function withPlugin(fn) {
  const { api, tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-slop-e2e-'))
  try {
    return await fn({ api, tools, cwd })
  } finally {
    await api.dispose()
    rmSync(cwd, { recursive: true, force: true })
  }
}

async function addPage(tools, cwd, html, title) {
  const res = await tools.canvas_upsert_page.execute({ input: { html, title }, cwd })
  assert.ok(!res.isError, res.content)
  const id = /id=([A-Za-z0-9_-]+)/.exec(res.content)?.[1]
  assert.ok(id, res.content)
  return id
}

async function runSlop(tools, cwd, pageId) {
  return tools.canvas_audit.execute({ input: { action: 'slop', page_id: pageId }, cwd })
}

test('slop：合规页面零命中（精度）', browserTest, async () => {
  await withPlugin(async ({ tools, cwd }) => {
    await tools.canvas_open.execute({ input: { port: 0 }, cwd })
    const id = await addPage(tools, cwd, CLEAN_PAGE, '合规页')
    const res = await runSlop(tools, cwd, id)
    assert.ok(!res.isError, res.content)
    assert.match(res.content, /合计 fail 0 \/ warn 0/)
    assert.match(res.content, /未发现渲染级 slop 模式/)
  })
})

test('slop：eyebrow 页面必须 FAIL 并给出修复线索（召回）', browserTest, async () => {
  await withPlugin(async ({ tools, cwd }) => {
    await tools.canvas_open.execute({ input: { port: 0 }, cwd })
    const id = await addPage(tools, cwd, EYEBROW_PAGE, 'eyebrow 页')
    const res = await runSlop(tools, cwd, id)
    assert.ok(!res.isError, res.content)
    assert.match(res.content, /eyebrow-above-heading/)
    assert.match(res.content, /\[fail\]/)
    assert.match(res.content, /修复：删掉这个小标签/)
    assert.match(res.content, /合计 fail 1/)
  })
})

test('slop：原创原型不误报（合规语料）', browserTest, async () => {
  await withPlugin(async ({ tools, cwd }) => {
    await tools.canvas_open.execute({ input: { port: 0 }, cwd })
    /* 原型资源返回 { html, css } 两段；拼成自包含页面（CSP 要求内联）。 */
    const compose = (html, css) => {
      const style = `<style>${css ?? ''}</style>`
      if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${style}</head>`)
      return `<!doctype html><html><head><meta charset="utf-8">${style}</head><body>${html}</body></html>`
    }
    const ids = []
    for (const name of ['admin-list', 'article-detail', 'pricing-page']) {
      const res = await tools.canvas_style.execute({ input: { action: 'prototype', prototype_id: name }, cwd })
      if (res.isError) continue
      let parsed
      try {
        parsed = JSON.parse(res.content.slice(res.content.indexOf('{')))
      } catch {
        continue
      }
      if (!parsed?.html) continue
      ids.push(await addPage(tools, cwd, compose(parsed.html, parsed.css), name))
    }
    assert.ok(ids.length >= 1, '至少要取到一份原型样本')
    for (const id of ids) {
      const res = await runSlop(tools, cwd, id)
      assert.ok(!res.isError, res.content)
      assert.match(res.content, /合计 fail 0 /, `原型 ${id} 命中了硬禁令：\n${res.content}`)
    }
  })
})
