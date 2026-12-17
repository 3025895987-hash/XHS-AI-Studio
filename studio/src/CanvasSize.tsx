import { useState } from 'react'
import { ArrowLeftRight, LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import { aspectRatio, maxEdge, minEdge, presetSize, validEdge } from '../shared/canvas.mjs'
import { type Ctx, type Slide, ratios } from './lib'
import { Artwork } from './ui'

type Size = NonNullable<Slide['size']>
const pixels = (value: string) => /^\d{1,4}$/.test(value) ? Number(value) : NaN
type Props = {
  slide: Slide
  ctx: Ctx
  apply: (canvas: Pick<Slide, 'ratio' | 'size'>) => void
  close: () => void
}

export function CanvasSize({ slide, ctx, apply, close }: Props) {
  const current = slide.size ?? presetSize(slide.ratio)
  const [draft, setDraft] = useState({ width: String(current.width), height: String(current.height) })
  const [lock, setLock] = useState<Size | null>(null)
  const width = pixels(draft.width)
  const height = pixels(draft.height)
  const valid = validEdge(width) && validEdge(height)
  const ratio = valid ? aspectRatio(width, height) : slide.ratio
  const lockLabel = lock ? '解锁宽高比' : '锁定宽高比'

  function input(key: keyof Size, label: string) {
    const other = key === 'width' ? 'height' : 'width'
    return (
      <label>
        {label}
        <span>
          <input
            inputMode="numeric"
            aria-label={label}
            aria-invalid={!validEdge(pixels(draft[key]))}
            aria-describedby="canvas-range"
            value={draft[key]}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              const value = e.target.value.trim()
              const next = { ...draft, [key]: value }
              if (lock && Number.isFinite(pixels(value))) {
                next[other] = String(Math.round(pixels(value) * lock[other] / lock[key]))
              }
              setDraft(next)
            }}
          />
          px
        </span>
      </label>
    )
  }

  return (
    <form
      className="canvas-resize"
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid) return
        if (width !== current.width || height !== current.height) {
          const preset = ratios.includes(ratio) && width === presetSize(ratio).width
          apply({ ratio, size: preset ? undefined : { width, height } })
        }
        close()
      }}
    >
      <div className="size-preview" aria-hidden="true">
        <Artwork slide={{ ...slide, ratio }} ctx={ctx} preview />
      </div>
      <div className="size-fields">
        {input('width', '宽度')}
        <button
          className="icon"
          type="button"
          title={lockLabel}
          aria-label={lockLabel}
          aria-pressed={!!lock}
          disabled={!lock && !valid}
          onClick={() => setLock(lock ? null : { width, height })}
        >
          {lock ? <LockKeyhole /> : <LockKeyholeOpen />}
        </button>
        {input('height', '高度')}
      </div>
      <div id="canvas-range" className="hint" role={valid ? undefined : 'alert'}>
        {valid ? `宽高范围 ${minEdge}–${maxEdge} px` : `宽高请输入 ${minEdge} 到 ${maxEdge} 之间的整数`}
      </div>
      <div className="size-actions row">
        <button
          className="row link"
          type="button"
          disabled={!valid}
          onClick={() => {
            setDraft({ width: draft.height, height: draft.width })
            if (lock) setLock({ width: lock.height, height: lock.width })
          }}
        >
          <ArrowLeftRight size={15} /> 交换宽高
        </button>
        <button className="btn" type="button" onClick={close}>取消</button>
        <button className="btn primary" disabled={!valid}>应用</button>
      </div>
    </form>
  )
}
