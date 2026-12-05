/**
 * 画布待机态（等原型出现前的空态）：品牌图标 + 标题 + 说明 + 4 行快捷键。
 *
 * 顶部用应用图标（brand-icon.png，构建期内联为 data: URI）保持品牌形象；
 * 不使用 video（CSP 无 media-src）与 emoji（项目规则）。
 * 常驻快捷键条已移除，只在空态说明一次。
 */
import type { ReactNode } from 'react'
import brandIcon from './brand-icon.png'

/** 键帽：如「空格」「Ctrl」。 */
function Keycap({ children }: { children: ReactNode }) {
  return <span className="empty-state__keycap">{children}</span>
}

/** 指针键帽：纯 CSS 鼠标图标 + 文字（如「滚轮」「点击」）。 */
function PointerKeycap({ children }: { children: ReactNode }) {
  return (
    <span className="empty-state__keycap empty-state__keycap--pointer">
      <span className="empty-state__mouse" aria-hidden="true" />
      <span>{children}</span>
    </span>
  )
}

/** 一行快捷键：左侧键帽（右对齐）+ 右侧说明（左对齐）。 */
function ShortcutRow({ keys, label }: { keys: ReactNode; label: string }) {
  return (
    <div className="empty-state__row">
      <div className="empty-state__keys">{keys}</div>
      <span className="empty-state__label">{label}</span>
    </div>
  )
}

export function EmptyState() {
  return (
    <div className="empty-state">
      <div className="empty-state__card">
        <img className="empty-state__brand" src={brandIcon} alt="" width={44} height={44} />
        <h1 className="empty-state__title">画布是空的</h1>
        <p className="empty-state__desc">在对话里让天枢生成原型，页面会贴到这块画布上。</p>

        <div className="empty-state__shortcuts" aria-label="常用快捷键">
          <ShortcutRow keys={<><Keycap>空格</Keycap><Keycap>左键拖动</Keycap></>} label="任意位置平移画布" />
          <ShortcutRow keys={<><Keycap>Ctrl</Keycap><PointerKeycap>滚轮</PointerKeycap></>} label="缩放" />
          <ShortcutRow keys={<PointerKeycap>滚轮</PointerKeycap>} label="平移" />
          <ShortcutRow keys={<PointerKeycap>点击</PointerKeycap>} label="选中元素（Ctrl 点击选最内层）" />
        </div>
      </div>
    </div>
  )
}
