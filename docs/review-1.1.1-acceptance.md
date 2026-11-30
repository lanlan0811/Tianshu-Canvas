# v1.1.1 验收记录

> 2026-11-30 · 前端 UI 重写（极简风）· 发布 tag `v1.1.1`

## 范围

- 重写 `web/src` 画布外壳与预览层视觉：顶栏、页面列表、节点、选中检查器、缩放坞、
  空态、右键菜单、导出菜单、预览头与设备框、错误提示。
- 修复重写过程中暴露的交互问题：拖动节点被 iframe 抢指针、连接点被页面体覆盖、
  删除页面后检查器悬空、空画布仍可导出。
- 保留项目专属应用图标（`web/src/brand-icon.png` / `web/favicon.png`）；
  未改工具定义、项目格式、权限与工作区边界；未触碰 `official-website/`。

## 关键实现

- 设计令牌改为单色极简：`web/src/tokens.css`；样式在 `web/src/styles.css`。
- 画布容器让出顶栏（48px）与侧栏（232px），侧栏开合后 `fitView`；窄屏侧栏为浮层。
- 节点保留 1.5px 边框参与布局，维持既有 iframe 逻辑视口与高度断言；
  标题栏继续反缩放，屏幕字号恒定 11px。
- 拖动遮罩 `.page-node__drag-shield` 仅在 `dragging` 时覆盖 iframe；
  页面体移除 `position: relative`，连接点回到 iframe 之上。
- 检查器选中项以现存节点为准，避免服务端短暂旧选中显示悬空面板。
- 低缩放点阵按 2 倍步长递增，屏幕点距保持 ≥16px；移除小地图与常驻提示条。

## 验证记录

| 项 | 命令/方式 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | 通过 |
| 构建 | `npm run build` | 通过；`dist/index.mjs`、`dist/web/{index.html,canvas.js,canvas.css}` 已重建 |
| 全量测试（本地串行） | `npm test` | 828 项：826 pass / 1 skip；1 项 `audit.review.e2e` 在长连跑中浏览器等待超时，单独重跑 7/7 通过（与本版 UI 改动无关） |
| 画布外壳回归 | `canvas-a11y` / `rendering` / `canvas-state` / `canvas-errors` e2e | 通过（含拖拽 move、连接 add、批注 resolve/remove、视口拒绝） |
| 预览与跳转 | `preview` / `preview-geometry` / `nav` / `probe` / `gesture-interrupt` e2e | 通过；预览几何 3 DPR × 3 窗口 × 4 设备矩阵通过 |
| 审美工作流 | `aesthetic.workflow.e2e` | 3 项通过 |
| codegen | `npm run verify:codegen` | 正向 2 项 / 反向 4 项通过 |
| 第三方声明 | `npm run notices:check` | 37 个组件，声明最新 |
| 插件自检 | `npm run check:plugin` | 9 个工具；125 个打包文件 / 4905.5 KiB |
| 原型客观检查 | `npm run verify:prototypes` | 44/44 objective passed；审美待人工评审 |
| 视觉核对 | 无头浏览器 + 构建产物 | 1600×1000：画布 / 检查器 / 预览；390×844：单页画布 / 空态；应用图标与图标线宽核对 |
| 发布 | tag `v1.1.1` → `release.yml` | 由 workflow 复跑同一门禁并创建 GitHub Release |

## 视觉证据

本地临时截图（`.tmp/ui-preview/`，不入库）：

- `canvas-1600.png`、`canvas-inspect-1600.png`、`preview-mobile-1600.png`、`empty-1600.png`
- `canvas-390.png`、`empty-390.png`

设计原型在画布 `.dsh-canvas/`（工作区数据，不入库）：工作区、元素批注、全屏预览、
空画布、界面规范五屏。

## 本机启动检查

Windows 10 Pro 10.0.19045 · Node 24 · `.claude/canvas-dev-launch.mjs` 启动本地画布服务，
返回画布 URL 并保持进程存活；停止进程后端口释放。交互流程未在本记录中声明。

## 已知边界

1. 全量测试的 `audit.review.e2e` 在长连跑中出现过一次 15s 浏览器等待超时；
   单独重跑 7/7 通过，未改动该用例。CI/release 会重新执行同一套测试。
2. 窄屏为适配布局：侧栏浮层、检查器底部抽屉；拖拽与连线仍以鼠标为主，未针对触屏重做。
3. 小地图按设计移除；定位页面使用「适应视图」与页面列表。
