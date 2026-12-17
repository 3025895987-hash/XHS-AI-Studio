import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Download,
  Layers,
  ArrowUpRight,
  Plus,
  X,
  ImagePlus,
  Check,
} from 'lucide-react'
import {
  type Account,
  type Post,
  type Pic,
  type Ctx,
  type Slide,
  type TextStyle,
  kinds,
  names,
} from './lib'
import { layoutSize } from '../shared/canvas.mjs'
export function Modal({
  close,
  children,
  cls = '',
}: {
  close: () => void
  children: ReactNode
  cls?: string
}) {
  const el = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = el.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={el}
      className={cls}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
      onClick={(e) => {
        if (e.target === el.current) close()
      }}
    >
      <div className="dialog-inside">{children}</div>
    </dialog>
  )
}
export function ModalTitle({
  title,
  close,
  disabled,
}: {
  title: string
  close: () => void
  disabled?: boolean
}) {
  return (
    <div className="row between">
      <h2>{title}</h2>
      <button className="icon" aria-label="关闭" onClick={close} disabled={disabled}>
        <X />
      </button>
    </div>
  )
}
export function Badge({ account }: { account: Account }) {
  const initial = Array.from(names[account] || account)[0]?.toUpperCase()
  return <i className={account === 'hub' ? 'badge hub' : 'badge'}>{initial}</i>
}
export function AccountSelect({ account, pick }: { account: Account; pick: (a: Account) => void }) {
  return (
    <label className="account-select row">
      <Badge account={account} />
      <span title={names[account]}>{names[account]}</span>
      <ChevronDown size={14} />
      <select
        aria-label="创作账号"
        value={account}
        onChange={(e) => pick(e.target.value as Account)}
      >
        {Object.entries(names).map(([k, n]) => (
          <option key={k} value={k}>
            {n}
          </option>
        ))}
      </select>
    </label>
  )
}
export function Choice({
  value,
  values,
  onChange,
  label,
  icon,
}: {
  value: string
  values: Record<string, string>
  onChange: (s: string) => void
  label: string
  icon?: ReactNode
}) {
  return (
    <label className="choice row">
      {icon}
      <span>{values[value]}</span>
      <ChevronDown size={14} />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(values).map(([v, n]) => (
          <option key={v} value={v}>
            {n}
          </option>
        ))}
      </select>
    </label>
  )
}
export function Star({ ctx, id, always = false }: { ctx: Ctx; id: string; always?: boolean }) {
  const active = ctx.db.favorites.includes(id)
  return (
    <button
      className={'icon star ' + (active ? 'saved ' : '') + (always ? 'always' : '')}
      aria-label={active ? '取消收藏' : '收藏图片'}
      title={active ? '取消收藏' : '收藏图片'}
      aria-pressed={active}
      onClick={() => ctx.star(id)}
    >
      <Bookmark fill={active ? 'currentColor' : 'none'} size={18} />
    </button>
  )
}
export function Card({ ctx, post, open }: { ctx: Ctx; post: Post; open: () => void }) {
  const p = post.images[0]
  return (
    <article className="card">
      <div className="cover">
        <button className="hit" aria-label={'查看 ' + post.title} onClick={open}>
          <img src={p.thumb} loading="lazy" alt={post.title} />
        </button>
        {post.images.length > 1 && (
          <span className="total">
            <Layers size={13} />
            {post.images.length}
          </span>
        )}
        <Star id={p.id} ctx={ctx} />
      </div>
      <button className="card-title" onClick={open} title={post.title}>
        {post.title}
      </button>
      <div className="byline">
        <Badge account={post.account} />
        <span>{names[post.account]}</span>
        {post.date && <time dateTime={post.date}>{post.date.replaceAll('-', '.')}</time>}
      </div>
    </article>
  )
}
export function Upload({
  onPick,
  label = '上传图片',
  multi = true,
  cls = 'btn',
  disabled = false,
}: {
  onPick: (f: File[]) => void
  label?: string
  multi?: boolean
  cls?: string
  disabled?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        title={label}
        aria-label={label}
        className={cls}
        disabled={disabled}
        onClick={() => ref.current?.click()}
      >
        <ImagePlus size={18} />
        {!cls.includes('icon') && label}
      </button>
      <input
        className="file"
        multiple={multi}
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const fs = Array.from(e.target.files || [])
          if (fs.length) onPick(fs)
          e.target.value = ''
        }}
      />
    </>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  )
}
export function Grid({ list, children }: { list: unknown[]; children: ReactNode[] }) {
  const [count, more] = useState(24)
  const sent = useRef<HTMLDivElement>(null)
  useEffect(() => {
    more(24)
  }, [list.length])
  useEffect(() => {
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) more((n) => n + 24)
      },
      { rootMargin: '400px' },
    )
    if (sent.current) io.observe(sent.current)
    return () => io.disconnect()
  }, [count, list.length])
  return (
    <>
      <div className="grid">{children.slice(0, count)}</div>
      {count < list.length && (
        <div className="more" ref={sent}>
          <button className="btn" onClick={() => more((n) => n + 24)}>
            加载更多
          </button>
        </div>
      )}
    </>
  )
}
export function Viewer({
  post,
  ctx,
  close,
  start,
  at = 0,
}: {
  post: Post
  ctx: Ctx
  close: () => void
  start: (p: Pic[], asReference?: boolean) => void
  at?: number
}) {
  const [index, choose] = useState(at)
  const pic = post.images[index]
  const [chosen, select] = useState<Pic[]>([])
  const forBrand = ctx.db.brands.some(b => b.account === ctx.account && b.imported)
  const selected = chosen.length ? chosen : [pic]
  const toggle = (p: Pic) =>
    select((arr) => (arr.includes(p) ? arr.filter((v) => v !== p) : [...arr, p]))
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'ArrowRight') choose((i) => Math.min(post.images.length - 1, i + 1))
      if (e.key === 'ArrowLeft') choose((i) => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [post])
  return (
    <Modal cls="viewer" close={close}>
      <div className="stage">
        <img alt={post.title} src={pic.url} />
        {index > 0 && (
          <button className="icon prev" aria-label="上一张" onClick={() => choose(index - 1)}>
            <ChevronLeft />
          </button>
        )}
        {index < post.images.length - 1 && (
          <button className="icon next" aria-label="下一张" onClick={() => choose(index + 1)}>
            <ChevronRight />
          </button>
        )}
        <span className="counter">
          {index + 1} / {post.images.length}
        </span>
      </div>
      <div className="info">
        <div className="row between">
          {pic.xhs ? (
            <div className="note-author">{pic.xhs.author}</div>
          ) : (
            <div className="row">
              <Badge account={post.account} />
              {names[post.account]}
            </div>
          )}
          <button className="icon" onClick={close} aria-label="关闭">
            <X />
          </button>
        </div>
        <h2>{post.title}</h2>
        <p className="hint">
          {[
            post.date,
            pic.look?.layout || (post.id && !ctx.db.brands.some(b => b.account === post.account && b.imported) && kinds[post.type]),
            pic.width + ' × ' + pic.height,
          ]
            .filter(Boolean)
            .join('　')}
        </p>
        {(post.caption || pic.xhs?.caption) && (
          <p className="note-caption" tabIndex={0} aria-label="笔记正文">{post.caption || pic.xhs?.caption}</p>
        )}
        {pic.look && (
          <div className="image-notes">
            <b>
              {pic.look.series} · {pic.look.role}
            </b>
            <p>{pic.look.note}</p>
          </div>
        )}
        <div className="minis">
          {post.images.map((img, i) => (
            <div key={img.id}>
              <button
                onClick={() => choose(i)}
                aria-label={'第 ' + (i + 1) + ' 张'}
                className={index === i ? 'selected' : ''}
              >
                <img src={img.thumb} />
              </button>
              {post.images.length > 1 && (
                <button
                  className={'select-mini ' + (chosen.includes(img) ? 'on' : '')}
                  title="选入创作"
                  aria-label={'选入第 ' + (i + 1) + ' 张'}
                  onClick={() => toggle(img)}
                >
                  {chosen.includes(img) && chosen.indexOf(img) + 1}
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="row selection">
          {post.images.length > 1 && (
            <button className="link" onClick={() => select(chosen.length ? [] : post.images)}>
              {chosen.length ? '清空选择' : '全选本篇'}
            </button>
          )}{' '}
          {chosen.length > 0 && <span>已选 {chosen.length} 张</span>}
        </div>
        {forBrand && (
          <div className="reference-action">
            <span>{selected.length > 9 ? '参考图最多选 9 张' : '创作账号 · ' + names[ctx.account]}</span>
            <button className="btn primary" disabled={selected.length > 9} onClick={() => start(selected, true)}>
              作为参考图创作 <ArrowUpRight size={17} />
            </button>
          </div>
        )}
        <div className={'view-actions row' + (forBrand ? ' brand-originals' : '')}>
          <Star ctx={ctx} id={pic.id} always />
          <a
            download={pic.name || pic.id + '.webp'}
            className="icon"
            title="下载图片"
            href={pic.url}
          >
            <Download />
          </a>
          <button className={forBrand ? 'btn' : 'btn primary'} onClick={() => start(selected)}>
            {forBrand ? '用原图编辑' : chosen.length ? '用选中的 ' + chosen.length + ' 张创作' : '用这张图创作'}
            <ArrowUpRight size={18} />
          </button>
        </div>
      </div>
    </Modal>
  )
}
export function Artwork({
  slide: s,
  ctx,
  preview = false,
  drag,
}: {
  slide: Slide
  ctx: Ctx
  preview?: boolean
  drag?: (x: number, y: number, done: boolean, index: number) => void
}) {
  const [width, setWidth] = useState(0),
    box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const ob = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ob.observe(box.current!)
    return () => ob.disconnect()
  }, [])
  const { width: w, height: h } = layoutSize(s.ratio)
  const img = ctx.pics.get(s.imageId),
    logo = ctx.pics.get(s.logoId)
  const pos = s.offsetX + '% ' + s.offsetY + '%'
  const point = useRef<{ x: number; y: number; l: number; t: number } | null>(null)
  function textLayer(style: TextStyle, index: number, content: ReactNode) {
    return (
      <div
        key={index}
        className={drag ? 'movable' : ''}
        style={{
          color: style.color,
          position: 'absolute',
          top: style.y + '%',
          left: style.x + '%',
          transform: 'translateX(' + { left: '0%', center: '-50%', right: '-100%' }[style.align] + ')',
          textAlign: style.align,
          whiteSpace: 'pre',
          cursor: drag ? 'move' : undefined,
          touchAction: drag ? 'none' : undefined,
          userSelect: 'none',
        }}
        onPointerDown={(e) => {
          if (!drag) return
          e.currentTarget.setPointerCapture(e.pointerId)
          point.current = { x: e.clientX, y: e.clientY, l: style.x, t: style.y }
        }}
        onPointerMove={(e) => {
          const p = point.current
          if (drag && p)
            drag(
              Math.max(0, Math.min(100, p.l + ((e.clientX - p.x) / width) * 100)),
              Math.max(0, Math.min(100, p.t + (((e.clientY - p.y) / width) * w / h) * 100)),
              false,
              index,
            )
        }}
        onLostPointerCapture={() => {
          if (point.current && drag) drag(style.x, style.y, true, index)
          point.current = null
        }}
      >
        {content}
      </div>
    )
  }
  return (
    <div
      ref={box}
      className="art"
      style={{ aspectRatio: w + '/' + h, '--art-ratio': w / h } as CSSProperties}
    >
      <div
        style={{
          width: w,
          height: h,
          position: 'absolute',
          transformOrigin: 'top left',
          transform: 'scale(' + width / w + ')',
        }}
      >
        {img && (
          <img
            draggable={false}
            src={preview ? img.thumb : img.url}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              objectPosition: pos,
              transformOrigin: pos,
              transform: 'scale(' + s.zoom + ')',
            }}
          />
        )}
        {img && s.shade > 0 && (
          <div
            style={{ position: 'absolute', inset: 0, background: 'black', opacity: s.shade / 100 }}
          />
        )}
        {logo ? (
          <img
            style={{
              position: 'absolute',
              top: 60,
              left: 64,
              width: 176,
              height: 80,
              objectFit: 'contain',
              objectPosition: 'top left',
            }}
            src={logo.url}
          />
        ) : (
          <b
            style={{
              position: 'absolute',
              top: 60,
              left: 64,
              font: 'bold 40px/1.2 Arial,"Microsoft YaHei",sans-serif',
              whiteSpace: 'pre',
              color: s.color,
            }}
          >
            {s.brand}
          </b>
        )}
        {textLayer(s, -1, <>
          {s.title && (
            <div style={{ font: 'bold ' + s.fontSize + 'px/1.22 "Microsoft YaHei",sans-serif' }}>
              {s.title}
            </div>
          )}
          {s.subtitle && (
            <div
              style={{
                marginTop: s.title ? 24 : 0,
                font: '36px/1.45 "Microsoft YaHei",sans-serif',
              }}
            >
              {s.subtitle}
            </div>
          )}
        </>)}
        {s.blocks?.map((block, i) => {
          const latin = /^[\x20-\x7e\n]+$/.test(block.text)
          const family = latin ? '"Arial Black",Arial,sans-serif' : '"Microsoft YaHei",sans-serif'
          return textLayer(block, i,
            <div style={{ font: (latin ? '900 ' : '700 ') + block.fontSize + 'px/1.22 ' + family }}>
              {block.text}
            </div>,
          )
        })}
      </div>
    </div>
  )
}
