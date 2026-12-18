import { useEffect, useLayoutEffect, useRef } from 'react'
import { ChevronRight, PencilLine, Sparkles, Undo2 } from 'lucide-react'

export type PromptProps = {
  text: string
  original?: string
  disabled: boolean
  onChange: (text: string, group?: string) => void
}

export function PromptField({
  value: { text, original, disabled, onChange },
  place,
  placeholder = '写下主题、画面和配文要求…',
}: {
  value: PromptProps
  place: 'top' | 'bottom' | 'dialog'
  placeholder?: string
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const restoring = useRef(false)
  const id = 'prompt-' + place
  const inDialog = place === 'dialog'

  function focusEnd() {
    const el = field.current
    if (!el || el.disabled || !el.clientWidth) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
    el.scrollTop = el.scrollHeight
  }

  useLayoutEffect(() => {
    if (!restoring.current) return
    restoring.current = false
    focusEnd()
  }, [text])

  useEffect(() => {
    // Wait for the native dialog to open. Never summon a touch keyboard on entry.
    if (!matchMedia('(min-width: 851px) and (pointer: fine)').matches) return
    if (!inDialog && !text) return
    const frame = requestAnimationFrame(() => {
      const el = field.current
      if (el && document.activeElement === el && el.selectionStart !== el.selectionEnd) return
      focusEnd()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div className={'brief-field brief-' + place}>
      <div className="row between brief-heading">
        <label className="row" htmlFor={id}>
          <PencilLine size={16} />
          创作提示词
        </label>
        {original?.trim() && text !== original && (
          <button
            className="link row"
            disabled={disabled}
            onClick={() => {
              restoring.current = true
              onChange(original)
            }}
          >
            <Undo2 size={14} />
            恢复原文
          </button>
        )}
      </div>
      <textarea
        ref={field}
        id={id}
        className={inDialog ? 'ai-prompt' : undefined}
        aria-label={inDialog ? '画面描述' : undefined}
        rows={place === 'bottom' ? 2 : 4}
        maxLength={2000}
        disabled={disabled}
        value={text}
        onChange={(e) => onChange(e.target.value, 'prompt')}
        placeholder={placeholder}
      />
      {(inDialog || text.length > 1800) && (
        <span className="brief-count">{text.length} / 2000</span>
      )}
    </div>
  )
}

export function PromptPanel({
  value,
  startAI,
  mobile = false,
  busy,
}: {
  value: PromptProps
  startAI: () => void
  mobile?: boolean
  busy: boolean
}) {
  return (
    <div className={mobile ? 'brief-mobile' : 'brief-desktop'}>
      <PromptField value={value} place={mobile ? 'bottom' : 'top'} />
      <button className="btn primary ai-open" onClick={startAI} disabled={busy} aria-haspopup="dialog">
        <Sparkles size={16} />
        AI 生成图文
        {!mobile && <ChevronRight size={16} />}
      </button>
    </div>
  )
}
