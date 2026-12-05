/**
 * 空格平移覆盖层：按住空格 + 鼠标左键，在画布任意位置平移（含节点、连线与页面 iframe）。
 *
 * 为什么需要覆盖层：React Flow 把 children 渲染在 wrapper 上，不在 d3-zoom 绑定的
 * renderer 内；可拖拽节点自带 nopan，iframe 更是独立文档，事件根本到不了 pane。
 * 因此空格按下时在最上层铺一个透明层，由它接管左键拖拽并直接设置视口。
 *
 * 交互约束：
 *  - 只在 panMode 时渲染；松开空格立即移除，节点拖拽/元素选择恢复；
 *  - 左键按下才平移；右键菜单交给画布原有逻辑；
 *  - 普通滚轮平移、Ctrl/⌘+滚轮缩放，与画布一致，并保存视口。
 */
import { useCallback, useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import { useReactFlow } from '@xyflow/react'

interface PanCatcherProps {
  /** 持续按住空格（含 iframe 内转发）时为 true。 */
  active: boolean
  /** 松开空格后收尾（可选）：用于清理拖拽中状态。 */
  onRelease?: () => void
  /** 拖动结束/滚轮后保存视口（节流由调用方负责）。 */
  onPersistViewport: (viewport: { x: number; y: number; zoom: number }) => void
  /** 保存滚轮后的视口（沿用画布已有的节流路径）。 */
  onWheelViewport: (viewport: { x: number; y: number; zoom: number }) => void
}

interface DragState {
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
}

export function PanCatcher({ active, onRelease, onPersistViewport, onWheelViewport }: PanCatcherProps) {
  const { getViewport, setViewport } = useReactFlow()
  const dragRef = useRef<DragState | null>(null)
  const elRef = useRef<HTMLDivElement>(null)

  // 松开空格时如果还在拖拽，按结束处理，避免留下 stuck 状态。
  useEffect(() => {
    if (active) return
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    onRelease?.()
    onPersistViewport(getViewport())
  }, [active, getViewport, onPersistViewport, onRelease])

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      // 覆盖层只接管空格平移；阻止事件继续传给下面的节点/画布。
      e.preventDefault()
      e.stopPropagation()
      const vp = getViewport()
      dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, originX: vp.x, originY: vp.y }
      try {
        elRef.current?.setPointerCapture(e.pointerId)
      } catch {
        /* 指针已失效时忽略；后续 move 仍按坐标计算 */
      }
    },
    [getViewport],
  )

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      e.preventDefault()
      const vp = getViewport()
      void setViewport({ x: drag.originX + (e.clientX - drag.startX), y: drag.originY + (e.clientY - drag.startY), zoom: vp.zoom })
    },
    [getViewport, setViewport],
  )

  const endDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      dragRef.current = null
      try {
        elRef.current?.releasePointerCapture(e.pointerId)
      } catch {
        /* 已释放 */
      }
      onPersistViewport(getViewport())
    },
    [getViewport, onPersistViewport],
  )

  const onWheel = useCallback(
    (e: ReactWheelEvent<HTMLDivElement>) => {
      const vp = getViewport()
      let next = { ...vp, x: vp.x - e.deltaX, y: vp.y - e.deltaY }
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY / 500)
        next = { ...vp, zoom: Math.min(5, Math.max(0.1, vp.zoom * factor)) }
      }
      void setViewport(next)
      onWheelViewport(next)
    },
    [getViewport, onWheelViewport, setViewport],
  )

  // 吞掉点击与右键：空格拖拽结束的 click 不应取消选中或弹出菜单。
  const swallow = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
  }, [])

  if (!active) return null

  return (
    <div
      ref={elRef}
      className="pan-catcher"
      aria-hidden="true"
      data-testid="pan-catcher"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onWheel={onWheel}
      onClickCapture={swallow}
      onContextMenu={swallow}
    />
  )
}
