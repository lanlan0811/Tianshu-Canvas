# 天枢画布设计 v1.2.0

> 2026-12-05 · Apache-2.0

次版本：动效库从 10 种扩到 **45 种**，新增**独立装饰风格库**（5 套），画布支持**空格 + 左键在任意位置平移**。
工具仍为 9 个，项目格式保持 v1，权限三布尔不变。

## 动效库 10 → 45（全 CSS，无新运行时）

新增 35 种，全部只用 `--ts-*` 变量、全部独立于交互库（`data-ts-m-*` / `ts-m-`）：

- **entrance（10）**：`fade-in` / `slide-up` / `slide-left` / `slide-right` / `zoom-in` / `flip-in` /
  `rotate-in` / `iris-in`（圆形裁切展开）/ `wipe-down` / `skew-in`。
- **feedback（8）**：`shake`（错误抖动）/ `bounce-soft` / `wiggle` / `jelly` / `pop` / `flash` /
  `ripple-loop`（循环扩散环）/ `border-shimmer`（conic 描边扫光）。
- **ambient（9）**：`float-x` / `sway` / `breathe` / `spin-slow` / `gradient-shift` / `blob-morph` /
  `glow-pulse` / `wave-bars`（声波柱）/ `marquee-y`（纵向滚动）。
- **scroll（4，纯 CSS）**：`view-fade` / `view-slide` / `view-scale` / `view-blur`，
  用 `animation-timeline: view()`；不支持时元素保持终态可见（不隐形、无需脚本）。
- **text（4）**：`tracking-in`（字距收紧）/ `word-mask`（逐词遮罩上浮）/ `underline-draw` / `gradient-text-flow`。

配套改动：

- 每条动效新增可选 `trigger`（load / hover / scroll / loop / interaction），构建期校验枚举值；
  `canvas_style action=motion` 显示触发方式，并注明抓帧审计只适用于交互触发。
- 循环类全部纳入 `ts-m-paused` 页面级暂停；`prefers-reduced-motion` 覆盖全部新增动画。
- **修复潜伏 bug**：`src/design.ts` 与 `src/lint.ts` 的动效根属性正则把 `\b`/`\s` 写成了退格与字母 s，
  「只写根属性、不写类」时检测不到；自定义风格编译补上 `motionClasses/motionIds`，
  内置动效在自定义风格下不再永不注入。

## 独立装饰风格库（新增目录 `design-systems/art-styles/`）

装饰风格与 token 风格是**两条正交的轴**：装饰只做纹理、构图与构件，颜色全部来自已锁定 token 的 `--ts-*`。

- 5 套：`pixel`（像素网格 / 阶梯阴影 / 扫描线）、`constructivist`（粗分割线 / 斜切色块 / 几何构件）、
  `contour`（地形纹理 / 分层色阶 / 细密描边）、`industrial`（警示斜纹 / 铆钉 / 等宽铭牌）、
  `abstract`（自由色块 / 超大圆弧 / 叠色）。
- 用法：
  - 项目级：`canvas_style（action=art, art_style_id=<id>, set_current=true）` → 全量重写页面，
    写入 `<html data-ts-as-project="<id>">` 与 `id="tianshu-art"` 样式块；`art_style_id=free, set_current=true` 解除。
  - 页面级：任意元素加 `data-ts-as-<id>`（每页最多一种），写入页面时自动注入。
  - **前置条件**：装饰风格依赖 token 风格，未锁定时拒绝锁定并给出操作指引；解除 token 风格会连带解除装饰风格。
- 构建期校验（`scripts/design/art-validate.mjs`）：id / rootAttr / 类与 CSS 一一对应、
  **每条选择器都必须带 `:where([data-ts-as-<id>], [data-ts-as-project="<id>"])` 作用域**、
  只用 `--ts-*` 与 `--as-*`、无裸 hex / 外链 / `url()` / 脚本 / 动画。
- 隔离：`ts-as-*` 计入合法类（lint / 契约 / 漂移）；lint 新增 `art` 规则（非法类、缺注入、双标记）；
  `data-ts-as-*` 不再被误判为「缺交互运行时」；art 注入块被掩码，等高线/警示纹不会误报为作者页面样式；
  导出 ZIP 保留 art 块（与页面同貌）。

## 空格 + 左键在任意位置平移

- 新增 `web/src/PanCatcher.tsx` 覆盖层：按住空格时铺在画布最上层，左键拖拽直接平移视口；
  覆盖节点、连线与页面 iframe（它们原本分别被 `nopan` 与独立文档挡住）。
- 空格状态：画布外壳用 `useKeyPress('Space')`；焦点在 iframe 内时由探针转发 `__vd_space`，
  可编辑元素内的空格不拦截。
- 松开空格立即移除覆盖层，节点拖拽与元素选择恢复；拖动结束/滚轮后照常保存视口。
- 端到端回归：`test/canvas-pan.e2e.test.mjs`（真实浏览器）验证 iframe / 节点 / 空白处均可平移，
  且节点 x/y 不被误拖。

## 入口与工具

- `canvas_style`：新增 `action=art` 与参数 `art_style_id` / `set_current`；`action=motion` 显示触发方式；
  描述与 `tianshu.plugin.json` 逐字同步（握手深比较）。
- `canvas_get_state`：显示当前装饰风格与页面级标记提示。
- `canvas_open` 提示、`EmptyState` 快捷键与 README 画布操作同步为「空格 + 左键」。

## 兼容性与边界

- 项目格式仍为 v1：`artStyle` 是可选字段，旧项目无需迁移；未知/非法值在读取时静默丢弃。
- 现有 10 种动效的 id / 类 / 行为不变，只补 `trigger`。
- 装饰风格是全静态的：要动效请用动效库，二者可叠加（装饰管材质，动效管运动）。
- `view-*` 依赖 CSS 滚动时间线：不支持的浏览器直接呈现终态，不会让内容消失。

## 复测记录

见 [docs/review-1.2.0-acceptance.md](../docs/review-1.2.0-acceptance.md)。