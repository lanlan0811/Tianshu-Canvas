# v1.1.3 验收记录

> 2026-12-05 · 新增「DSH 风」设计系统（第 13 套）、独立动效库、分裂按钮与发布页模板 · 发布 tag `v1.1.3`

## 范围

- 从 `https://www.deepseek.com/harness/` 蒸馏公开可观测的视觉与动效规律，落地为第 13 套 token 风格
  `deepseek-harness`：近黑画布、玻璃面板、纯白胶囊主操作、深空蓝强调、逐段模糊入场。
- **新增独立动效库** `design-systems/motions/`（10 个模式），与交互库互不引用：
  根属性 `data-ts-m-*`、类名 `ts-m-`；校验器双向拒绝交叉使用。
- 交互库 25 → 26：新增 `split-button`（主操作 + 平台菜单，选中回写主按钮）。
- 新增模板 `product-launch`（玻璃光晕首屏 + 能力卡 + 命令复制 + 生态 CTA）。
- `canvas_style` 新增 `action=motion`；导出站按需产出 `motions.css/js`；lint 新增 `motion` 规则。
- 未改工具数量（9 个）、项目格式（v1）、权限与工作区边界；未触碰 `official-website/`。

## 关键实现

- `design-systems/styles/deepseek-harness/{tokens.json,meta.json}`：116 个 `--ts-*` 变量，
  与既有 12 套 key 集合完全一致；`modes.dark=true`，深色为唯一语义。
- `design-systems/motions/{motions.json,motions.css,motions.js}`：10 个动效；仅 `rise-in` 与暂停需要脚本；
  CSS 只用 `--ts-*` 变量；减少动效统一 0.01ms。
- 职责边界（构建期硬校验）：动效骨架含 `data-ts-*`（非 `data-ts-m-*`）→ 报错；动效条目声明 `ts-i-` 类 → 报错；
  `motions.js` 禁 `fetch`/存储/cookie/外链；缺 `prefers-reduced-motion` 块 → 报错。
- 注入：`src/design.ts` 新增 `detectMotions` 与独立注入块 `id="tianshu-motions"`；
  纯 CSS 动效不注入脚本；交互与动效运行时各注入一次、互不覆盖。
- 导出：`src/site.ts` 新增 `pageUsesMotions`；`pageUsesInteractions` 显式排除 `data-ts-m-*` 前缀。
- 模板校验放开动效契约类（与交互类合并为允许集合），未声明类仍构建期报错。

## 验证记录

| 项 | 命令/方式 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | 通过 |
| 构建 | `npm run build` | 通过；`dist/index.mjs`、`dist/web/*`、`dist/design/**` 已重建 |
| 构建确定性 | 连续两次构建后全文件 sha256 汇总 | 两次结果相同（`82cc6fa1…`） |
| 动效库契约 | `test/design.motion.test.mjs` | 11/11 通过（含 4 个负例：交互根属性、`ts-i-` 类、未定义变量、非法 rootAttr/重复 id） |
| 动效注入链路 | 同上 e2e | 纯 CSS 动效只注入 `motions.css`；`rise-in` 注入 `motions.js`；与交互运行时并存各一份 |
| 设计系统全套 | `design.catalog` / `design.interact.*` / `design.states` / `design.inject` / `server` | 通过 |
| 导出与 codegen | `export` / `design-doc` / `codegen` / `aesthetic.codegen` | 通过；`verify:codegen` 正向 2 / 反向 4 |
| 视觉证据 | 无头 Edge 1440×1100 | `product-launch-top.png` / `product-launch-bottom.png`（`.claude/deepseek-harness-distill/`） |
| 注入链路 | `canvas_style set → template product-launch → canvas_upsert_page` | tokens/组件/交互/动效全部注入；入场 `opacity=1`、滚动入场 `--visible`、双运行时并存；分裂按钮 `aria-expanded` 切换、选中回写「Windows（64 位）」；零运行时错误 |
| 对比度 | 构建期门禁 + 手算 | 正文 19.80 / 次要 10.40 / muted 7.61 / 主按钮 19.80 |
| 第三方声明 | `npm run notices:check` | 37 个组件，声明最新 |
| 插件自检 | `npm run check:plugin` | 通过（9 个工具） |
| 跨风格同构 | `test/design.catalog.test.mjs` | 13 套变量/组件类/交互类/动效类/模板 id 全部一致 |
| 发布 | tag `v1.1.3` → `release.yml` | 由 workflow 复跑同一门禁并创建 GitHub Release |

## 全量实测

| 项 | 实测 |
|---|---|
| 命令 | `npm test`（`--test-concurrency=1`，独占机器，无并行验证任务） |
| 结果 | 839 项：838 pass / 0 fail / 1 skip |
| 日志 | `.claude/test-1.1.3.log`（本地证据，`.claude/` 不入库） |
| 新增用例 | `test/design.motion.test.mjs` 11 项全部通过 |
| 构建产物 | 发布前 `npm run build` 后 `git status -- dist` 为空（dist 与源码一致） |

## Windows 真机验收

> 由项目所有者在 Windows 10 真机上完成，结论：全部通过。

| 项 | 环境 / 方式 | 结果 |
|---|---|---|
| 安装与激活 | 天枢 harness 真机安装本版插件，加载 9 个工具 | 通过 |
| 画布启动 | 打开画布、页面列表 / 预览 / 导出入口可用 | 通过 |
| 设计风格 | 锁定 DSH 风（第 13 套），页面按 token 渲染 | 通过 |
| 动效库 | 入场、滚动入场、跑马灯、展开详情在真机浏览器生效 | 通过 |
| 交互库 | 分裂按钮展开/选择回写、复制命令可用 | 通过 |
| 模板 | 取用 product-launch 模板并写入页面 | 通过 |
| 写入与校验 | 页面写入自动注入 tokens/组件/交互/动效，风格检查正常 | 通过 |

## 已知边界

1. 蒸馏只覆盖公开页面可观测的视觉/交互/动效规律：视频、canvas 演示 bundle、图片、二维码、
   自托管字体与 logo 未收录；光晕与入场以 CSS 重新实现，不追求逐像素一致。
2. 动效库是新增子系统：动效与交互**刻意不共享运行时**，组合页面会同时注入两份脚本（各 1–2 KB 级）。
3. `rise-in` 依赖 `IntersectionObserver`；不支持或用户要求减少动效时直接呈现终态，不会永久隐形。
4. `marquee` 需要把内容复制两份以保证无缝；内容更新时两份必须同步修改。
