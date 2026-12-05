# v1.2.0 验收记录

> 2026-12-05 · 动效库 10 → 45、独立装饰风格库（5 套）、空格+左键任意位置平移 · 发布 tag `v1.2.0`

## 范围

- **动效库扩到 45 种**（新增 35）：entrance / feedback / ambient / scroll / text 五类，
  全部只用 `--ts-*` 变量、全部独立于交互库；新增可选 `trigger` 字段并在构建期校验枚举值。
- **独立装饰风格库** `design-systems/art-styles/`（5 套：像素风 / 构成主义 / 等高线 / 工业 / 抽象艺术）：
  与 token 风格正交，只做纹理/构图/构件，颜色全部来自已锁定 token 的 `--ts-*`。
- **空格 + 左键在画布任意位置平移**（含节点、连线与页面 iframe）。
- 未改工具数量（9 个）、项目格式（v1）、权限与工作区边界；未触碰 `official-website/`。

## 关键实现

- 动效：`design-systems/motions/{motions.json,motions.css}`；
  新增全 CSS 动效（含 `animation-timeline: view()` 的 scroll 类与 conic 描边扫光），
  循环类统一纳入 `ts-m-paused`，减少动效统一缩短到 0.01ms；
  `trigger` 由 `scripts/design/design-validate.mjs` 的 `validateMotions` 校验，
  `motionDocument` 与 `action=motion` 输出触发方式。
- **潜伏 bug 修复**：`src/design.ts` / `src/lint.ts` 的动效根属性正则把 `\b`/`\s` 写成退格与字母 s，
  「只写根属性、不写类」时检测不到；`src/designCustom.ts` 编译自定义风格时补上 `motionClasses/motionIds`，
  内置动效不再在自定义风格下永不注入。
- 装饰风格：
  - 源数据 `design-systems/art-styles/{index.json,*.css}`；每条选择器必须以
    `:where([data-ts-as-<id>], [data-ts-as-project="<id>"])` 开头。
  - 构建期 `scripts/design/art-validate.mjs`：id / rootAttr / 类与 CSS 一一对应、作用域、变量白名单
    （只允许 `--ts-*` 与已定义 `--as-*`）、无裸 hex / 外链 / `url()` / 脚本 / 动画；产物写 `dist/design/art-styles/`。
  - 运行时 `src/artStyles.ts`：`injectArtStyle(html, projectArtId, tokenStyleId)` 幂等；
    `tokenStyleId === null` 时只剥离不注入；解锁时连页面级标记一起清除。
  - 数据：`Project.artStyle`（可选，读取时归一化：id 必须 kebab、时间戳有限，否则丢弃）；
    `applyProjectArtStyle` 与项目事务/损坏保护同 `applyProjectStyle`；解除 token 风格会连带解除装饰风格。
  - 入口：`canvas_style action=art`（list / get / set / free，`set_current` 显式开关），工具仍 9 个；
    `canvas_get_state` 显示装饰风格；`history` 新增 `art.style`。
  - 隔离：`ts-as-*` 计入 lint / 契约 / 漂移的合法类；`data-ts-as-*` 不被误判为缺交互运行时；
    art 注入块在 lint 与规则引擎中被掩码；导出 ZIP 保留 art 块。
- 画布平移：
  - `web/src/PanCatcher.tsx`：空格时铺满画布的透明覆盖层，左键拖拽 `setViewport`，
    结束/滚轮后持久化；`web/src/styles.css` 的 `.pan-catcher`（z-index 5，高于 renderer）。
  - `src/probe.ts`：编辑态转发 `__vd_space`（可编辑元素内不拦截）；`ProbeBridge` 新增 `onSpace`；
    `App.tsx` 用 `useKeyPress('Space') || iframeSpace` 决定覆盖层。
  - 文档：`README.md` 画布操作、`EmptyState` 快捷键、`canvas_open` 提示。

## 验证记录

| 项 | 命令/方式 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | 通过 |
| 构建 | `npm run build` | 通过；`dist/index.mjs`、`dist/web/*`、`dist/design/**`（含 `art-styles/`）已重建 |
| 构建确定性 | 连续两次构建后全部产物 sha256 汇总 | 两次相同（`2927abcf…`） |
| 动效契约 | `test/design.motion.test.mjs` | 13/13 通过（45 条计数、非法 trigger、重复 rootAttr、只写根属性注入） |
| 装饰风格契约 | `test/design.art.test.mjs` | 9/9 通过（目录、作用域、负例、工具、注入幂等、lint、art 掩码、导出） |
| 空格平移 | `test/canvas-pan.e2e.test.mjs` | 通过：iframe / 节点 / 空白处均可平移；节点 x/y 不被误拖；覆盖层随空格出现/消失 |
| 设计系统全套 | `design.catalog` / `design.inject` / `design.custom` / `design.lint` / `design.lint-accuracy` | 通过；13 套 token 风格的同构断言不变 |
| 契约与 golden | `audit.contract` / `golden.check-style` | 通过；现有基线逐字节不变 |
| 导出 | `export` / `design.art` 的 ZIP 用例 | 通过；装饰块保留、交互资产判断不被误触发 |
| 画布回归 | `canvas-state` / `canvas-a11y` / `preview` / `probe` e2e | 通过 |
| 第三方声明 | `npm run notices:check` | 37 个组件，声明最新 |
| 插件自检 | `npm run check:plugin` | 通过（9 个工具） |
| 全量测试 | `npm test`（`--test-concurrency=1`） | 851 项：850 pass / 0 fail / 1 skip（两轮说明见下） |
| 发布 | tag `v1.2.0` → `release.yml` | 由 workflow 复跑同一门禁并创建 GitHub Release |

## 全量实测

| 项 | 实测 |
|---|---|
| 命令 | `npm test`（`--test-concurrency=1`，独占机器，无并行验证任务） |
| 第一轮 | 850 项：847 pass / 2 fail / 1 skip；两项失败均为「改完后未重建/文档未落盘」的测试序问题，不是产品缺陷：<br>① `design.art` 解锁清理用例跑在补丁重建之前；② `release-workflow` 断言的新验收文档尚未创建 |
| 修复 | 补上解锁时清除页面级标记（`stripArtMarkers`）、重建 `dist/`、创建本验收文档 |
| 第二轮（全量） | 851 项：850 pass / 0 fail / 1 skip（新增 1 项 art 掩码用例） |
| 日志 | `.claude/test-1.2.0.log`（本地证据，`.claude/` 不入库） |
| 构建产物 | 发布前 `npm run build` 后 `git status -- dist` 为空（dist 与源码一致） |

## Windows 真机验收

> **待项目所有者完成**：本版尚未在真实天枢 harness 中做真机验收；下表为需要逐项确认的清单，
> 未确认项不得视为通过。真机结论补录后才能作为发行验收材料。

| 项 | 环境 / 方式 | 结果 |
|---|---|---|
| 安装与激活 | 天枢 harness 真机安装本版插件，加载 9 个工具 | 待验收 |
| 画布启动 | 打开画布、页面列表 / 预览 / 导出入口可用 | 待验收 |
| 空格平移 | 在空白、节点、连线与页面内按住空格+左键均可平移；松开后节点可拖、元素可选 | 待验收 |
| 动效库 | 新增 entrance / feedback / ambient / scroll / text 动效在真机浏览器生效；减少动效与暂停正常 | 待验收 |
| 装饰风格 | 锁定工业风后全部页面出现装饰；解锁后属性与样式块干净移除；页面级标记单独生效 | 待验收 |
| 写入与校验 | 组合页面（token 风格 + 3 个新增动效 + 1 套装饰）通过风格检查、契约、审阅与 gate | 待验收 |
| 导出 | ZIP 解压后装饰样式与动效在静态站中生效 | 待验收 |

## 已知边界

1. 装饰风格是**全静态**的（构建期拒绝动画）；要运动请叠加动效库，二者职责分离。
2. 装饰风格依赖 token 风格：未锁定时拒绝锁定装饰风格；解除 token 风格会连带解除装饰风格并清理页面。
3. `view-*` 依赖 CSS 滚动时间线；不支持的浏览器直接呈现终态，不会让内容消失。
4. 空格平移覆盖层只接管左键；右键菜单与顶栏/侧栏/缩放坞不受影响。
5. 页面级装饰标记每页最多一种；项目级与页面级可共存（项目级负责全站，页面级做局部强调）。
