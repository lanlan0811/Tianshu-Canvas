/**
 * 用户方向确认的服务端回执：/api/confirm 是唯一能把确认来源写成 canvas-ui 的入口。
 *
 * 这里同时守三件事：
 *  - 工具路径（canvas_style action=brief）写出的确认必须标记为 agent，不能冒充用户；
 *  - 没有草稿方向时，画布按钮也不能凭空造出确认；
 *  - 缺自定义头（跨源无法伪造）时请求被拒绝且不落任何数据。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadPlugin, rawFetch, testCredential } from './helpers/host.mjs'

const root = resolve(import.meta.dirname, '..')
const { api, tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
test.after(() => api.dispose())

const run = (name, input, cwd) => tools[name].execute({ input, cwd })

async function workspace() {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-confirm-'))
  const opened = await run('canvas_open', { port: 0 }, cwd)
  assert.ok(!opened.isError, opened.content)
  const parsed = new URL(/http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}#[0-9a-f]{64}/.exec(opened.content)[0])
  const added = await run('canvas_upsert_page', { html: '<!doctype html><html lang="zh-CN"><body><h1>页</h1></body></html>', title: '页' }, cwd)
  const pageId = /id=([A-Za-z0-9_-]+)/.exec(added.content)?.[1]
  assert.ok(pageId, added.content)
  const token = parsed.searchParams.get('ws')
  const scope = parsed.pathname.split('/')[2]
  const base = `${parsed.origin}/w/${scope}/`
  const headers = { 'Content-Type': 'application/json', 'X-Tianshu-Canvas': '1', Authorization: `Bearer ${testCredential(token)}` }
  return { cwd, token, base, headers, pageId }
}

test('工具路径写入的确认来源是 agent，状态回显不得写成「用户已确认」', async () => {
  const { cwd, pageId } = await workspace()
  try {
    await run('canvas_style', { action: 'brief', page_id: pageId, brief: { directionId: 'editorial-narrative' } }, cwd)
    await run('canvas_style', {
      action: 'brief',
      page_id: pageId,
      brief: { confirmation: { confirmed: true, directionId: 'editorial-narrative', reason: '模型认为这个方向更好' } },
    }, cwd)
    const state = await run('canvas_get_state', {}, cwd)
    assert.match(state.content, /模型自述确认（不可作为用户证据/)
    assert.doesNotMatch(state.content, /用户已确认（画布点击）/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('/api/confirm：无草稿方向时 400；有草稿时写 canvas-ui 并可通过 /api/project 读回', async () => {
  const { cwd, token, base, headers, pageId } = await workspace()
  try {
    const early = await rawFetch(`${base}api/confirm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ws: token, pageId }),
    })
    assert.equal(early.status, 400, await early.text())

    await run('canvas_style', { action: 'brief', page_id: pageId, brief: { directionId: 'product-evidence' } }, cwd)
    const ok = await rawFetch(`${base}api/confirm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ws: token, pageId }),
    })
    const okText = await ok.text()
    assert.equal(ok.status, 200, okText)
    const body = JSON.parse(okText)
    assert.equal(body.brief.confirmedDirection.via, 'canvas-ui')
    assert.equal(body.brief.confirmedDirection.directionId, 'product-evidence')

    const projectRes = await rawFetch(`${base}api/project?ws=${token}`, { headers })
    const payload = await projectRes.json()
    assert.equal(payload.pageBriefs[pageId].confirmedDirection.via, 'canvas-ui')

    const state = await run('canvas_get_state', {}, cwd)
    assert.match(state.content, /用户已确认（画布点击）/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('/api/confirm：缺自定义头 → 403（跨源无法伪造），且不落任何数据', async () => {
  const { cwd, token, base, headers, pageId } = await workspace()
  try {
    await run('canvas_style', { action: 'brief', page_id: pageId, brief: { directionId: 'brand-poster' } }, cwd)
    const { 'X-Tianshu-Canvas': _omit, ...noHeader } = headers
    const res = await rawFetch(`${base}api/confirm`, {
      method: 'POST',
      headers: noHeader,
      body: JSON.stringify({ ws: token, pageId }),
    })
    assert.equal(res.status, 403)
    const state = await run('canvas_get_state', {}, cwd)
    assert.match(state.content, /未确认草稿 brand-poster/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
