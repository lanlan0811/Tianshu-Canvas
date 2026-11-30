/**
 * 设计页节点：反缩放标题栏 + 沙箱 iframe。
 *
 * 关键技巧（复刻自 Trae SOLO）：
 *  - 标题栏内层用 transform:scale(1/zoom) + width:100%*zoom 抵消画布缩放，
 *    使标题在任何缩放级别下视觉尺寸恒定（只有内容真正缩放）。
 *  - 内容用 iframe 以逻辑分辨率渲染原型；iframe 无 allow-same-origin（opaque origin），
 *    只能通过 postMessage 通信，原型无法读取画布页面的任何状态。
 *
 * v0.1.2：iframe 注册到探针桥；页面内元素选中时标题栏显示徽标。
 */
import { memo, useEffect, useRef } from 'react'
import { Handle, Position, useStore, type NodeProps, type Node } from '@xyflow/react'
import { DeviceIcon } from './icons'
import { registerIframe, unregisterIframe } from './ProbeBridge'
import { useCanvasActions } from './actions'
import { NodeToolbar } from './NodeToolbar'

export interface PageNodeData extends Record<string, unknown> {
  title: string
  width: number
  height: number
  deviceType: string
  ws: string
  /** 原型内容版本，变化时 iframe 重新加载。 */
  rev?: number
  /** 测得的内容高度（含边框）；节点高度不低于设计高度。 */
  contentHeight?: number
  /** 该页当前是否选中了页面内元素（标题栏显示徽标） */
  elementSelected?: boolean
  /** 该页待处理（未解决）批注数，>0 时标题栏显示徽标。 */
  commentCount?: number
  /** 未确认的方向草稿；有值时节点工具栏显示「确认方向」。 */
  draftDirection?: string | null
}

export type PageFlowNode = Node<PageNodeData, 'page'>

const HEADER = 28

export const PageNode = memo(function PageNode({ id, data, selected, dragging }: NodeProps<PageFlowNode>) {
  const zoom = useStore((s) => s.transform[2])
  const inv = 1 / zoom
  const width = data.width
  const height = Math.max(data.height, data.contentHeight ?? 0)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const actions = useCanvasActions()

  useEffect(() => {
    return () => unregisterIframe(id)
  }, [id])

  return (
    <div
      className={`page-node${selected ? ' page-node--selected' : ''}`}
      style={{ width, height, ['--inv' as string]: String(inv) }}
    >
      {/* 拖动时盖住 iframe，避免页面里的 pointer 事件把拖拽抢走（鼠标移出 iframe 才结束）。 */}
      {dragging && <div className="page-node__drag-shield" aria-hidden="true" />}
      {selected && actions && (
        <div
          className="node-toolbar-wrap"
          style={{ transform: `scale(${inv})`, transformOrigin: 'bottom left' }}
        >
          <NodeToolbar
            node={{ id, type: 'page', position: { x: 0, y: 0 }, data } as PageFlowNode}
            onRename={actions.rename}
            onDuplicate={actions.duplicate}
            onRemove={actions.remove}
            draftDirection={data.draftDirection ?? null}
            onConfirmDirection={actions.confirmDirection}
          />
        </div>
      )}
      <Handle type="target" position={Position.Left} id="in" className="page-node__handle" />
      {/* 标题栏悬于节点上方、不参与布局：画布高度 = HEADER × inv，屏幕上恒为 HEADER px，
          内层以固定 HEADER 高度反缩放，永远不会溢出到 iframe 区域被遮挡。 */}
      <div className="page-node__header" data-device={data.deviceType} style={{ height: HEADER * inv }}>
        <div
          className="page-node__header-inner"
          style={{ height: HEADER, transform: `scale(${inv})`, transformOrigin: 'top left', width: `${100 * zoom}%` }}
        >
          <DeviceIcon type={data.deviceType} size={14} />
          <span className="page-node__title">{data.title}</span>
          {data.elementSelected && <span className="page-node__badge">已选元素</span>}
          {!!data.commentCount && <span className="page-node__badge">批注 {data.commentCount}</span>}
          <span className="page-node__size">
            {data.width}×{data.height}
          </span>
        </div>
      </div>
      <div className="page-node__body">
        <iframe
          ref={iframeRef}
          className="page-node__iframe"
          title={data.title}
          src={`${location.pathname}page/${encodeURIComponent(id)}?ws=${encodeURIComponent(data.ws)}${data.rev ? `&v=${data.rev}` : ''}`}
          sandbox="allow-scripts"
          loading="lazy"
          onLoad={() => registerIframe(id, iframeRef.current?.contentWindow ?? null)}
        />
      </div>
      <div className="page-node__frame" />
      <Handle type="source" position={Position.Right} id="out" className="page-node__handle" />
    </div>
  )
})

export const nodeTypes = { page: PageNode }
