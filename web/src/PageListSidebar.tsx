/**
 * 左侧页面列表：列出画布上的页面节点，点击选中并定位到该节点。
 * 只做展示与定位，选中状态由 App 统一管理（与画布/面板保持同步）。
 * 底部展示只读的设计风格：风格由 AI 通过 canvas_style 设定，画布上不可切换。
 */
import { DeviceIcon } from './icons'
import { StyleSwitcher } from './StyleSwitcher'
import type { ApiDesignCatalog } from './api'
import type { PageFlowNode } from './PageNode'

export interface PageListSidebarProps {
  nodes: PageFlowNode[]
  selectedId: string | null
  onPick: (id: string) => void
  catalog: ApiDesignCatalog | null
  design: { styleId: string; updatedAt: number } | null
}

export function PageListSidebar({ nodes, selectedId, onPick, catalog, design }: PageListSidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar__head">
        <span>页面</span>
        <span className="sidebar__head-count">{nodes.length}</span>
      </div>
      <ul className="sidebar__list">
        {nodes.map((n) => (
          <li key={n.id}>
            <button
              type="button"
              className={`sidebar__item${n.id === selectedId ? ' is-active' : ''}`}
              onClick={() => onPick(n.id)}
              title={n.data.title}
            >
              <DeviceIcon type={n.data.deviceType} size={14} />
              <span className="sidebar__title">{n.data.title}</span>
              <span className="sidebar__size">
                {n.data.width}×{n.data.height}
              </span>
            </button>
          </li>
        ))}
        {nodes.length === 0 && <li className="sidebar__empty">生成后会出现在这里</li>}
      </ul>
      <div className="sidebar__foot">
        <StyleSwitcher catalog={catalog} current={design} />
      </div>
    </aside>
  )
}
