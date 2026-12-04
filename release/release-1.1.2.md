# 天枢画布设计 v1.1.2

> 2026-12-05 · Apache-2.0

次版本：新增第 12 套设计风格「Gemini 风」，交互库从 23 个扩展到 25 个，
并新增模型发布页模板。工具仍为 9 个，项目格式保持 v1，权限三布尔不变。

## 新风格：Gemini 风（`deepmind-gemini`）

从 Google DeepMind 的 Gemini 模型页蒸馏公开可观测的视觉与交互规律，按本项目 token 契约重写：

- **色彩**：石墨黑主操作（`#121317`）而非品牌蓝，Gemini 蓝只作链接、焦点与数据强调；
  纯白画布 + `#f8f9fc` 容器，深色模式为 `#121317` 画布 + 近白文字。全部 AA 达标
  （正文 18.56、次要 9.29、深色 muted 7.03）。
- **排版**：Google Sans Flex 气质字阶（11→48px），大标题 -0.023em 收紧字距，正文 +0.012em。
- **形状**：48px 全圆角胶囊按钮、16px 卡片、36px 大面板、发丝描边、近零阴影，
  毛玻璃仅用于首屏浮层按钮。
- **动效**：150ms / 300ms 两档、`cubic-bezier(0.16,1,0.3,1)` 入场曲线。

## 交互库 23 → 25

- **`carousel` 卡片轮播**：`scroll-snap` 停靠 + 上/下一张 + 圆点 + 计数，支持
  ←→/Home/End，滚动后自动同步；运行时补 `role=region`、每张 `role=group` 与
  `aria-roledescription`，翻页通过共享播报区报告位置。
- **`hero-glow` 首屏光晕**：多层径向渐变 + 点阵颗粒 + 指针位置平滑跟随（rAF 插值），
  仅精细指针且未减弱动效时启用，无 canvas、无外链。
- 两条交互都复用统一运行时与 `ts-i-` 前缀，未新增任何脚本依赖；页面用到才注入。

## 新模板：`showcase`

模型发布页骨架：光晕首屏（eyebrow + 标题 + 胶囊 CTA）→ 能力卡三栏 → 基准数据表 →
用户评价轮播 → 双入口行动区。只用已声明组件类与交互类，无脚本、样式块与外链。

## 工程改动

- 模板校验允许使用交互契约类（`ts-i-*`），未声明的类仍然构建期报错。
- 新风格登记进 `index.json`、`NOTICE.md`、README 与站点换肤生成器；12 套风格
  变量集合、组件类、交互类与模板 id 保持逐项同构。
- 修复 `interaction-aria.e2e` 日期夹具写死 2026-11 导致的跨月假失败（改为当月今天），
  该用例在 12 月起的真实运行中已复现失败。
- 未触碰 `official-website/`；未改动工具定义、项目格式与安全边界。

## 复测记录

| 项 | 命令/方式 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | 通过 |
| 构建 | `npm run build` | 通过；`dist/design/**`、`dist/index.mjs`、`dist/web/*` 已重建 |
| 构建确定性 | 连续两次构建全文件 sha256 | 一致 |
| 全量测试（本地串行） | `npm test` | 见 `docs/review-1.1.2-acceptance.md`「全量实测」 |
| 视觉核对 | 无头 Edge，1440×1100 浅/深双模截图 | 光晕首屏、胶囊按钮、卡片、表格与轮播均按 token 渲染 |
| 注入链路 | set → template → upsert | 交互运行时随页注入；轮播计数、圆点与光晕跟随实测生效；零运行时错误 |
| 第三方声明 | `npm run notices:check` | 37 个组件，声明最新 |
| 插件自检 | `npm run check:plugin` | 通过 |
| 原型客观检查 | `npm run verify:prototypes` | 本机连跑 4 次均在滚动拼接截图处退出（位置漂移，单跑均通过）；`dist/design/prototypes` 与 v1.1.1 逐字节相同；交由 release workflow 复跑，失败即阻断发布 |
| 发布 | tag `v1.1.2` → `release.yml` | 由 workflow 复跑同一门禁并创建 GitHub Release |
