/**
 * 顶部工具条：页面列表开关 + 品牌标 + 导出。
 * 缩放进右下缩放坞，设计风格与保存状态进左栏底部；顶栏只留必要动作。
 * 导出下拉沿用 .export-menu* 类名（导出模式与既有测试依赖）。
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronIcon, DownloadIcon, SidebarIcon } from './icons'
import brandIcon from './brand-icon.png'

export interface TopBarProps {
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onExport: (kind: 'png' | 'zip' | 'both') => void
  busy?: boolean
  /** 没有页面时禁用导出：空画布没有可导出的内容。 */
  disabled?: boolean
}

export function TopBar({ sidebarOpen, onToggleSidebar, onExport, busy, disabled }: TopBarProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    function onClick(e: MouseEvent): void {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onClick)
    return () => window.removeEventListener('mousedown', onClick)
  }, [])

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  function pick(kind: 'png' | 'zip' | 'both'): void {
    setOpen(false)
    triggerRef.current?.focus()
    onExport(kind)
  }

  return (
    <header className="topbar">
      <div className="topbar__tools">
        <button
          type="button"
          className={`topbar__btn${sidebarOpen ? ' is-on' : ''}`}
          title="页面列表"
          aria-label="页面列表"
          aria-pressed={sidebarOpen}
          onClick={onToggleSidebar}
        >
          <SidebarIcon size={16} />
        </button>
      </div>
      <div className="topbar__brand">
        <img className="topbar__mark" src={brandIcon} alt="" width={18} height={18} />
        <span className="topbar__name">天枢画布</span>
      </div>
      <div className="topbar__spacer" />
      <div className="export-menu" ref={ref}>
        <button
          type="button"
          className="btn btn--primary export-menu__trigger"
          ref={triggerRef}
          aria-expanded={open}
          aria-controls="canvas-export-options"
          onClick={() => setOpen((v) => !v)}
          disabled={busy || disabled}
        >
          <DownloadIcon size={14} /> {busy ? '导出中…' : '导出'}
          <ChevronIcon size={13} />
        </button>
        {open && (
          <div className="export-menu__list" id="canvas-export-options" role="group" aria-label="导出选项">
            <button type="button" onClick={() => pick('png')}>
              画布截图 PNG
            </button>
            <button type="button" onClick={() => pick('zip')}>
              原型打包 ZIP
            </button>
            <button type="button" onClick={() => pick('both')}>
              两者都要
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
