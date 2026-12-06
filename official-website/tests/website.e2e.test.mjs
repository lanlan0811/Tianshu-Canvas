import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const puppeteer = require('puppeteer-core')

const root = resolve(import.meta.dirname, '..')
const output = resolve(root, '..', '.tmp', 'website-verify')
const browserCandidates = [
  process.env.TIANSHU_CANVAS_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].filter(Boolean)

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
}

let server
let browser
let url
const consoleRecords = []
const wait = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

before(async () => {
  await mkdir(output, { recursive: true })
  server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
      if (!file.startsWith(root + sep)) {
        res.writeHead(403)
        res.end()
        return
      }
      res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
      res.end(await readFile(file))
    } catch {
      res.writeHead(404)
      res.end('Not found')
    }
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  url = `http://127.0.0.1:${server.address().port}`

  let executablePath = ''
  for (const candidate of browserCandidates) {
    try {
      await readFile(candidate)
      executablePath = candidate
      break
    } catch {
      // try next
    }
  }
  assert.ok(executablePath, '未找到 Chrome / Edge；设置 TIANSHU_CANVAS_BROWSER 后重试')
  browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: process.platform === 'linux'
      ? ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
      : ['--disable-extensions'],
    defaultViewport: { width: 1440, height: 1000 }
  })
})

after(async () => {
  if (browser) await browser.close()
  if (server) await new Promise((resolveClose) => server.close(resolveClose))
  const { writeFile } = await import('node:fs/promises')
  await writeFile(resolve(output, 'console.json'), JSON.stringify(consoleRecords, null, 2))
})

async function pageAt(width = 1440, height = 1000, reducedMotion = true, initScript) {
  const context = await browser.createBrowserContext()
  try {
    await context.overridePermissions(url, ['clipboard-read', 'clipboard-write'])
  } catch {
    // 某些无头环境没有系统剪贴板；用例会注入 writeText 桩，不依赖真实剪贴板。
  }
  const page = await context.newPage()
  await page.setViewport({ width, height })
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }])
  if (initScript) await page.evaluateOnNewDocument(initScript)
  page.on('pageerror', (error) => consoleRecords.push({ width, kind: 'pageerror', message: error.message }))
  page.on('console', (msg) => {
    if (['error', 'warn'].includes(msg.type())) consoleRecords.push({ width, kind: msg.type(), message: msg.text() })
  })
  await page.goto(url, { waitUntil: 'networkidle0' })
  await wait(250)
  return page
}

async function scrollToSelector(page, selector, block = 'center') {
  await page.$eval(selector, (el, where) => el.scrollIntoView({ block: where, behavior: 'instant' }), block)
  await wait(80)
}

async function revealAll(page) {
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }))
  await wait(180)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await wait(120)
}

test('content, section order and link safety', async () => {
  const page = await pageAt()
  const info = await page.evaluate(() => ({
    h1: document.querySelectorAll('h1').length,
    sections: [...document.querySelectorAll('main section[id]')].map((section) => section.id),
    brokenAnchors: [...document.querySelectorAll('a[href^="#"]')]
      .map((anchor) => anchor.getAttribute('href'))
      .filter((href) => href.length > 1 && !document.getElementById(decodeURIComponent(href.slice(1)))),
    unsafeTargets: [...document.querySelectorAll('a[target="_blank"]')]
      .filter((anchor) => !(anchor.getAttribute('rel') || '').includes('noopener'))
      .map((anchor) => anchor.href),
    heroStats: [...document.querySelectorAll('.hero__stats li')].map((item) => item.textContent.replace(/\s+/g, ' ').trim()),
    installCards: document.querySelectorAll('.install-card').length,
    externalLinks: document.querySelectorAll('a[target="_blank"]').length
  }))
  assert.equal(info.h1, 1)
  assert.deepEqual(info.sections, ['top', 'capabilities', 'workflow', 'design-system', 'design-ci', 'official', 'install', 'faq'])
  assert.deepEqual(info.brokenAnchors, [])
  assert.deepEqual(info.unsafeTargets, [])
  assert.equal(info.installCards, 3)
  assert.ok(info.externalLinks >= 6)
  assert.deepEqual(info.heroStats, [
    '13套内置设计风格',
    '26种声明式交互',
    '4类 Design CI 检查',
    '0遥测与后台请求'
  ])
  await page.close()
})

test('mobile navigation opens, closes and returns focus', async () => {
  const page = await pageAt(390, 844)
  await page.click('.menu-toggle')
  assert.equal(await page.$eval('.menu-toggle', (el) => el.getAttribute('aria-expanded')), 'true')
  assert.equal(await page.$eval('#mobile-menu', (el) => el.hidden), false)
  assert.equal(await page.evaluate(() => document.body.style.overflow), 'hidden')
  await page.click('#mobile-menu a[href="#install"]')
  await wait(120)
  assert.equal(await page.$eval('#mobile-menu', (el) => el.hidden), true)
  assert.equal(await page.evaluate(() => location.hash), '#install')
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.click('.menu-toggle')
  await page.keyboard.press('Escape')
  assert.equal(await page.$eval('.menu-toggle', (el) => el.getAttribute('aria-expanded')), 'false')
  assert.equal(await page.evaluate(() => document.body.style.overflow), '')
  await page.close()
})

test('capability canvas selects, drags, zooms and resets', async () => {
  const page = await pageAt()
  await scrollToSelector(page, '[data-cap-canvas]')
  await page.click('[data-cap-index="3"]')
  assert.equal(await page.$eval('[data-cap-title]', (el) => el.textContent.trim()), '可视化改稿')
  assert.equal(await page.$eval('[data-cap-index="3"]', (el) => el.classList.contains('is-selected')), true)

  const before = await page.$eval('[data-cap-index="3"]', (el) => el.style.left)
  const box = await page.$eval('[data-cap-index="3"]', (el) => {
    const rect = el.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
  await page.mouse.move(box.x, box.y)
  await page.mouse.down()
  await page.mouse.move(box.x + 28, box.y + 16, { steps: 6 })
  await page.mouse.up()
  const after = await page.$eval('[data-cap-index="3"]', (el) => el.style.left)
  assert.notEqual(after, before)

  await page.click('[data-cap-zoom="1"]')
  assert.equal(await page.$eval('[data-cap-zoom-label]', (el) => el.textContent.trim()), '110%')
  await page.click('[data-cap-reset]')
  assert.equal(await page.$eval('[data-cap-index="3"]', (el) => el.style.left), before)
  assert.equal(await page.$eval('[data-cap-zoom-label]', (el) => el.textContent.trim()), '100%')
  await page.close()
})

test('workflow switches demos, toggles comment pins and resets', async () => {
  const page = await pageAt()
  await scrollToSelector(page, '[data-flow]')
  await page.click('[data-flow-step="1"]')
  await wait(80)
  assert.equal(await page.$eval('[data-flow-demo="1"]', (el) => el.hidden), false)
  assert.equal(await page.$eval('[data-flow-demo="0"]', (el) => el.hidden), true)
  assert.equal(await page.$eval('[data-flow-command]', (el) => el.textContent.trim()), 'canvas_upsert_page')
  assert.equal(await page.$eval('[data-flow-step="1"]', (el) => el.getAttribute('aria-current')), 'step')

  await page.click('[data-flow-step="2"]')
  await page.click('[data-flow-pin="0"]')
  assert.equal(await page.$eval('[data-pin-count]', (el) => el.textContent.trim()), '1')
  assert.equal(await page.$eval('[data-flow-pin="0"]', (el) => el.classList.contains('is-done')), true)
  await page.click('[data-pin-reset]')
  assert.equal(await page.$eval('[data-pin-count]', (el) => el.textContent.trim()), '0')

  await page.click('[data-flow-step="1"]')
  await page.click('[data-flow-replay]')
  assert.equal(await page.$eval('[data-flow-demo="1"]', (el) => el.classList.contains('is-run')), true)
  await page.close()
})

test('design system specimen tabs switch panels', async () => {
  const page = await pageAt()
  await scrollToSelector(page, '[data-specimen]')
  assert.equal(await page.$eval('#spec-type', (el) => el.hidden), true)
  await page.click('[data-spec-tab="type"]')
  assert.equal(await page.$eval('#spec-type', (el) => el.hidden), false)
  assert.equal(await page.$eval('#spec-colors', (el) => el.hidden), true)
  assert.equal(await page.$eval('[data-spec-tab="type"]', (el) => el.getAttribute('aria-selected')), 'true')
  await page.click('[data-spec-tab="components"]')
  assert.equal(await page.$eval('#spec-components', (el) => el.hidden), false)
  await page.close()
})

test('design CI reports issues, replays repair and updates the gate', async () => {
  const page = await pageAt()
  await scrollToSelector(page, '[data-dc]')
  await page.click('[data-dc-check="1"]')
  assert.equal(await page.$eval('[data-dc-action]', (el) => el.textContent.trim()), 'a11y')
  assert.equal(await page.$$eval('.dc-line', (els) => els.length), 3)
  const totalBefore = await page.$eval('[data-dc-total]', (el) => el.textContent.trim())
  assert.equal(totalBefore, '9 项待处理')
  await page.click('[data-dc-replay]')
  await wait(1700)
  assert.equal(await page.$eval('.dc-line--ok', (el) => el.textContent.includes('对比度')), true)
  assert.equal(await page.$eval('[data-dc-total]', (el) => el.textContent.trim()), '6 项待处理')
  await page.close()
})

test('install command copy shows feedback and FAQ stays single-open', async () => {
  const page = await pageAt(1440, 1000, true, () => {
    window.__copied = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText(text) {
          window.__copied.push(text)
          return Promise.resolve()
        }
      }
    })
  })
  await scrollToSelector(page, '#install')
  await page.click('.install-code button')
  await wait(200)
  assert.equal(await page.$eval('.install-code button', (el) => el.getAttribute('aria-label')), '已复制')
  assert.deepEqual(await page.evaluate(() => window.__copied), ['天枢 / 插件中心 / 官方插件 / 画布设计'])
  await wait(1700)
  assert.equal(await page.$eval('.install-code button', (el) => el.getAttribute('aria-label')), '复制安装路径')

  await page.click('.faq-item:nth-child(2) summary')
  await page.waitForFunction(() => document.querySelectorAll('.faq-item[open]').length === 1, { timeout: 2000 })
  assert.equal(await page.$eval('.faq-item:nth-child(2)', (el) => el.open), true)
  assert.equal(await page.$$eval('.faq-item[open]', (els) => els.length), 1)
  await page.close()
})

test('responsive layouts have no horizontal overflow and reveal every block', async () => {
  const metrics = []
  for (const [width, height] of [[1440, 1000], [820, 1180], [390, 844], [320, 844]]) {
    const page = await pageAt(width, height)
    await revealAll(page)
    const metric = await page.evaluate(() => ({
      width: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
      unrevealed: document.querySelectorAll('.reveal:not(.is-in)').length,
      navLinksVisible: getComputedStyle(document.querySelector('.site-nav')).display !== 'none',
      menuVisible: getComputedStyle(document.querySelector('.menu-toggle')).display !== 'none'
    }))
    assert.ok(metric.scrollWidth <= width + 1, `${width}px 出现横向溢出：${metric.scrollWidth}`)
    assert.equal(metric.unrevealed, 0, `${width}px 有未入场的区块`)
    if (width <= 1024) {
      assert.equal(metric.navLinksVisible, false)
      assert.equal(metric.menuVisible, true)
    }
    await page.screenshot({ path: resolve(output, `${width}.png`), fullPage: true })
    metrics.push(metric)
    await page.close()
  }
  const { writeFile } = await import('node:fs/promises')
  await writeFile(resolve(output, 'metrics.json'), JSON.stringify(metrics, null, 2))
})

test('no runtime or console errors', async () => {
  const bad = consoleRecords.filter((record) =>
    record.kind === 'pageerror' || /uncaught|failed to load|not defined|syntaxerror/i.test(record.message)
  )
  assert.deepEqual(bad, [])
})

test('page loads without any external or third-party request', async () => {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  const external = []
  page.on('request', (request) => {
    const target = request.url()
    if (!target.startsWith(url) && !target.startsWith('data:')) external.push(target)
  })
  await page.setViewport({ width: 1440, height: 1000 })
  await page.goto(url, { waitUntil: 'networkidle0' })
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }))
  await wait(200)
  assert.deepEqual(external, [], '页面不应发起任何外链请求')
  await page.close()
})

test('content remains readable with JavaScript disabled', async () => {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  await page.setJavaScriptEnabled(false)
  await page.setViewport({ width: 390, height: 844 })
  await page.goto(url, { waitUntil: 'networkidle0' })
  const info = await page.evaluate(() => ({
    h1: document.querySelector('h1')?.textContent.replace(/\s+/g, '') || '',
    navDisplay: getComputedStyle(document.querySelector('.site-nav')).display,
    revealVisible: [...document.querySelectorAll('.reveal')].every((el) => getComputedStyle(el).opacity === '1'),
    faqOpen: document.querySelectorAll('.faq-item[open]').length
  }))
  assert.ok(info.h1.includes('让想法'))
  assert.equal(info.navDisplay, 'flex')
  assert.equal(info.revealVisible, true)
  assert.equal(info.faqOpen, 1)
  await page.close()
})
