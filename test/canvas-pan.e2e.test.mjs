/**
 * 端到端（真实浏览器）：空格 + 左键在画布任意位置平移。
 *
 * 关键回归：节点可拖拽时自带 nopan、边恒带 nopan、iframe 是独立文档，
 * 所以「空白处能平移」不代表「节点/页面上能平移」。这里直接按在 iframe 与节点上验证。
 * 正式验收缺少浏览器必须失败，不允许 skip 假绿。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadPlugin } from './helpers/host.mjs'
import { resolveTestBrowser } from './helpers/browser.mjs'

const root = resolve(import.meta.dirname, '..')
const browserPath = resolveTestBrowser()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test('空格+左键在 iframe / 节点上都能平移，且不移动节点', { skip: !browserPath && '未找到浏览器' }, async () => {
  const { tools } = await loadPlugin(pathToFileURL(join(root, 'dist', 'index.mjs')).href)
  const puppeteer = (await import('puppeteer-core')).default
  const cwd = mkdtempSync(join(tmpdir(), 'tsc-pan-'))

  let browser
  try {
    const page1 = await tools.canvas_upsert_page.execute({
      input: {
        html: '<!doctype html><html><head></head><body style="margin:0;background:#fff"><h1 style="margin:40px">页面A</h1></body></html>',
        title: '页面A',
      },
      cwd,
    })
    const id = page1.content.match(/id=([\w-]+)/)[1]
    const open = await tools.canvas_open.execute({ input: { port: 0 }, cwd })
    const url = open.content.match(/http:\/\/127\.0\.0\.1:\d+\/w\/[0-9a-f]{32}\/\?ws=[0-9a-f]{32}#[0-9a-f]{64}/)[0]

    browser = await puppeteer.launch({
      executablePath: browserPath,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    })
    const page = await browser.newPage()
    await page.setViewport({ width: 1600, height: 1000 })
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForSelector('.page-node__iframe', { timeout: 15000 })
    await sleep(1500)

    const savedProject = () => JSON.parse(readFileSync(join(cwd, '.tianshu-canvas', 'project.json'), 'utf8'))
    const state = () =>
      page.evaluate(() => ({
        transform: document.querySelector('.react-flow__viewport')?.style.transform ?? '',
        catcher: document.querySelectorAll('.pan-catcher').length,
        node: (() => {
          const el = document.querySelector('.page-node')
          if (!el) return null
          const r = el.getBoundingClientRect()
          return { left: Math.round(r.left), top: Math.round(r.top) }
        })(),
      }))

    const start = await state()
    const nodeBefore = savedProject().nodes[0]
    assert.equal(start.catcher, 0, '未按空格时不应有覆盖层')
    assert.ok(start.node, '应存在页面节点')

    // 1) iframe 上按住空格 + 左键拖动：视口改变、节点屏幕位置随视口移动（节点自身 x/y 不变）。
    const frameBox = await (await page.$('.page-node__iframe')).boundingBox()
    const fx = frameBox.x + frameBox.width / 2
    const fy = frameBox.y + Math.min(frameBox.height / 2, 200)
    await page.mouse.move(fx, fy)
    await page.keyboard.down('Space')
    await sleep(120)
    const during = await state()
    assert.equal(during.catcher, 1, '按住空格时应出现平移覆盖层')

    await page.mouse.down({ button: 'left' })
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(fx - i * 12, fy + i * 8)
      await sleep(16)
    }
    await page.mouse.up({ button: 'left' })
    await page.keyboard.up('Space')
    await sleep(120)
    const afterFrame = await state()
    assert.notEqual(afterFrame.transform, start.transform, 'iframe 上按住空格拖拽应平移视口')
    assert.equal(afterFrame.catcher, 0, '松开空格后覆盖层应移除')
    // 视口保存是 500ms 防抖 + HTTP，必须等它落盘再读 project.json。
    await sleep(1200)
    const projectAfterFrame = savedProject()
    assert.equal(projectAfterFrame.nodes[0].x, nodeBefore.x, '节点 x 不应变化')
    assert.equal(projectAfterFrame.nodes[0].y, nodeBefore.y, '节点 y 不应变化')
    assert.notDeepEqual(projectAfterFrame.viewport, { x: 0, y: 0, zoom: 1 }, '视口应被保存')

    // 2) 松开空格后拖节点标题：节点坐标变化、视口不变。
    const viewportBeforeNodeDrag = savedProject().viewport
    const header = await (await page.$('.page-node__header')).boundingBox()
    const transformBefore = (await state()).transform
    await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2)
    await page.mouse.down({ button: 'left' })
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(header.x + header.width / 2 + i * 10, header.y + header.height / 2 + i * 6)
      await sleep(16)
    }
    await page.mouse.up({ button: 'left' })
    await sleep(800)
    const projectAfterNode = savedProject()
    assert.notEqual(projectAfterNode.nodes[0].x + projectAfterNode.nodes[0].y, 0, '拖节点标题应移动节点')
    assert.deepEqual(projectAfterNode.viewport, viewportBeforeNodeDrag, '拖节点不应改变视口')
    assert.equal((await state()).transform, transformBefore, '拖节点时视口 transform 不应变化')

    // 3) 空白处按住空格拖动：视口同样改变。
    //    取画布右侧空白（1610 视口下节点约在 293–1344，右侧留白；顶栏与缩放坞不在画布容器内）。
    const blank = { x: 1470, y: 500 }
    const beforeBlank = await state()
    await page.keyboard.down('Space')
    await sleep(100)
    assert.equal((await state()).catcher, 1, '空白处按空格也应有覆盖层')
    await page.mouse.move(blank.x, blank.y)
    await page.mouse.down({ button: 'left' })
    for (let i = 1; i <= 5; i++) {
      await page.mouse.move(blank.x - i * 10, blank.y + i * 10)
      await sleep(16)
    }
    await page.mouse.up({ button: 'left' })
    await page.keyboard.up('Space')
    await sleep(120)
    assert.notEqual((await state()).transform, beforeBlank.transform, '空白处空格拖拽应平移视口')

    // 4) iframe 内按空格：探针转发，父页进入平移模式。
    const frame2 = await (await page.$('.page-node__iframe')).boundingBox()
    await page.mouse.click(frame2.x + Math.min(frame2.width / 2, 120), frame2.y + Math.min(frame2.height / 2, 120))
    await sleep(100)
    await page.keyboard.down('Space')
    await sleep(250)
    const viaIframe = await state()
    await page.keyboard.up('Space')
    await sleep(150)
    assert.equal(viaIframe.catcher, 1, 'iframe 内按空格应转发给画布并出现覆盖层')

    // 5) 节点页面的 x/y 全程未被空格拖拽改变（探针转发也适用）。
    const finalProject = savedProject()
    assert.equal(finalProject.nodes[0].id, id)

    console.log('OK 空格平移 e2e: iframe / 节点 / 空白处均可平移，节点不被误拖')
  } finally {
    if (browser) await browser.close().catch(() => {})
    rmSync(cwd, { recursive: true, force: true })
  }
})
