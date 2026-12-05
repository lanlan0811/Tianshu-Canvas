# 天枢画布设计 v1.1.3

> 2026-12-05 · Apache-2.0

次版本：新增第 13 套设计风格「DSH 风」、**独立动效库**（10 个动效）与 1 个交互模式，
并新增产品发布页模板。工具仍为 9 个，项目格式保持 v1，权限三布尔不变。

## 新风格：DSH 风（`deepseek-harness`）

从 DeepSeek Harness 发布页蒸馏公开可观测的视觉与动效规律，按本项目 token 契约重写：

- **色彩**：近黑画布 `#0a0a0a` 配半透明玻璃面板与 `hsla(0,0%,100%,.08)` 发丝描边；
  主操作是**纯白胶囊按钮**（`#fff` 底 + `#0a0a0a` 字），深空蓝 `#4d6bfe` 只作链接与焦点。
  全部 AA 达标：正文 19.80、次要 10.40、muted 7.61。
- **排版**：标题 Montserrat 气质 28→48px、`-0.02em` 收紧；眉标 0.22em 全大写字距。
- **形状**：胶囊按钮 100px、卡片 24px、面板 16px、媒体 12px；玻璃 `blur(12px)`，
  浮层阴影 `0 12px 32px rgba(0,0,0,.08)`。
- **首屏**：深空蓝径向光晕（近黑遮罩逐层淡出）+ 三段式「模糊上浮」入场。

## 独立动效库（新增目录 `design-systems/motions/`）

动效库与交互库**完全独立、互不引用**：动效只管「怎么动」，交互只管「怎么响应操作」。

- 根属性固定 `data-ts-m-*`、类名固定 `ts-m-`；构建期校验器拒绝动效条目出现交互根属性
  或 `ts-i-` 类，也拒绝动效源码引用交互运行时。
- 10 个模式：`enter-blur`（模糊上浮入场）/ `stagger`（子项错峰）/ `rise-in`（滚动入场）/
  `press-ripple`（按钮径向扩散）/ `clip-reveal`（擦除显现）/ `float-loop`（循环漂浮）/
  `pulse-dot`（呼吸状态点）/ `shimmer`（骨架微光）/ `disclose`（高度展开）/
  `marquee`（无限横向滚动）。
- **按需注入**：写入页面时只在用到 `data-ts-m-*` / `ts-m-*` 时注入 `motions.css`；
  只有 `rise-in` 与「暂停演示」需要脚本时才注入 `motions.js`。纯 CSS 动效零脚本。
- 页面级暂停：`data-ts-m-pausable` + `data-ts-m-pause-toggle`，同步 `aria-pressed` 与按钮文案。
- 减少动效统一缩短到 0.01ms（`rise-in` 直接呈现终态），不删除动画事件。
- 取用入口：`canvas_style（action=motion, motion_id=<id>）`；`action=get` 同时列出动效清单。

## 交互库 25 → 26

- **`split-button` 分裂按钮**：主操作 + 分隔线 + 下拉箭头（桌面端下载 + 平台菜单形态）；
  点箭头或 ↓/Enter 打开，↑↓/Home/End 移动，Esc 关闭并归还焦点；选中项把文案回写主按钮、
  通过共享播报区报告并派发 `ts:select`。展开时箭头旋转 180°。

## 新模板：`product-launch`

深色产品发布页骨架：玻璃光晕首屏（眉标 + 大标题 + 分裂下载按钮）→ 能力卡四宫格
（含无限滚动、状态点、展开详情、骨架微光）→ 开发者命令复制 → 插件生态 CTA。
模板同时用到交互库（split-button、copy-code）与动效库（enter-blur、stagger、rise-in、
clip-reveal、press-ripple、marquee、pulse-dot、shimmer、disclose），证明两库可并存而不互相侵入。

## 工程改动

- 构建：新增 `validateMotions` 校验器（类前缀、根属性、职责边界、CSS 变量、运行时禁用能力、
  减少动效块）与动效共享资产发布（内容寻址）。
- 运行时：`ResolvedStyle` 增加 `motions`；注入结果新增 `motionsUsed`；自定义风格复用共享动效资产
  并校验 token 覆盖。
- 导出站：按页判定是否挂 `motions.css` / `motions.js`，与 `interactions.*` 分立。
- `canvas_style` 新增 `action=motion`；`canvas_check_style` 新增 `motion` 规则（用了动效但缺样式）。
- 新风格登记进 `index.json`、`NOTICE.md`、README 与站点换肤生成器；13 套风格变量集合、
  组件类、交互类、动效类与模板 id 保持逐项同构。

## 复测记录

| 项 | 命令/方式 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | 通过 |
| 构建 | `npm run build` | 通过；`dist/design/**`、`dist/index.mjs`、`dist/web/*` 已重建 |
| 构建确定性 | 连续两次构建全文件 sha256 | 一致（`82cc6fa1…`） |
| 全量测试（本地串行） | `npm test` | 见 `docs/review-1.1.3-acceptance.md`「全量实测」 |
| 视觉核对 | 无头 Edge，1440×1100 | 光晕首屏、分裂按钮、玻璃卡片、跑马灯按 token 渲染 |
| 注入链路 | set → template → upsert | tokens/组件/交互/动效全部注入；入场终态、滚动入场、双运行时并存；分裂按钮展开与文案回写；零运行时错误 |
| 第三方声明 | `npm run notices:check` | 37 个组件，声明最新 |
| 插件自检 | `npm run check:plugin` | 通过 |
| 发布 | tag `v1.1.3` → `release.yml` | 由 workflow 复跑同一门禁并创建 GitHub Release |
