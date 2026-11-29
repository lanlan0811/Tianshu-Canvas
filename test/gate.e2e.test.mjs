/**
 * 交付闸门的真实浏览器端到端：证明「无人干预闭环」确实成立。
 *
 * 用例刻意只跑两轮 gate（FAIL → 修复 → PASS），因为每轮 gate 会做一次
 * 三视口 review 截图，是本套件里最贵的一步。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadPlugin } from './helpers/host.mjs'
import { resolveTestBrowser } from './helpers/browser.mjs'

const root = resolve(import.meta.dirname, '..')
const browserPath = resolveTestBrowser()
const browserTest = { skip: !browserPath && '未找到浏览器', timeout: 600_000 }
const sha256 = (value) => createHash('sha256').update(value).digest('hex')

/* 第一版：渐变文字 + eyebrow（源码规则与渲染规则各命中一条）。 */
const BAD_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
body{margin:0;background:#faf8f4;color:#1b1b1b;font:16px/1.6 system-ui,sans-serif}
main{max-width:880px;margin:0 auto;padding:80px 24px}
.grad{background:linear-gradient(90deg,#7c3aed,#06b6d4);-webkit-background-clip:text;background-clip:text;color:transparent;font-size:48px;margin:0 0 16px}
.kicker{display:block;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#7c3aed;margin:0 0 10px}
p{margin:0 0 12px;max-width:65ch}
</style></head><body><main>
<span class="kicker">Introducing synergy</span>
<h1 class="grad">重新定义团队协作</h1>
<p>这是正文段落，说明产品做什么。</p>
<button type="button">开始使用</button>
</main></body></html>`

/* 第二版：删掉 eyebrow、渐变文字改成纯色标题（按 gate 的 fix 线索修复）。 */
const GOOD_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
body{margin:0;background:#faf8f4;color:#1b1b1b;font:16px/1.6 system-ui,sans-serif}
main{max-width:880px;margin:0 auto;padding:80px 24px}
h1{font-size:48px;line-height:1.15;margin:0 0 16px;color:#141413}
p{margin:0 0 12px;max-width:65ch}
button{font-size:16px;padding:12px 20px;min-width:44px;min-height:44px}
</style></head><body><main>
<h1>重新定义团队协作</h1>
<p>这是正文段落，说明产品做什么。</p>
<button type="button">开始使用</button>
</main></body></html>`

function writeMinimalUx(cwd, pageId) {
  /* 闸门要求完整 UX 证据链；这里直接构造一份合格记录（与 gate.unit 的写法一致）。 */
  const dir = join(cwd, '.tianshu-canvas', 'audit', 'ux', `${pageId}-1700000000000-abcdef`)
  mkdirSync(dir, { recursive: true })
  const html = readFileSync(join(cwd, '.tianshu-canvas', 'pages', `${pageId}.html`), 'utf8')
  const source = sha256(html)
  const session = { schema: 2, reviewId: `${pageId}-1700000000000-abcdef`, pageId, title: '页', mode: null, outputDir: dir, shots: [], facts: {}, sourceSha256: source, styleId: null, createdAt: '2026-01-01T00:00:00.000Z' }
  writeFileSync(join(dir, 'session.json'), JSON.stringify(session))
  const a = {
    specificity: { verdict: '这一版有明确的产品语气', evidence: ['标题即主张，没有装饰层'] },
    heuristics: Array.from({ length: 10 }, (_, i) => ({ id: `h${i}`, score: 3, keyIssue: '无' })),
    cognitiveLoad: { failed: [] },
    personas: [],
    priorityIssues: [
      { severity: 'P2', what: 'a', why: 'b', fix: 'c' },
      { severity: 'P3', what: 'a', why: 'b', fix: 'c' },
      { severity: 'P3', what: 'a', why: 'b', fix: 'c' },
    ],
    strengths: ['层级清晰'],
    sessionSha256: sha256(JSON.stringify(session)),
    sourceSha256: source,
    recordedAt: '2026-01-01T00:01:00.000Z',
  }
  writeFileSync(join(dir, 'a.json'), JSON.stringify(a))
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ ranAt: '2026-01-01T00:02:00.000Z', pageSha256: source, sessionSha256: sha256(JSON.stringify(session)) }))
  writeFileSync(join(dir, 'ux.json'), JSON.stringify({
    schema: 2,
    reviewId: `${pageId}-1700000000000-abcdef`,
    pageId,
    inputs: { pageSha256: source, aRecordedAt: '2026-01-01T00:01:00.000Z', bRanAt: '2026-01-01T00:02:00.000Z' },
    score: { percent: 75, p0: 0, band: '良好' },
    source: 'model',
    generatedAt: '2026-01-01T00:03:00.000Z',
  }))
}

async function withPlugin(fn) {
  const { api, tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-gate-e2e-'))
  try {
    return await fn({ api, tools, cwd })
  } finally {
    await api.dispose()
    rmSync(cwd, { recursive: true, force: true })
  }
}

test('无人干预闭环：gate FAIL（带可修复线索）→ 按线索修 → gate PASS', browserTest, async () => {
  await withPlugin(async ({ tools, cwd }) => {
    await tools.canvas_open.execute({ input: { port: 0 }, cwd })
    const added = await tools.canvas_upsert_page.execute({ input: { html: BAD_PAGE, title: '闭环页' }, cwd })
    assert.ok(!added.isError, added.content)
    const pageId = /id=([A-Za-z0-9_-]+)/.exec(added.content)?.[1]
    assert.ok(pageId, added.content)
    writeMinimalUx(cwd, pageId)

    const first = await tools.canvas_audit.execute({ input: { action: 'gate', page_id: pageId }, cwd })
    assert.equal(first.isError, true, '有缺陷的页面 gate 必须拒绝交付')
    assert.match(first.content, /^GATE FAIL /)
    assert.match(first.content, /FAIL style-slop\/gradient-text/)
    assert.match(first.content, /FAIL render-slop\/eyebrow-above-heading/)
    assert.match(first.content, /fix: /)
    const receiptRel = /回执 (\S+)$/m.exec(first.content)?.[1]?.trim()
    assert.ok(receiptRel, first.content)
    const receipt = JSON.parse(readFileSync(join(cwd, receiptRel), 'utf8'))
    assert.equal(receipt.verdict, 'fail')
    assert.ok(receipt.checks.find((c) => c.id === 'render-slop').failures.some((f) => f.rule === 'eyebrow-above-heading'))

    /* 按 failures 的 fix 改写页面（这里是模型在真实使用时会做的事）。 */
    const updated = await tools.canvas_upsert_page.execute({ input: { id: pageId, html: GOOD_PAGE }, cwd })
    assert.ok(!updated.isError, updated.content)
    /* 页面版本变了 → 旧评审失效；闸门会因此拒绝交付（改页后必须重审）。 */
    const staleRun = await tools.canvas_audit.execute({ input: { action: 'gate', page_id: pageId }, cwd })
    assert.equal(staleRun.isError, true)
    assert.match(staleRun.content, /FAIL ux\/ux-stale/)
    /* 重审：重新生成与新版页面绑定的评审。 */
    writeMinimalUx(cwd, pageId)

    const second = await tools.canvas_audit.execute({ input: { action: 'gate', page_id: pageId }, cwd })
    assert.equal(second.isError, undefined, second.content)
    assert.match(second.content, /^GATE PASS page=/)
    assert.match(second.content, /审美优秀仍需读图与用户评审/)

    /* get_state 回显回执，且地址与页面版本一致（不过期）。 */
    const state = await tools.canvas_get_state.execute({ input: {}, cwd })
    assert.match(state.content, /交付回执/)
    assert.match(state.content, /PASS/)
    assert.doesNotMatch(state.content, /已过期/)
  })
})

test('gate 拒绝弱化参数（threshold / ignore / style_id 等）', browserTest, async () => {
  await withPlugin(async ({ tools, cwd }) => {
    await tools.canvas_open.execute({ input: { port: 0 }, cwd })
    const added = await tools.canvas_upsert_page.execute({ input: { html: GOOD_PAGE, title: '页' }, cwd })
    const pageId = /id=([A-Za-z0-9_-]+)/.exec(added.content)?.[1]
    for (const weak of [{ threshold: 255 }, { ignore: ['x'] }, { style_id: 'free' }, { update_missing: true }, { min_contrast: 1 }]) {
      const res = await tools.canvas_audit.execute({ input: { action: 'gate', page_id: pageId, ...weak }, cwd })
      assert.equal(res.isError, true, `gate 不应接受 ${JSON.stringify(weak)}`)
      assert.match(res.content, /gate 不接受这些参数/)
    }
  })
})

test('其余 action 仍只报告不失败（"只报告"承诺只对 gate 例外）', browserTest, async () => {
  await withPlugin(async ({ tools, cwd }) => {
    await tools.canvas_open.execute({ input: { port: 0 }, cwd })
    const added = await tools.canvas_upsert_page.execute({ input: { html: BAD_PAGE, title: '缺陷页' }, cwd })
    const pageId = /id=([A-Za-z0-9_-]+)/.exec(added.content)?.[1]
    for (const action of ['contract', 'quality', 'slop']) {
      const res = await tools.canvas_audit.execute({ input: { action, page_id: pageId }, cwd })
      assert.equal(res.isError, undefined, `${action} 不应因为页面质量而 isError：\n${res.content}`)
    }
  })
})
