/**
 * 选中检查器：展示当前选中项，提供「复制修改请求」（粘给 AI）与元素批注。
 * 不做元素级可视化编辑：用户以批注表达修改意图，由 AI 统一修改。
 */
import { useEffect, useState } from 'react'
import { CheckIcon, CopyIcon, RefreshIcon, TrashIcon } from './icons'
import type { ApiComment, ApiSelection } from './api'

export interface SelectionPanelProps {
  selection: ApiSelection | null
  pageTitle: string | null
  /** 该页（selection.pageId）的批注，按创建时间升序。 */
  comments?: ApiComment[]
  /** 给当前选中元素添加一条批注。 */
  onAddComment?: (input: { pageId: string; xpath: string; tagName: string; textContent?: string; note: string }) => void
  /** 标记批注已解决 / 重新打开。 */
  onToggleResolve?: (id: string, resolved: boolean) => void
  /** 删除一条批注。 */
  onRemoveComment?: (id: string) => void
}

function buildRequestText(selection: ApiSelection, pageTitle: string | null): string {
  const lines = [`请修改以下设计：`, `页面：${pageTitle ?? selection.pageId}（id=${selection.pageId}）`]
  if (selection.kind === 'element' && selection.element) {
    const el = selection.element
    lines.push(`元素：<${el.tagName}> xpath=${el.xpath}`)
    if (el.textContent) lines.push(`当前文本：${el.textContent}`)
    if (el.computedStyles) {
      const keys = ['color', 'background-color', 'font-size', 'font-weight', 'padding', 'border-radius']
      const picked = keys.filter((k) => el.computedStyles?.[k]).map((k) => `${k}: ${el.computedStyles?.[k]}`)
      if (picked.length) lines.push(`当前样式：${picked.join('；')}`)
    }
  } else {
    lines.push(`选中：整个页面节点`)
  }
  lines.push(``, `期望的修改：`)
  return lines.join('\n')
}

export function SelectionPanel({
  selection,
  pageTitle,
  comments,
  onAddComment,
  onToggleResolve,
  onRemoveComment,
}: SelectionPanelProps) {
  const [copied, setCopied] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [note, setNote] = useState('')

  useEffect(() => {
    setCopied(false)
    setCollapsed(false)
    setNote('')
  }, [selection])

  if (!selection) return null
  const el = selection.element
  const isElement = selection.kind === 'element' && !!el
  const list = comments ?? []
  const unresolved = list.filter((c) => !c.resolved).length

  if (collapsed) {
    return (
      <button
        type="button"
        className="selection-panel__tab"
        title="展开选中面板"
        onClick={() => setCollapsed(false)}
      >
        选中面板
      </button>
    )
  }

  async function copyRequest(): Promise<void> {
    const content = buildRequestText(selection!, pageTitle)
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* 剪贴板不可用 */
    }
  }

  return (
    <div className="selection-panel">
      <div className="selection-panel__head">
        <span className="selection-panel__title">{isElement ? '元素' : '页面'}</span>
        {list.length > 0 && (
          <span className="selection-panel__state">{unresolved > 0 ? `${unresolved} 条待处理` : '全部已解决'}</span>
        )}
        <div className="selection-panel__actions">
          <button
            type="button"
            className="selection-panel__collapse"
            title="收起面板"
            aria-label="收起面板"
            onClick={() => setCollapsed(true)}
          >
            ×
          </button>
        </div>
      </div>

      <div className="selection-panel__body">
        <div className="selection-panel__meta">
          <span>{pageTitle ? `${pageTitle} · ` : ''}{el ? `<${el.tagName}>` : selection.pageId}</span>
        </div>
        {el && (
          <div className="selection-panel__xpath" title={el.xpath}>
            {el.xpath}
          </div>
        )}

        <button type="button" className="btn btn--secondary selection-panel__copy" onClick={copyRequest}>
          <CopyIcon size={14} />
          {copied ? '已复制' : '复制修改请求'}
        </button>

        {!!list.length || !!el ? (
          <div className="selection-panel__comments">
            {el && onAddComment && (
              <div className="field field--note">
                <label>
                  <span>批注这个元素</span>
                  <textarea
                    className="selection-panel__note-input"
                    value={note}
                    rows={3}
                    placeholder="例如：这个按钮改成主色、字号加大"
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!note.trim()}
                  onClick={() => {
                    onAddComment({
                      pageId: selection.pageId,
                      xpath: el.xpath,
                      tagName: el.tagName,
                      textContent: el.textContent,
                      note: note.trim(),
                    })
                    setNote('')
                  }}
                >
                  添加批注
                </button>
              </div>
            )}

            {list.length > 0 && (
              <>
                <div className="selection-panel__comments-head">
                  <span>批注</span>
                  <span>{list.length}</span>
                </div>
                <ul className="comment-list">
                  {list.map((c, i) => (
                    <li key={c.id} className={`comment-item${c.resolved ? ' comment-item--resolved' : ''}`}>
                      <span className="comment-item__seq">{i + 1}</span>
                      <div className="comment-item__body">
                        <div className="comment-item__note">{c.note}</div>
                        <span className="comment-item__meta">{c.resolved ? '已解决' : '待处理'}</span>
                        <div className="comment-item__xpath" title={c.xpath}>
                          {c.xpath}
                        </div>
                      </div>
                      {onToggleResolve && (
                        <button
                          type="button"
                          className="comment-item__btn"
                          title={c.resolved ? '重新打开' : '标记已解决'}
                          aria-label={c.resolved ? '重新打开批注' : '标记已解决'}
                          onClick={() => onToggleResolve(c.id, !c.resolved)}
                        >
                          {c.resolved ? <RefreshIcon size={13} /> : <CheckIcon size={13} />}
                        </button>
                      )}
                      {onRemoveComment && (
                        <button
                          type="button"
                          className="comment-item__btn"
                          title="删除批注"
                          aria-label="删除批注"
                          onClick={() => onRemoveComment(c.id)}
                        >
                          <TrashIcon size={13} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : null}
      </div>

      <div className="selection-panel__foot">
        <span>{list.length > 0 ? `共 ${list.length} 条批注` : '选中页面内元素后可批注'}</span>
        {list.length > 0 && <span>{unresolved} 条待处理</span>}
      </div>
    </div>
  )
}
