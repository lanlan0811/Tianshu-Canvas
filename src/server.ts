import { backfillNavigation, clearNavigationCache } from './navigation.js'
/**
 * 本地画布服务（127.0.0.1 单例）。
 *
 * 为什么是本地服务：天枢 TPI 插件是 headless 的，无法内嵌窗口，因此画布前端以
 * 「本地 HTTP 服务 + 浏览器打开」的方式呈现（方案 A）。
 *
 * 生命周期：模块级单例，跨工具调用存活；`unref()` 使其不阻塞宿主退出；
 * 最后一个插件实例 dispose 时关闭服务，旧链接及授权随之失效。
 *
 * 安全：
 *  - 只绑定 127.0.0.1；校验 Host 头。
 *  - 静态资源白名单（非目录遍历）。
 *  - 原型 HTML 视为不可信：iframe 无 allow-same-origin + `/page/:id` 严格 CSP + nosniff。
 *  - 变更路由要求自定义头 `X-Tianshu-Canvas: 1`（跨源无法带自定义头 → 天然防 CSRF）。
 */
import http from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertSafeId, InvalidInputError } from './ids.js'
import { assertReadableFile, PathBoundaryError } from './paths.js'
import { loadDesignCatalog } from './design.js'
import { injectProbe } from './probe.js'
import { formatPublicError, reportError, reportResultError } from './errors.js'
import { exportsDir, runExport, type ExportKind } from './export.js'
import {
  addComment,
  addEdge,
  moveNode,
  projectEvents,
  projectIssue,
  readComments,
  readPageHtml,
  readProject,
  readSelection,
  removeComments,
  removeEdge,
  removeNode,
  renameNode,
  duplicateNode,
  setCommentsResolved,
  setViewport,
  withProjectTransaction,
  writeSelection,
  type Selection,
} from './project.js'
import { confirmDirectionFromUi } from './brief.js'

const WEB_DIR = fileURLToPath(new URL('./web/', import.meta.url))

const DEFAULT_PORT = 43117
/**
 * Chrome 拒绝导航的端口（net/base/port_util.cc 的 restricted ports）。
 * 静态服务器若落到这些端口，浏览器会直接报 ERR_UNSAFE_PORT，
 * 用户看到的是「画布打不开」而不是任何可理解的原因。
 */
const BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
  101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179,
  389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601,
  636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 5060, 5061, 6000, 6566,
  6679, 6697, 10080,
])

/** 端口是否可被浏览器导航（含 Chrome 的 6665–6669 区间）。 */
export function isSafePort(port: number): boolean {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false
  if (BLOCKED_PORTS.has(port)) return false
  if (port >= 6665 && port <= 6669) return false
  return true
}
const MUTATION_HEADER = 'x-tianshu-canvas'
const MAX_BODY = 4 * 1024 * 1024
/** 视口请求体很小，沿用比通用 JSON 更紧的上限。 */
const MAX_VIEWPORT_BODY = 4096
/** 超限响应发出后，最多再等这么久让客户端发完请求体。 */
const BODY_DRAIN_MS = 2000

interface ServerState {
  server: http.Server
  port: number
  tokens: Map<string, { cwd: string; secret: string; scope: string }>
  sse: Map<string, Set<http.ServerResponse>>
  onChange: ({ cwd }: { cwd: string }) => void
  onSelection: ({ cwd }: { cwd: string }) => void
}

let state: ServerState | null = null
let starting: Promise<ServerState> | null = null
let stopping: Promise<void> | null = null

function tokenFor(cwd: string): string | undefined {
  return [...(state?.tokens ?? [])].find(([, workspace]) => workspace.cwd === cwd)?.[0]
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      server.off('error', onError)
      const addr = server.address()
      resolve(typeof addr === 'object' && addr ? addr.port : port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '127.0.0.1')
  })
}

/**
 * 端口被占用时的两种表现都要继续换端口：
 *  - EADDRINUSE：常规占用；
 *  - EACCES：Windows 上端口被其他进程以独占方式绑定（实测 MuMuPlayer 占用 2050 时
 *    对 127.0.0.1:2050 返回 EACCES），或落在系统排除端口段内。这两者都不是调用方
 *    传错端口，继续在候选区间内找可用端口才符合「首选端口=偏好」的语义。
 */
export async function listenWithFallback(server: http.Server, preferred: number): Promise<number> {
  /* 越界端口必须报错，不能静默回退到随机端口——调用方传了非法值就要知道。 */
  if (preferred !== 0 && (!Number.isInteger(preferred) || preferred < 1 || preferred > 65535)) {
    const err = new Error(`端口必须在 1–65535 之间：${preferred}`) as NodeJS.ErrnoException
    err.code = 'ERR_SOCKET_BAD_PORT'
    throw err
  }
  if (preferred === 0) {
    /* 自动分配时也可能撞上浏览器屏蔽的端口，重试到拿到可导航端口为止。 */
    for (let i = 0; i < 10; i++) {
      const port = await listen(server, 0)
      if (isSafePort(port)) return port
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    return listen(server, 0)
  }
  for (let i = 0; i < 21; i++) {
    const candidate = preferred + i
    if (!isSafePort(candidate)) continue
    try {
      return await listen(server, candidate)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw err
    }
  }
  for (let i = 0; i < 10; i++) {
    const port = await listen(server, 0)
    if (isSafePort(port)) return port
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  return listen(server, 0)
}

export interface ServerHandle {
  token: string
  port: number
  url: string
}

export async function ensureServer(cwd: string, preferredPort = DEFAULT_PORT): Promise<ServerHandle> {
  if (stopping) await stopping
  if (!state && !starting) starting = (async () => {
    const server = http.createServer(handleRequest)
    server.on('clientError', (_err, socket) => socket.destroy())
    const port = await listenWithFallback(server, preferredPort)
    server.unref()
    const created: ServerState = {
      server, port, tokens: new Map(), sse: new Map(),
      onChange: ({ cwd }) => { const token = tokenFor(cwd); if (token) broadcast(created, token, 'project') },
      onSelection: ({ cwd }) => { const token = tokenFor(cwd); if (token) broadcast(created, token, 'selection') },
    }
    state = created
    projectEvents.on('change', created.onChange)
    projectEvents.on('selection', created.onSelection)
    return created
  })()
  if (starting) {
    try { await starting } finally { starting = null }
  }
  if (!state) throw new Error('画布服务已关闭，请重试。')
  let token = tokenFor(cwd)
  if (!token) {
    token = randomBytes(16).toString('hex')
    state.tokens.set(token, { cwd, secret: randomBytes(32).toString('hex'), scope: randomBytes(16).toString('hex') })
  }
  const { secret, scope } = state.tokens.get(token)!
  return { token, port: state.port, url: `http://127.0.0.1:${state.port}/w/${scope}/?ws=${token}#${secret}` }
}

export function currentUrl(cwd: string): string | null {
  if (!state) return null
  const token = tokenFor(cwd)
  if (!token) return null
  const { scope, secret } = state.tokens.get(token)!
  return `http://127.0.0.1:${state.port}/w/${scope}/?ws=${token}#${secret}`
}

/** 关闭服务、断开事件流并撤销所有工作区授权。 */
export async function shutdownForTests(): Promise<void> {
  clearNavigationCache()
  if (stopping) return stopping
  if (starting) await starting
  if (!state) return
  const s = state
  state = null
  projectEvents.off('change', s.onChange)
  projectEvents.off('selection', s.onSelection)
  for (const set of s.sse.values()) {
    for (const res of set) {
      try {
        res.end()
      } catch {
        /* ignore */
      }
    }
  }
  stopping = new Promise<void>((resolve) => {
    s.server.close(() => resolve())
    s.server.closeAllConnections()
  })
  try { await stopping } finally { stopping = null }
}

// ---------------------------------------------------------------------------
// 路由
// ---------------------------------------------------------------------------

const ASSET_TYPES: Record<string, string> = {
  'canvas.js': 'application/javascript; charset=utf-8',
  'canvas.css': 'text/css; charset=utf-8',
  'canvas.js.map': 'application/json; charset=utf-8',
}

function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  try {
    routeRequest(req, res)
  } catch (err) {
    // 同步异常（例如读页面文件失败）不能打垮进程。
    reportError(err, '请求处理失败')
    // 响应头已发出时无法再改状态码，只能断开，否则客户端会一直挂起。
    if (res.headersSent) res.destroy()
    // 越界/符号链接属于调用方输入问题，按 403 明确拒绝，不伪装成服务端故障。
    else {
      const error = formatPublicError(err)
      send(res, error.status, 'text/plain; charset=utf-8', error.status === 500 ? 'internal error' : error.message)
    }
  }
}

function routeRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  const host = req.headers.host
  if (!host || !isLocalHost(host)) {
    return send(res, 403, 'text/plain; charset=utf-8', 'forbidden host')
  }
  // 基址只用于解析路径和查询串。'//' 这样的请求路径会让 new URL 抛错。
  let url: URL
  try {
    url = new URL(req.url ?? '/', 'http://127.0.0.1')
  } catch {
    return send(res, 400, 'text/plain; charset=utf-8', 'bad request')
  }
  const scope = url.pathname.match(/^\/w\/([0-9a-f]{32})(\/.*)$/)
  const path = scope?.[2] ?? url.pathname
  const queryWorkspace = url.searchParams.get('ws')
  if (scope && queryWorkspace && state?.tokens.get(queryWorkspace)?.scope !== scope[1]) {
    return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
  }

  // 浏览器发送 Origin 时必须与监听地址完全一致。非浏览器客户端仍需凭证。
  if (req.headers.origin && req.headers.origin !== `http://${host}`) {
    return send(res, 403, 'text/plain; charset=utf-8', 'forbidden origin')
  }

  if (req.method === 'GET' && path === '/healthz') {
    return send(res, 200, 'text/plain; charset=utf-8', 'ok')
  }

  if (req.method === 'GET' && path === '/') {
    return serveStatic(res, 'index.html')
  }

  if (req.method === 'GET' && path.startsWith('/assets/')) {
    const name = path.slice('/assets/'.length)
    if (name in ASSET_TYPES) return serveStatic(res, name, ASSET_TYPES[name])
    return send(res, 404, 'text/plain; charset=utf-8', 'not found')
  }

  if (req.method === 'GET' && path === '/api/design-systems') {
    // 带 ws 时把当前工作区的自定义设计系统一并返回；不带则只有内置（向后兼容）。
    const ws = url.searchParams.get('ws')
    const cwd = resolveCwd(ws, req)
    if (ws && !cwd) return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    try {
      return sendJson(res, loadDesignCatalog(cwd ?? undefined))
    } catch (err) {
      return sendErrorJson(res, err)
    }
  }

  if (req.method === 'GET' && path === '/api/project') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'unknown workspace' }))
    const issue = projectIssue(cwd)
    return sendJson(res, { ...readProject(cwd), ...(issue ? { issue } : {}) })
  }

  if (req.method === 'GET' && path === '/api/events') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    return handleSse(res, tokenFor(cwd)!)
  }

  if (req.method === 'GET' && path.startsWith('/page/')) {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    let id: string
    try {
      id = decodeURIComponent(path.slice('/page/'.length))
    } catch (err) {
      // 畸形百分号编码会抛 URIError；不能让它变成未捕获异常。
      if (err instanceof URIError) return send(res, 400, 'text/plain; charset=utf-8', 'bad page id')
      throw err
    }
    const html = readPageHtml(cwd, id)
    if (html === null) return send(res, 404, 'text/plain; charset=utf-8', 'page not found')
    // 注入探针：iframe 内做元素命中/选择/编辑（CSP 已允许内联脚本）。
    // preview=1 只切换探针行为（不选中/不转发滚轮），不新增任何数据入口。
    return sendUntrustedHtml(res, injectProbe(html, { preview: url.searchParams.get('preview') === '1' }))
  }

  if (req.method === 'GET' && path === '/api/selection') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'unknown workspace' }))
    return sendJson(res, { selection: readSelection(cwd) })
  }

  if (req.method === 'GET' && path === '/api/comments') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'unknown workspace' }))
    return sendJson(res, { comments: readComments(cwd) })
  }

  if (req.method === 'GET' && path === '/api/export-file') {
    const cwd = resolveCwd(url.searchParams.get('ws'), req)
    if (!cwd) return send(res, 404, 'text/plain; charset=utf-8', 'unknown workspace')
    const name = url.searchParams.get('name') ?? ''
    // 只允许文件名（无路径分隔符、无 ..）
    if (!name || /[\\/]/.test(name) || name.includes('..')) {
      return send(res, 400, 'text/plain; charset=utf-8', 'bad name')
    }
    const file = join(exportsDir(cwd), name)
    // name='.' 能通过上面的过滤并指向 exports 目录本身。
    if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, 'text/plain; charset=utf-8', 'not found')
    // 导出物是工作区数据：经符号链接指向工作区外时按 403 拒绝（不把外部文件发出去）。
    try {
      assertReadableFile(cwd, file, '导出文件')
    } catch (err) {
      if (err instanceof PathBoundaryError) return send(res, 403, 'text/plain; charset=utf-8', 'forbidden')
      return send(res, 404, 'text/plain; charset=utf-8', 'not found')
    }
    const type = name.endsWith('.png') ? 'image/png' : 'application/zip'
    const data = readFileSync(file)
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
    res.end(data)
    return
  }

  if (req.method === 'POST') {
    if (String(req.headers[MUTATION_HEADER] ?? '') !== '1') {
      return send(res, 403, 'text/plain; charset=utf-8', 'missing header')
    }
    if (path === '/api/auth') return readJsonBody(req, res, () => {}, 1024, true)
    if (path === '/api/viewport') return handleViewport(req, res)
    if (path === '/api/selection') return handleSelection(req, res)
    if (path === '/api/comments') return handleComments(req, res)
    if (path === '/api/confirm') return handleConfirm(req, res)
    if (path === '/api/nodes') return handleNodes(req, res)
    if (path === '/api/edges') return handleEdges(req, res)
    if (path === '/api/export') return handleExport(req, res)
  }

  return send(res, 404, 'text/plain; charset=utf-8', 'not found')
}

/** Every asynchronous request callback uses the same status and redaction policy. */
function sendErrorJson(res: http.ServerResponse, err: unknown): void {
  reportError(err, '请求处理失败')
  if (res.headersSent) { res.destroy(); return }
  const error = formatPublicError(err)
  send(res, error.status, 'application/json; charset=utf-8', JSON.stringify({
    error: error.status === 500 ? 'internal error' : error.message,
  }))
}

function handleExport(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const kindRaw = String(body.kind ?? 'both')
    const kind: ExportKind = kindRaw === 'png' || kindRaw === 'zip' ? kindRaw : 'both'
    void runExport(cwd, kind)
      .then((result) => sendJson(res, { ok: true, ...result, ...(result.pngError ? { pngError: reportResultError(result.pngError) } : {}) }))
      .catch((err) => sendErrorJson(res, err))
  })
}

// ---------------------------------------------------------------------------
// 变更路由（body 读取 + 分发）
// ---------------------------------------------------------------------------

function readJsonBody(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  onBody: (body: Record<string, unknown>) => void,
  maxBytes = MAX_BODY,
  bootstrap = false,
): void {
  let raw = ''
  let rejected = false
  req.setEncoding('utf8')
  req.on('error', () => {
    /* 客户端断开，或超限后 destroy */
  })
  req.on('data', (chunk: string) => {
    if (rejected) return
    raw += chunk
    if (raw.length > maxBytes) {
      rejected = true
      raw = ''
      // 带着未读数据断开时系统会发 RST，客户端读不到 413（Windows 上必现）。
      // 所以继续读取并丢弃剩余数据；对方迟迟发不完才断开，避免连接被无限占用。
      const drain = setTimeout(() => req.destroy(), BODY_DRAIN_MS)
      drain.unref()
      req.once('close', () => clearTimeout(drain))
      send(res, 413, 'application/json; charset=utf-8', JSON.stringify({ error: 'body too large' }))
    }
  })
  req.on('end', () => {
    if (rejected || res.writableEnded || res.headersSent) return
    let parsed: unknown
    try {
      parsed = JSON.parse(raw || '{}')
    } catch {
      return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'bad json' }))
    }
    // JSON 合法不代表是对象：字面量 null 会让后面的属性读取抛错。
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'bad json' }))
    }
    const body = parsed as Record<string, unknown>
    // 这里运行在 end 事件回调内，handleRequest 的 try/catch 接不住，所有变更路由在此统一兜底。
    try {
      const ws = typeof body.ws === 'string' ? body.ws : null
      const scope = (req.url ?? '').match(/^\/w\/([0-9a-f]{32})\//)
      if (scope && (!ws || state?.tokens.get(ws)?.scope !== scope[1])) return send(res, 404, 'application/json; charset=utf-8', '{"error":"unknown workspace"}')
      if (bootstrap) {
        const secret = typeof body.secret === 'string' ? body.secret : ''
        if (!ws || !validSecret(ws, secret)) return send(res, 404, 'application/json; charset=utf-8', '{"error":"unknown workspace"}')
        res.setHeader('Set-Cookie', `canvas_${ws}=${secret}; HttpOnly; SameSite=Strict; Path=/w/${state!.tokens.get(ws)!.scope}/`)
        res.setHeader('Cache-Control', 'no-store')
        return sendJson(res, { ok: true })
      }
      const cwd = resolveCwd(ws, req)
      if (!cwd) return send(res, 404, 'application/json; charset=utf-8', JSON.stringify({ error: 'unknown workspace' }))
      onBody({ ...body, __cwd: cwd })
    } catch (err) {
      sendErrorJson(res, err)
    }
  })
}

function handleSelection(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const pageId = typeof body.pageId === 'string' ? body.pageId : ''
    const kind = body.kind === 'page' ? 'page' : 'element'
    if (!pageId) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'missing pageId' }))
    assertSafeId(pageId)
    const raw = body.payload as Record<string, unknown> | undefined
    const selection: Selection = {
      pageId,
      kind,
      at: Date.now(),
      ...(kind === 'element' && raw
        ? {
            element: {
              xpath: String(raw.xpath ?? ''),
              tagName: String(raw.tagName ?? ''),
              textContent: typeof raw.textContent === 'string' ? raw.textContent : undefined,
              computedStyles:
                raw.computedStyles && typeof raw.computedStyles === 'object'
                  ? (raw.computedStyles as Record<string, string>)
                  : undefined,
            },
          }
        : {}),
    }
    writeSelection(cwd, selection)
    return sendJson(res, { ok: true })
  })
}

function handleComments(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const op = String(body.op ?? '')
    if (op === 'add') {
      const comment = addComment(cwd, {
        pageId: typeof body.pageId === 'string' ? body.pageId : '',
        xpath: typeof body.xpath === 'string' ? body.xpath : '',
        tagName: typeof body.tagName === 'string' ? body.tagName : undefined,
        textContent: typeof body.textContent === 'string' ? body.textContent : undefined,
        note: typeof body.note === 'string' ? body.note : '',
      })
      return sendJson(res, { ok: true, comment })
    }
    if (op === 'resolve') {
      const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === 'string') : []
      const changed = setCommentsResolved(cwd, ids, body.resolved !== false)
      return sendJson(res, { ok: true, changed })
    }
    if (op === 'remove') {
      const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === 'string') : undefined
      const removed = removeComments(cwd, ids)
      return sendJson(res, { ok: true, removed })
    }
    return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: `unknown op: ${op}` }))
  })
}

function handleConfirm(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const pageId = typeof body.pageId === 'string' ? body.pageId : ''
    if (!pageId) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'missing pageId' }))
    assertSafeId(pageId)
    /* 这是唯一能把确认来源写成 canvas-ui 的入口：必须由用户在画布上主动点击。 */
    const brief = confirmDirectionFromUi(cwd, pageId)
    return sendJson(res, { ok: true, brief })
  })
}

function handleNodes(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const op = String(body.op ?? '')
    const id = typeof body.id === 'string' ? body.id : ''
    if (op === 'remove') {
      if (!id) throw new InvalidInputError('missing id')
      const navigation = withProjectTransaction(cwd, (tx) => {
        removeNode(cwd, id, tx)
        return backfillNavigation(cwd, tx)
      })
      return sendJson(res, { ok: true, id, warnings: navigation.warnings })
    }
    if (op === 'rename') {
      if (!id || typeof body.title !== 'string') throw new InvalidInputError('missing id or title')
      const title = body.title
      const navigation = withProjectTransaction(cwd, (tx) => {
        renameNode(cwd, id, title, tx)
        return backfillNavigation(cwd, tx)
      })
      return sendJson(res, { ok: true, id, title, warnings: navigation.warnings })
    }
    if (op === 'move') {
      if (!id) throw new InvalidInputError('missing id')
      moveNode(cwd, id, Number(body.x) || 0, Number(body.y) || 0)
      return sendJson(res, { ok: true, id })
    }
    if (op === 'duplicate') {
      if (!id) throw new InvalidInputError('missing id')
      const { node, warnings } = withProjectTransaction(cwd, (tx) => {
        const node = duplicateNode(cwd, id, typeof body.title === 'string' ? body.title : undefined, tx)
        return { node, warnings: backfillNavigation(cwd, tx).warnings }
      })
      return sendJson(res, { ok: true, node, warnings })
    }
    return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: `unknown op: ${op}` }))
  })
}

function handleEdges(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(req, res, (body) => {
    const cwd = String(body.__cwd)
    const op = String(body.op ?? '')
    const source = typeof body.source === 'string' ? body.source : ''
    const target = typeof body.target === 'string' ? body.target : ''
    if (!source || !target) return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: 'missing source or target' }))
    if (op === 'add') {
      const edge = addEdge(cwd, source, target, typeof body.label === 'string' ? body.label : undefined)
      return sendJson(res, { ok: true, edge })
    }
    if (op === 'remove') {
      removeEdge(cwd, source, target)
      return sendJson(res, { ok: true })
    }
    return send(res, 400, 'application/json; charset=utf-8', JSON.stringify({ error: `unknown op: ${op}` }))
  })
}

function handleViewport(req: http.IncomingMessage, res: http.ServerResponse): void {
  readJsonBody(
    req,
    res,
    (body) => {
      const cwd = String(body.__cwd)
      const x = Number(body.x)
      const y = Number(body.y)
      const zoom = Number(body.zoom)
      setViewport(cwd, {
        x: Number.isFinite(x) ? x : 0,
        y: Number.isFinite(y) ? y : 0,
        zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : 1,
      })
      return sendJson(res, { ok: true })
    },
    MAX_VIEWPORT_BODY,
  )
}

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------

function handleSse(res: http.ServerResponse, token: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write('retry: 2000\n\n')
  const s = state
  if (!s) {
    res.end()
    return
  }
  const set = s.sse.get(token) ?? new Set<http.ServerResponse>()
  set.add(res)
  s.sse.set(token, set)
  const keepAlive = setInterval(() => {
    try {
      res.write(': ka\n\n')
    } catch {
      /* ignore */
    }
  }, 25000)
  keepAlive.unref()
  res.on('close', () => {
    clearInterval(keepAlive)
    set.delete(res)
  })
}

function broadcast(s: ServerState, token: string, event = 'project'): void {
  const set = s.sse.get(token)
  if (!set) return
  const frame = `event: ${event}\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`
  for (const res of set) {
    try {
      res.write(frame)
    } catch {
      /* client gone */
    }
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function validSecret(token: string, secret: string): boolean {
  const expected = state?.tokens.get(token)?.secret
  if (!expected || !/^[0-9a-f]{64}$/.test(secret)) return false
  return timingSafeEqual(Buffer.from(secret, 'hex'), Buffer.from(expected, 'hex'))
}

function resolveCwd(token: string | null, req: http.IncomingMessage): string | null {
  if (!token || !state) return null
  const cookieName = `canvas_${token}=`
  const cookie = (req.headers.cookie ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(cookieName))?.slice(cookieName.length) ?? ''
  const bearer = req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/)?.[1] ?? ''
  if (!validSecret(token, bearer || cookie)) return null
  return state.tokens.get(token)?.cwd ?? null
}

function isLocalHost(host: string): boolean {
  const name = host.split(':')[0]?.toLowerCase()
  return name === '127.0.0.1' || name === 'localhost'
}

function serveStatic(res: http.ServerResponse, name: string, type = 'text/html; charset=utf-8'): void {
  const file = join(WEB_DIR, name)
  if (!existsSync(file)) return send(res, 404, 'text/plain; charset=utf-8', 'asset not built')
  const headers: Record<string, string> = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
  if (name === 'index.html') {
    headers['Content-Security-Policy'] =
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'"
  }
  res.writeHead(200, headers)
  res.end(readFileSync(file))
}

function sendUntrustedHtml(res: http.ServerResponse, html: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; " +
      "script-src 'unsafe-inline' 'unsafe-eval'; font-src data:; connect-src 'none'; form-action 'none'",
  })
  res.end(html)
}

function sendJson(res: http.ServerResponse, body: unknown): void {
  send(res, 200, 'application/json; charset=utf-8', JSON.stringify(body))
}

function send(res: http.ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
  res.end(body)
}
