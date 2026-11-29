/**
 * UX 三段式评审的纯逻辑测试（零浏览器）。
 *
 * 覆盖：量表校验（A 结论合规性）、算分（n/a 分母重算与百分比判档）、
 * 模板不含检测结论、B 阶段门禁、报告骨架的结构完整性。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const apiDir = mkdtempSync(join(tmpdir(), 'tsc-ux-unit-'))
await build({
  stdin: { contents: "export { validateAssessment, scoreAssessment, loadRubric, uxSynthesize, readAssessment, readSession } from './src/audit/ux.ts'", resolveDir: root },
  outfile: join(apiDir, 'ux.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  logLevel: 'silent',
})
// 与 dist 同构：bundle 的 import.meta.url 指向临时目录，因此把量表放到它旁边的 design/ 下。
mkdirSync(join(apiDir, 'design', 'rubrics'), { recursive: true })
writeFileSync(join(apiDir, 'design', 'rubrics', 'ux-review.json'), readFileSync(join(root, 'design-systems', 'rubrics', 'ux-review.json')))
const m = await import(pathToFileURL(join(apiDir, 'ux.mjs')).href)
test.after(() => rmSync(apiDir, { recursive: true, force: true }))

const rubric = m.loadRubric()

const sha256 = (value) => createHash('sha256').update(value).digest('hex')

/**
 * 造一套 schema 2 的三段证据：页面 HTML、session.json、a.json、b.json 的哈希互相对得上。
 * 任何一项被改写都会让 uxSynthesize 拒绝（这是被测行为本身）。
 */
function writeEvidence(cwd, { reviewId = 'p1-1700000000000-abcdef', mode = 'operate', title = '页', a = assessment(), b = {} } = {}) {
  const dir = join(cwd, '.tianshu-canvas', 'audit', 'ux', reviewId)
  mkdirSync(dir, { recursive: true })
  const pages = join(cwd, '.tianshu-canvas', 'pages')
  mkdirSync(pages, { recursive: true })
  const html = '<!doctype html><html><body><h1>页面</h1></body></html>'
  writeFileSync(join(pages, 'p1.html'), html)
  const sourceSha256 = sha256(html)
  const session = {
    schema: 2,
    reviewId,
    pageId: 'p1',
    title,
    mode,
    outputDir: dir,
    shots: [{ width: 1440, height: 1000, path: join(dir, 'shot.png'), bytes: 1 }],
    facts: { viewport: '1440×1000', content: '1440×2000', elements: 10, headings: 2, controls: 3, fontStatus: 'ready', reducedMotion: true, internalScrollRegions: 0 },
    sourceSha256,
    styleId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
  writeFileSync(join(dir, 'session.json'), JSON.stringify(session))
  const aJson = { ...a, sessionSha256: sha256(JSON.stringify(session)), sourceSha256, recordedAt: '2026-01-01T00:01:00.000Z' }
  writeFileSync(join(dir, 'a.json'), JSON.stringify(aJson))
  const aBytes = readFileSync(join(dir, 'a.json'))
  const bJson = {
    contract: { score: 0.95, total: 2, byRule: { color: 2 }, unknownVars: [], unknownClasses: [], missingInteractionRuntime: false },
    a11y: { counts: { error: 1, warning: 2, info: 0 }, byRule: { contrast: 1 }, skipped: [] },
    quality: { counts: { warning: 1, advisory: 0 }, byRule: { 'tiny-text': 1 }, skipped: [] },
    review: { issues: [{ rule: 'horizontal-overflow', severity: 'error', message: '横向溢出', width: 1440 }], limitations: ['客观几何不判断审美。'] },
    ranAt: '2026-01-01T00:02:00.000Z',
    pageSha256: sourceSha256,
    aSha256: sha256(aBytes),
    aSessionSha256: aJson.sessionSha256,
    sessionSha256: sha256(JSON.stringify(session)),
    styleId: null,
    ...b,
  }
  writeFileSync(join(dir, 'b.json'), JSON.stringify(bJson))
  return { dir, session, aJson, bJson, reviewId, sourceSha256 }
}

/** 造一份合规的 A 结论，允许局部覆盖。 */
function assessment(over = {}) {
  return {
    specificity: { verdict: '设计对本品类成立，但换到邻近产品仍可用', evidence: ['版面结构是通用仪表盘骨架'] },
    heuristics: rubric.heuristics.map((h, index) => ({
      id: h.id,
      score: index === 9 ? 'n/a' : 3,
      ...(index === 9 ? { reason: '内部工具没有帮助文档' } : {}),
      keyIssue: index === 0 ? '保存后没有确认反馈' : '无重大问题',
    })),
    cognitiveLoad: { failed: ['chunking'] },
    personas: [
      { id: 'alex', redFlags: ['没有批量操作'] },
      { id: 'sam', redFlags: ['焦点环在表格里不可见'] },
    ],
    priorityIssues: [
      { severity: 'P1', what: '保存无反馈', why: '用户不知道是否成功', fix: '加行内确认' },
      { severity: 'P2', what: '表格焦点不可见', why: '键盘用户会迷路', fix: '补 focus-visible' },
      { severity: 'P3', what: '空状态缺引导', why: '首次使用会卡住', fix: '加创建入口' },
    ],
    strengths: ['信息层级清晰'],
    ...over,
  }
}

test('合规的 A 结论通过校验', () => {
  assert.deepEqual(m.validateAssessment(assessment(), rubric), [])
})

test('缺一条启发式评分必须报错', () => {
  const bad = assessment()
  bad.heuristics = bad.heuristics.slice(0, 9)
  const errors = m.validateAssessment(bad, rubric)
  assert.ok(errors.some((e) => e.includes('缺少启发式评分')), errors.join('|'))
})

test('非 interpretive 项标 n/a 必须报错', () => {
  const bad = assessment()
  bad.heuristics[0] = { id: bad.heuristics[0].id, score: 'n/a', reason: '不想评', keyIssue: '—' }
  const errors = m.validateAssessment(bad, rubric)
  assert.ok(errors.some((e) => e.includes('不允许标记 n/a')), errors.join('|'))
})

test('标 n/a 但没写理由必须报错', () => {
  const bad = assessment()
  bad.heuristics[9] = { id: bad.heuristics[9].id, score: 'n/a', keyIssue: '—' }
  assert.ok(m.validateAssessment(bad, rubric).some((e) => e.includes('必须写明理由')))
})

test('分数越界（5 / -1 / 小数）必须报错', () => {
  for (const score of [5, -1, 2.5]) {
    const bad = assessment()
    bad.heuristics[0] = { id: bad.heuristics[0].id, score, keyIssue: '—' }
    assert.ok(m.validateAssessment(bad, rubric).some((e) => e.includes('0–4 的整数')), `score=${score}`)
  }
})

test('缺设计特异性判词必须报错（它是第一输出项）', () => {
  const bad = assessment({ specificity: { verdict: '', evidence: [] } })
  const errors = m.validateAssessment(bad, rubric)
  assert.ok(errors.some((e) => e.includes('设计特异性判词')))
  assert.ok(errors.some((e) => e.includes('至少一条证据')))
})

test('persona 少于 2 个或多于 3 个必须报错', () => {
  const one = assessment({ personas: [{ id: 'alex', redFlags: ['x'] }] })
  assert.ok(m.validateAssessment(one, rubric).some((e) => e.includes('persona 必须选 2–3 个')))
  const many = assessment({
    personas: [
      { id: 'alex', redFlags: ['x'] },
      { id: 'sam', redFlags: ['x'] },
      { id: 'jordan', redFlags: ['x'] },
      { id: 'riley', redFlags: ['x'] },
    ],
  })
  assert.ok(m.validateAssessment(many, rubric).some((e) => e.includes('persona 必须选 2–3 个')))
})

test('priorityIssues 少于 3 条必须报错', () => {
  const bad = assessment({ priorityIssues: [assessment().priorityIssues[0]] })
  assert.ok(m.validateAssessment(bad, rubric).some((e) => e.includes('priorityIssues 必须 3–5 条')))
})

test('不得代填用户结论：strengths 里写「用户已确认」必须报错', () => {
  const bad = assessment({ strengths: ['用户已确认这套视觉方向'] })
  assert.ok(m.validateAssessment(bad, rubric).some((e) => e.includes('不得代填用户结论')))
})

test('设计特异性判词不能是空话（少于 4 字必须报错）', () => {
  const bad = assessment({ specificity: { verdict: '好', evidence: ['x'] } })
  assert.ok(m.validateAssessment(bad, rubric).some((e) => e.includes('不能是空话')))
})

test('P0 封顶：全 4 分但存在 P0 时档位只能是「严重」', () => {
  const all4 = assessment({
    heuristics: rubric.heuristics.map((h) => ({ id: h.id, score: 4, keyIssue: '无' })),
    priorityIssues: [
      { severity: 'P0', what: '提交按钮无效', why: '任务无法完成', fix: '修复事件绑定' },
      { severity: 'P3', what: '图标略小', why: '观感', fix: '调大 2px' },
      { severity: 'P3', what: '文案可更短', why: '观感', fix: '精简' },
    ],
  })
  const score = m.scoreAssessment(all4, rubric)
  assert.equal(score.percent, 100)
  assert.equal(score.band, '严重')
  assert.equal(score.p0, 1)
})

test('P1 封顶：存在 P1 时档位不得高于「可接受」', () => {
  const all4 = assessment({
    heuristics: rubric.heuristics.map((h) => ({ id: h.id, score: 4, keyIssue: '无' })),
    priorityIssues: [
      { severity: 'P1', what: '保存无反馈', why: '用户不知道是否成功', fix: '加行内确认' },
      { severity: 'P3', what: '图标略小', why: '观感', fix: '调大 2px' },
      { severity: 'P3', what: '文案可更短', why: '观感', fix: '精简' },
    ],
  })
  const score = m.scoreAssessment(all4, rubric)
  assert.equal(score.percent, 100)
  assert.equal(score.band, '可接受')
})

test('未知 persona / 认知负荷项 / 严重度必须报错', () => {
  const bad = assessment({
    personas: [
      { id: 'nobody', redFlags: ['x'] },
      { id: 'alex', redFlags: ['x'] },
    ],
    cognitiveLoad: { failed: ['nope'] },
    priorityIssues: [
      { severity: 'P9', what: 'a', why: 'b', fix: 'c' },
      { severity: 'P1', what: 'a', why: 'b', fix: 'c' },
      { severity: 'P2', what: 'a', why: 'b', fix: 'c' },
    ],
  })
  const errors = m.validateAssessment(bad, rubric)
  assert.ok(errors.some((e) => e.includes('未知 persona')))
  assert.ok(errors.some((e) => e.includes('未知认知负荷项')))
  assert.ok(errors.some((e) => e.includes('未知严重度')))
})

test('算分：9 项计分 + 1 项 n/a → 分母 36 而不是 40', () => {
  const score = m.scoreAssessment(assessment(), rubric)
  assert.equal(score.scored, 9)
  assert.equal(score.max, 36)
  assert.equal(score.total, 27)
  assert.equal(score.percent, 75)
  /* 默认 assessment 里有一条 P1：百分比 75 本应是「良好」，但 P1 封顶到「可接受」。 */
  assert.equal(score.band, '可接受')
  assert.deepEqual(score.naHeuristics, [rubric.heuristics[9].id])
  assert.equal(score.p1, 1)
  assert.equal(score.p2, 1)
  assert.equal(score.p3, 1)
})

test('算分：全 4 分 → 100% 优秀', () => {
  const all4 = assessment({
    heuristics: rubric.heuristics.map((h) => ({ id: h.id, score: 4, keyIssue: '无' })),
    /* 纯档位算术用例：不含 P0/P1，避免被严重度封顶（封顶另有专门用例）。 */
    priorityIssues: [
      { severity: 'P2', what: 'a', why: 'b', fix: 'c' },
      { severity: 'P3', what: 'a', why: 'b', fix: 'c' },
      { severity: 'P3', what: 'a', why: 'b', fix: 'c' },
    ],
  })
  const score = m.scoreAssessment(all4, rubric)
  assert.equal(score.total, 40)
  assert.equal(score.max, 40)
  assert.equal(score.percent, 100)
  assert.equal(score.band, '优秀')
})

test('算分：档位边界（90 / 70 / 50 / 30）', () => {
  const withPercent = (percent) => {
    // 用 10 项构造精确百分比：total = percent/10
    const per = percent / 10
    const heuristics = rubric.heuristics.map((h, index) => ({
      id: h.id,
      // 前 index 项取 floor/ceil 组合，凑出目标总分
      score: index < Math.floor(per) ? 4 : index === Math.floor(per) && per % 4 ? Math.round(per % 4) : 0,
      keyIssue: '—',
    }))
    /* 纯百分比档位：不含 P0/P1（封顶另有专门用例），否则高档位会被封顶。 */
    const onlyLow = assessment({
      heuristics,
      priorityIssues: [
        { severity: 'P2', what: 'a', why: 'b', fix: 'c' },
        { severity: 'P3', what: 'a', why: 'b', fix: 'c' },
        { severity: 'P3', what: 'a', why: 'b', fix: 'c' },
      ],
    })
    return m.scoreAssessment(onlyLow, rubric)
  }
  assert.equal(withPercent(100).band, '优秀')
  assert.equal(withPercent(80).band, '良好')
  assert.equal(withPercent(60).band, '可接受')
  assert.equal(withPercent(40).band, '较差')
  assert.equal(withPercent(20).band, '严重')
})

test('B 阶段门禁：没有 a.json 时 readAssessment 必须报错并给出下一步', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-ux-gate-'))
  try {
    const { reviewId } = writeEvidence(cwd)
    rmSync(join(cwd, '.tianshu-canvas', 'audit', 'ux', reviewId, 'a.json'))
    assert.throws(() => m.readAssessment(cwd, reviewId), /必须先完成 A/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('旧版 session（schema 1）必须被拒绝，不能当成交付证据', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-ux-legacy-'))
  try {
    const reviewId = 'p1-1700000000000-abcdef'
    const dir = join(cwd, '.tianshu-canvas', 'audit', 'ux', reviewId)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'session.json'),
      JSON.stringify({ schema: 1, reviewId, pageId: 'p1', title: '页', mode: null, outputDir: '', shots: [], facts: {}, createdAt: '2026-01-01T00:00:00.000Z' }),
    )
    assert.throws(() => m.readSession(cwd, reviewId), /旧版格式/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('synthesize 门禁：缺 b.json 时报错', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-ux-synth-'))
  try {
    const { reviewId, dir } = writeEvidence(cwd)
    rmSync(join(dir, 'b.json'))
    assert.throws(() => m.uxSynthesize(cwd, reviewId), /缺少 b\.json/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('synthesize：生成报告骨架并落盘 ux.json', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-ux-ok-'))
  try {
    const { reviewId } = writeEvidence(cwd, { title: '订单页' })
    const result = m.uxSynthesize(cwd, reviewId)
    assert.equal(result.score.max, 36)
    assert.equal(existsSync(result.file), true)
    const payload = JSON.parse(readFileSync(result.file, 'utf8'))
    assert.equal(payload.schema, 2)
    assert.equal(payload.score.band, '可接受')
    assert.equal(payload.source, 'model')
    assert.ok(payload.inputs.pageSha256)
    assert.ok(payload.limitations.some((l) => l.includes('不能替代项目所有者')))
    // 报告骨架必须包含关键小节，且不写审美判语
    for (const heading of ['方法：三段式隔离', '设计健康度', '设计特异性', 'A 与 B 的交叉核对', '确定性检测', '优先级问题', 'persona 红旗', '未测项与限制']) {
      assert.ok(result.report.includes(heading), `报告缺少小节：${heading}`)
    }
    assert.ok(result.report.includes('36'), '合计必须写出实际分母')
    assert.ok(!result.report.includes('/40'), '有 n/a 时不得写 /40')
    assert.ok(result.report.includes('评分来自代理的设计判断'))
    assert.ok(result.warnings.some((w) => w.includes('P1')), 'P1 必须触发档位封顶警告')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('n/a 过多时 synthesize 给出警告', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-ux-na-'))
  try {
    // 只给 5 项计分 → 分母 20，应触发代表性不足警告
    const sparse = assessment({
      heuristics: rubric.heuristics.map((h, index) => ({
        id: h.id,
        score: index < 5 ? 3 : 'n/a',
        ...(index < 5 ? {} : { reason: '不适用' }),
        keyIssue: '—',
      })),
    })
    const { reviewId } = writeEvidence(cwd, { a: sparse })
    const result = m.uxSynthesize(cwd, reviewId)
    assert.ok(result.warnings.some((w) => w.includes('代表性不足')), result.warnings.join('|'))
    assert.ok(result.report.startsWith('⚠️'), '警告必须出现在报告首行之前')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('防篡改：B 之后改写 a.json 再 synthesize 必须被拒绝', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-ux-tamper-a-'))
  try {
    const { reviewId, dir } = writeEvidence(cwd)
    // 模拟 B 之后把 A 的分数全部改成 4
    const all4 = assessment({ heuristics: rubric.heuristics.map((h) => ({ id: h.id, score: 4, keyIssue: '无' })) })
    const original = JSON.parse(readFileSync(join(dir, 'a.json'), 'utf8'))
    writeFileSync(join(dir, 'a.json'), JSON.stringify({ ...all4, sessionSha256: original.sessionSha256, sourceSha256: original.sourceSha256, recordedAt: original.recordedAt }))
    assert.throws(() => m.uxSynthesize(cwd, reviewId), /a\.json 在 B 阶段之后被改写/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('防篡改：截图之后改页面再 synthesize 必须被拒绝', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-ux-tamper-page-'))
  try {
    const { reviewId } = writeEvidence(cwd)
    writeFileSync(join(cwd, '.tianshu-canvas', 'pages', 'p1.html'), '<!doctype html><html><body><h1>改过的页面</h1></body></html>')
    assert.throws(() => m.uxSynthesize(cwd, reviewId), /页面在评审之后被修改/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('防篡改：b.json 与 session 不是同一次评审时必须拒绝', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-ux-tamper-b-'))
  try {
    const { reviewId, dir } = writeEvidence(cwd)
    const b = JSON.parse(readFileSync(join(dir, 'b.json'), 'utf8'))
    writeFileSync(join(dir, 'b.json'), JSON.stringify({ ...b, sessionSha256: 'deadbeef' }))
    assert.throws(() => m.uxSynthesize(cwd, reviewId), /b\.json 与当前会话不是同一次评审/)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
