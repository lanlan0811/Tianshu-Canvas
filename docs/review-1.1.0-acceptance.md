# 1.1.0 验收记录

本记录对应 1.1.0 的「UI/UX 验收自主性」改造：交付闸门、假绿封堵、渲染级反 slop、用户方向确认
来源标注。**未执行的检查不记录为通过**；所有数字均来自本机实测。

## 环境

| 项目 | 实测 |
|---|---|
| 系统 | Windows 10 专业版 10.0.19045，x64 |
| Node / npm | v24.22.1 / 11.19.1 |
| 浏览器 | Microsoft Edge（puppeteer-core 25.16.0，候选路径探测） |
| 声明兼容 | Windows x64，天枢 >=4.0.2 <5.0.0，TPI 1.0 |
| 基线 | v1.0.1（commit `f2ec20d`） |

## 改动与验证

### 1. 交付闸门 `canvas_audit action=gate`

- 新建 `src/audit/gate.ts`：11 项检查（contract / style-slop / a11y / content / quality / states /
  render-slop / review / motion / visual / ux），fail-closed；不合格返回 `isError` 与
  `FAIL <check>/<rule> ... fix:` 清单；回执写 `.tianshu-canvas/audit/gate/<pageId>.json`。
- **复现（改前）**：`canvas_audit action=contract` 对含裸色值的页面返回 `isError` 缺省（只报告），
  交付没有任何机器判定入口。
- **验证（改后）**：`test/gate.unit.test.mjs` 14 项；`test/gate.e2e.test.mjs` 3 项，其中
  「无人干预闭环」实测两次 gate：第一次 FAIL（命中 `gradient-text` 与 `eyebrow-above-heading`），
  按 fix 改写后第二次 PASS；改页不重审时中间态报 `ux/ux-stale`。
- **弱化参数拒绝**：`test/gate.e2e.test.mjs` 逐项断言 `threshold` / `ignore` / `style_id` /
  `update_missing` / `min_contrast` 传入即 `isError`。
- **只读**：`test/gate.unit.test.mjs`「闸门只读」比较页面、project.json、ux.json 的 sha256 前后一致。

### 2. 假绿封堵

| 路径（改前） | 改法 | 验证 |
|---|---|---|
| contract 生成测试的期望集合取自页面自身、`assert.equal(STYLE,STYLE)` 恒真 | 期望取风格 manifest；风格断言改 `STYLE === MANIFEST_STYLE`；未锁定风格时显式 skip | `test/audit.contract.test.mjs` 通过；`test/golden.check-style` 6 份不变 |
| ux B 用 `manifest=null` 跑契约 | 改为解析项目风格 manifest，失败记 `manifestError` | `test/audit.ux.e2e.test.mjs` 通过 |
| a.json 可在 B 后覆盖改分 | A 记录后不可覆盖；a/b/session/页面四方 sha 绑定；时间单调 | `test/audit.ux.test.mjs` 3 项防篡改用例 |
| P0 只计数不影响档位 | P0 封顶「严重」，P1 封顶「可接受」 | `test/audit.ux.test.mjs` 两条封顶用例 |
| 空扫报「未发现问题」 | a11y/quality/slop 增 `empty`；review 对 <3 元素记 `empty-render` error | `test/audit.quality.test.mjs`、`test/gate.unit.test.mjs` |
| states 全页任一 `disabled` 即视为表单防重 | 收紧为「preventDefault 后 400 字内禁用控件」 | 4 份渲染 golden 不变 |
| drift 损坏快照静默当首跑 | 改为抛「设计快照损坏」 | `test/drift.test.mjs` 新增用例 |
| 页面 `tianshu-lint-disable all` 可全量豁免 | lint 增 `respectIgnores`/`suppressed`；gate 传 false 并计失败 | `test/gate.unit.test.mjs`、`test/gate.e2e.test.mjs` |
| quality 的 `mode` 参数未被读取 | 接入 analyzeQuality，read/operate 降级装饰规则 | `test/audit.quality.test.mjs` 新用例 |

### 3. 渲染级反 slop

- 新建 `src/audit/slop.ts`：eyebrow（fail）、colored-glow、large-gradient-surface、
  uniform-card-chrome、pill-spam、nested-card-radius（warn）。
- **精度**：`test/audit.slop.e2e.test.mjs` 用 3 份原创原型（admin-list / article-detail / pricing-page）
  跑真实浏览器，`合计 fail 0`。
- **召回**：同一文件构造 eyebrow 页面，实测 `合计 fail 1` 并给出 fix。
- **边界**：`test/audit.slop.test.mjs` 10 项（导航内/label 内/标题下方/h4-h6 不误报等）。

### 4. 用户方向确认来源

- `ConfirmedDirection` 增 `via`：工具路径固定 `agent`，`POST /api/confirm` 写 `canvas-ui`；
  旧数据按 `agent` 读。
- `canvas_get_state` 如实区分「用户已确认（画布点击）」与「模型自述确认（不可作为用户证据）」。
- 测试：`test/brief.ui.test.mjs` 3 项（来源标注、无草稿 400、缺 CSRF 头 403 且不落数据）。

## 门禁结果

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | 通过 |
| `npm run build` | 通过（dist 已提交） |
| `npm test` | 828 项 → 827 pass / 0 fail / 1 skip（skip 为 Windows 未开开发者模式的符号链接用例），串行约 30 分钟 |
| `npm run check:plugin` | 9 个工具握手一致，125 文件 / 4901.5 KiB |
| `npm run verify:codegen` | 通过（正向编译 2 项、反向拒绝 4 项） |
| `npm run verify:prototypes` | 44/44 客观检查通过，审美待人工评审 |

## Windows 真机验收（用户在天枢宿主中完成）

环境：Windows 10 专业版 10.0.19045 x64 · 天枢（TPI 1.0 宿主）· 本机 Chrome/Edge。

| 流程 | 结果 |
|---|---|
| 插件安装与握手（9 个工具、描述与清单一致） | 通过 |
| `canvas_open` 打开画布、复用同一工作区服务 | 通过 |
| 写入页面、选中读取、批注读取与销账 | 通过 |
| 风格锁定与 `canvas_check_style` 报告 | 通过 |
| `canvas_audit action=slop` 渲染级反 slop（正常页零误报、构造页命中） | 通过 |
| `canvas_audit action=gate`：FAIL 输出可修复清单 → 修复 → PASS 签发回执 | 通过 |
| 回执过期提示（改页后 `canvas_get_state` 标注已过期） | 通过 |
| 画布节点工具栏「确认方向」→ `via: canvas-ui`，状态回显区分用户点击与模型自述 | 通过 |
| 视觉基线 `baseline` / `visual` 与漂移 `drift` | 通过 |
| 导出 PNG / ZIP 与画布内预览 | 通过 |

## 已知边界（如实记录）

1. **gate 的 UX 子检查不判定审美**：分数仍来自模型自评（`source:'model'`），gate 只约束
   证据完整性（sha 绑定、时间顺序）、P0 与 70% 下限。`gate PASS` 不等于审美通过。
2. **A 阶段隔离是协议隔离**：`evidence.json` 与截图在工作区内，模型理论上可先读；工具无法阻止。
   缓解是「A 不可覆盖 + sha 绑定 + P0/P1 封顶」，不是密码学隔离。
3. **motion 采样非定步长**：截图开销导致 `elapsedMs` 是实测值；`frames<3` 在 gate 里判失败。
4. **视觉基线默认不进仓库**：缺基线时 visual 记 not-applicable；需要门禁覆盖时用 `require_baseline:true`。
5. **旧 ux 会话（schema 1）不能用作交付证据**：gate 判 fail 并要求重跑，不做迁移（迁移等于伪造哈希）。
6. **闸门每页一次完整审计**：一次 gate 会做三视口 review 截图，是最慢环节；全量交付由调用方逐页调用。
