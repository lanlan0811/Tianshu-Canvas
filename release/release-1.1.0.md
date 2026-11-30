# 天枢画布设计 v1.1.0

> 2026-11-29 · Apache-2.0

次版本：把 UI/UX 验收从「只报告」升级为「机器判定 + 自动闭环」。
工具仍是 9 个（`canvas_audit` 新增 `slop` / `gate` 两个 action），项目格式保持 v1，权限三布尔不变。

## 交付闸门（`canvas_audit action=gate`）

`gate` 一次跑完 11 项确定性检查，**全部通过才签发合格回执**：

契约 · 风格 slop · a11y（桌面 1440 + 移动 375）· 内容非空 · 工艺 · 状态 · 渲染 slop ·
三视口审阅 · 动效（指定选择器时）· 视觉基线 · UX 证据链。

- **fail-closed**：缺证据即失败；唯一「不适用」是该页结构上不存在该检测面。
- **不接受弱化参数**：`threshold` / `ignore` / `style_id` / `update_missing` / `min_contrast` 等传入即拒绝；
  阈值固定（像素差 8、正文对比度 4.5、UX 合格线 70 分）。
- **不采信页面豁免**：`<!-- tianshu-lint-disable ... -->` 在 gate 里不会让发现消失，豁免数量记为失败项。
- **只读**：除回执外不改页面、项目、UX 记录与基线；视觉比较固定 `updateMissing:false`。
- **回执可过期**：记录签发时页面 sha256；页面改动后 `canvas_get_state` 标注「已过期」。
- **失败可驱动修复**：每行 `FAIL <check>/<rule> page=<id> @<selector|line|viewport> :: <message> :: fix: <怎么改>`。

`gate` 是 `canvas_audit` 中唯一会因页面质量返回 `isError` 的 action；其余 action 仍只报告。
`gate PASS` 只代表确定性门禁通过，不等于审美通过。

## 关闭假绿路径

- **contract 不再自证**：生成测试的期望变量/类取自风格 manifest，风格断言不再恒真；未锁定风格时显式 skip。
- **UX 三段证据链**：session / a / b / 页面四方 sha256 绑定，A 记录后不可覆盖，页面或风格变化必须重审；
  存在 P0 时档位封顶「严重」、P1 封顶「可接受」。
- **空扫不再当通过**：a11y / quality / 渲染 slop 标记空扫描；review 对 <3 元素记 error。
- **states 防重语义收紧**：不再因页面任意脚本含 `disabled` 就认为表单已防重。
- **drift 损坏快照报错**：不再静默当成首次运行。
- **quality 模式画像生效**：`read` / `operate` 把装饰类规则降级为建议（此前该参数被忽略）。

## 渲染级反 slop（`canvas_audit action=slop`）

用真实浏览器读 computed style 与几何，新增 6 条规则：

| 规则 | 判据 | 级别 |
|---|---|---|
| `eyebrow-above-heading` | 标题上方的宽字距/全大写/明显更小的单行标签（量表唯一硬禁令） | fail |
| `colored-glow` | 零偏移、blur ≥20px、非中性的彩色阴影 | warn |
| `large-gradient-surface` | 占视口 ≥15% 且无文字的渐变面 | warn |
| `uniform-card-chrome` | ≥6 个同圆角/同阴影/同底色的卡片 | warn |
| `pill-spam` | 同父下 ≥4 个全圆角短标签 | warn |
| `nested-card-radius` | 卡中卡且两层圆角都 ≥12px | warn |

精度优先：3 份原创原型实测零命中（不误报），构造的 eyebrow 页面实测必中（召回）。

## 用户方向确认可验证

- `brief.confirmedDirection` 增 `via` 字段：
  - `canvas-ui` — 用户在画布节点工具栏点「确认方向」（`POST /api/confirm`，cookie 鉴权 + CSRF 头 + 草稿校验）；
  - `agent` — 模型通过 `canvas_style action=brief` 写入，**不能作为用户证据**。
- `canvas_get_state` 如实区分两者；旧数据按 `agent` 读，不冒充历史点击。

## 其他

- `skills/SKILL.md` 交付流程改为闭环：check_style → ux 三段 → **gate** → 按 fix 修 → 重跑（至多 3 轮）→
  仍失败如实交付并列出未通过项；修正原先「review 与 ux 共用截图」的不实表述。
- 新增 `docs/review-1.1.0-acceptance.md`（进发行包）。
- 新增测试：`test/gate.unit.test.mjs`、`test/gate.e2e.test.mjs`、`test/audit.slop.test.mjs`、
  `test/audit.slop.e2e.test.mjs`、`test/brief.ui.test.mjs`，并扩充 ux / contract / quality / drift 用例。

## 复测记录

| 项 | 命令/方式 | 结果 |
|---|---|---|
| 全量测试 | Unknown command: "test"


Did you mean this?
  npm test # Test a package
To see a list of supported npm commands, run:
  npm help（串行） | 828 项 → 827 pass / 0 fail / 1 skip |
| 插件自检 |  | 9 个工具握手一致，125 文件 / 4901.5 KiB |
| codegen |  | 正向 2 项 / 反向 4 项通过 |
| 原型客观检查 |  | 44/44 通过，审美待人工评审 |
| 交付闭环 |  | FAIL（带 fix）→ 按 fix 修 → PASS |
| 发布 | tag  → release.yml | 17 步全绿，GitHub Release 已创建 |

## 已知边界

1. UX 分数仍是模型自评（`source:'model'`）；gate 只约束证据完整性、P0 与 70% 下限，不判定审美。
2. A 阶段隔离是协议隔离（证据文件在工作区内）；缓解是不可覆盖 + sha 绑定 + 档位封顶。
3. motion 采样非定步长；`frames<3` 在 gate 里判失败。
4. 视觉基线缺省不进仓库；需要门禁覆盖时用 `require_baseline:true`。
5. 旧 ux 会话（schema 1）不能作交付证据，需重跑。
