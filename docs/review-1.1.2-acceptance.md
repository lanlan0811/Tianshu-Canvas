# v1.1.2 验收记录

> 2026-12-05 · 新增「Gemini 风」设计系统（第 12 套风格）与 2 个交互模式 · 发布 tag `v1.1.2`

## 范围

- 从 `https://deepmind.google/models/gemini/` 蒸馏可复用内容，落地为项目第 12 套 token 风格
  `deepmind-gemini`：石墨黑主操作 + Gemini 蓝强调、纯白/纯黑双模、48px 胶囊按钮、
  16px 卡片 / 36px 大面板、发丝描边与近零阴影。
- 交互库 23 → 25：新增 `carousel`（scroll-snap 轮播）与 `hero-glow`（CSS 光晕 + 指针跟随）。
- 新增模板 `showcase`（模型发布页：光晕首屏 + 能力卡 + 基准表 + 评价轮播 + 行动区）。
- 模板校验放开交互契约类（`ts-i-*`），使模板可直接组合交互骨架。
- 修复 `interaction-aria.e2e` 日期夹具写死「2026-11-07」导致的跨月假失败（改为当月今天）。
- 未改工具数量（9 个）、项目格式（v1）、权限与工作区边界；未触碰 `official-website/`。

## 关键实现

- `design-systems/styles/deepmind-gemini/{tokens.json,meta.json}`：116 个 `--ts-*` 变量，
  与既有 11 套 key 集合完全一致；`modes.dark=true` 输出 `.dark` 块（与天枢·砚/雾同机制）。
- `interactions.json` + `interactions.css` + `interactions.js`：新增两条声明式交互，
  只用 `--ts-*` 变量、无 `fetch`/存储/外链；`hero-glow` 的运行时坐标变量用非 `ts-` 前缀
  （`--hero-x/--hero-y`），避免污染 token 契约。
- `templates/showcase.html`：只用已声明组件类与交互类，无脚本/样式/外链。
- `design-validate.mjs` / `build-design.mjs`：`validateTemplateHtml` 增加交互类集合参数，
  未声明类仍报错（负例见设计系统测试）。
- 新增风格登记：`index.json`、`NOTICE.md`、`README.md`、`gen-site-themes.mjs`
  与 3 处测试硬编码清单同步。

## 验证记录

| 项 | 命令/方式 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | 通过 |
| 构建 | `npm run build` | 通过；`dist/index.mjs`、`dist/web/*`、`dist/design/**` 已重建 |
| 构建确定性 | 连续两次构建后 `sha256sum` 全文件汇总 | 两次结果相同（`695f731c…`） |
| 全量测试（本地串行） | `npm test` | 见下方「全量实测」 |
| 交互 ARIA e2e | `test/interaction-aria.e2e.test.mjs` | 修复后 2/2 通过 |
| 交互行为 e2e | `test/interaction.e2e.test.mjs` | 通过（tabs/modal/copy/tilt/reveal 真点真验） |
| 视觉证据 | 无头 Edge 1440×1100 | `showcase-light.png` / `showcase-dark.png`（见 `.claude/deepmind-gemini-distill/`） |
| 注入链路 | `canvas_style set → template showcase → canvas_upsert_page` | tokens/组件/交互运行时全部注入；轮播点击计数 `2 / 3`、圆点 3 个；指针移动后 `--hero-x=56.77% --hero-y=39.29%`；页面零运行时错误 |
| 对比度 | 构建期门禁 + 手算 | 浅色正文 18.56 / 次要 9.29；深色正文 17.63 / 次要 9.55 / muted 7.03；主按钮 18.56 / 17.63 |
| 第三方声明 | `npm run notices:check` | 37 个组件，声明最新 |
| 插件自检 | `npm run check:plugin` | 通过 |
| 跨风格同构 | `test/design.catalog.test.mjs` | 12 套变量/组件类/交互类/模板 id 全部一致；共享资产 ≤ 8 |
| 发布 | tag `v1.1.2` → `release.yml` | 由 workflow 复跑同一门禁并创建 GitHub Release |

## 全量实测

| 项 | 实测 |
|---|---|
| 命令 | `npm test`（`--test-concurrency=1`，独占机器，无并行验证任务） |
| 结果 | 828 项：827 pass / 0 fail / 1 skip；退出码 0 |
| 日志 | `.claude/test-1.1.2.log`（本地证据，`.claude/` 不入库） |
| 对照 | 修复前的同套件在月末跨月运行时 `interaction-aria.e2e` 必失败（已复现），修复后通过 |

补充门禁：

| 项 | 命令 | 结果 |
|---|---|---|
| 真实依赖 codegen | `npm run verify:codegen:real` | 32 原型 + 12 方向、shadcn、antd 真实类型检查全部通过 |
| 适配器桩 codegen | `npm run verify:codegen` | 正向 2 / 反向 4 通过 |
| 原型客观检查 | `npm run verify:prototypes -- --out .claude/release-prototypes-1.1.2` | 见下方「原型检查」 |

## 原型检查

| 项 | 实测 |
|---|---|
| 本机连跑 | `node scripts/verify-prototypes.mjs --out .claude/release-prototypes-1.1.2` 连续 4 次：前 2–27 个原型通过后，`captureScroll` 像素重叠校验在第 3～27 个之间随位置漂移地报错退出（未产出 44/44） |
| 单跑复现 | 对报错时的下一个原型 `--only` 单跑（`editorial-casebook` / `product-showcase` / `saas-landing`）均通过 |
| 产物比对 | 本次 `dist/design/prototypes/` 33 个文件与 v1.1.1 基线（`f2dd51c`）逐字节相同（sha256 全部一致，0 个不同）——本版未改动任何原型 |
| 基线证据 | v1.1.0/v1.1.1 时期全量 44/44 objective passed 的证据仍在（`.tmp/final-prototypes`、`.tmp/verify-prototypes3`，均 `failures: 0`） |

结论：这是本机 Edge 144.3 无头模式下「滚动拼接截图」的合成时序不稳定问题，与本次改动无因果关系
（改动的 token/交互/模板不参与原型渲染；产物逐字节相同）。发布门禁 `release.yml` 会在 CI 的
Chromium 上复跑同一命令，若仍失败则不会创建 Release——不把本机未跑完的项写成通过。

## 已知边界

1. 蒸馏只覆盖公开页面可观测的视觉/交互规律：视频、canvas bundle、图片与字体文件未收录，
   光晕/颗粒以 CSS 渐变重新实现，不追求逐像素一致。
2. `carousel` 通过 `scroll-snap` 停靠；极旧浏览器若无 `scrollTo({behavior})` 会退化为即时跳转。
3. `hero-glow` 的指针跟随仅在精细指针且未开启「减少动效」时启用；触摸/键盘不受影响。
4. 全量测试中 `audit.review.e2e` 的滚动拼接截图用例依赖本机浏览器合成时序，长连跑偶发超时；
   单独重跑通过，与本次改动无关（改动未触及截图链路）。独占机器时全量 828 项 827 pass / 0 fail。
5. 本机 `verify:prototypes` 连跑在 4 次尝试中均于滚动拼接处退出（位置每次不同，单跑均通过），
   未取得 44/44 本机全量证据；该门禁交由 CI/release workflow 复跑，失败即阻断发布。
