import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Images, Search, Trash2, X } from 'lucide-react'
import { type Account, type Ctx, type Pic, accountLibrary, matchesPic } from './lib'
import { Choice, Modal, ModalTitle, Upload } from './ui'
import './references.css'

const uses = ['排版', '构图', '人物', '配色', '光影']
const categories = {
  all: '全部素材',
  upload: '我的上传',
  reference: '对标参考',
  generated: 'AI 生图',
  archive: '历史图文',
  favorite: '我的收藏',
}

export type Reference = { id: string; roles: string[]; note: string }

function Gallery({
  ctx,
  account,
  chosen,
  limit,
  add,
  close,
}: {
  ctx: Ctx
  account: Account
  chosen: Reference[]
  limit: number
  add: (pics: Pic[]) => void
  close: () => void
}) {
  const [query, search] = useState('')
  const [filter, select] = useState('all')
  const [count, more] = useState(36)
  const [selected, set] = useState<Pic[]>([])
  const grid = useRef<HTMLDivElement>(null)
  const total = chosen.length + selected.length
  const scope = accountLibrary(ctx.db, account)
  const options = Array.from(ctx.gallery.values()).filter(
    (p) =>
      scope.includes(p) &&
      p.kind !== 'logo' &&
      (filter === 'all' ||
        (filter === 'favorite'
          ? ctx.db.favorites.includes(p.id)
          : filter === (p.kind || 'archive'))) &&
      (!query.trim() || matchesPic(p, query.trim())),
  )
  useEffect(() => {
    more(36)
    grid.current?.scrollTo(0, 0)
  }, [query, filter])
  return (
    <Modal cls="ref-gallery" close={close}>
      <ModalTitle title="从素材库选图" close={close} />
      <div className="row gallery-filter">
        <label className="row search">
          <Search size={16} />
          <input
            aria-label="搜索参考图"
            placeholder="搜索图片、场景或账号"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button aria-label="清空搜索" onClick={() => search('')}>
              <X size={16} />
            </button>
          )}
        </label>
        <Choice label="参考图来源" values={categories} value={filter} onChange={select} />
      </div>
      <div ref={grid} className="gallery-scroll">
        <div className="gallery-pics">
          {options.slice(0, count).map((pic) => {
            const prior = chosen.findIndex((r) => r.id === pic.id)
            const at = selected.findIndex((r) => r.id === pic.id)
            const number = prior >= 0 ? prior + 1 : at >= 0 ? chosen.length + at + 1 : 0
            return (
              <button
                key={pic.id}
                className="gallery-pick"
                title={pic.name}
                aria-label={pic.name}
                aria-pressed={!!number}
                disabled={prior >= 0 || (!number && total >= limit)}
                onClick={() =>
                  set(at < 0 ? [...selected, pic] : selected.filter((p) => p.id !== pic.id))
                }
              >
                <img alt="" loading="lazy" src={pic.thumb} />
                {number > 0 && <b>{number}</b>}
              </button>
            )
          })}
        </div>
        {!options.length && <p className="gallery-none">没有符合条件的图片</p>}
        {count < options.length && (
          <button className="btn show-more" onClick={() => more(count + 36)}>
            加载更多
          </button>
        )}
      </div>
      <div className="row between gallery-end">
        <span>{total === limit ? '已选满 ' + limit + ' 张' : '已选 ' + total + ' / ' + limit + ' 张'}</span>
        <button
          className="btn primary"
          disabled={!selected.length}
          onClick={() => {
            add(selected)
            close()
          }}
        >
          添加 {selected.length} 张
        </button>
      </div>
    </Modal>
  )
}

export function References({
  ctx,
  account,
  current,
  items,
  limit,
  change,
  busy,
  uploading,
  wait,
  fail,
  prompt,
}: {
  ctx: Ctx
  account: Account
  current?: Pic
  items: Reference[]
  limit: number
  change: (items: Reference[]) => void
  busy: boolean
  uploading: boolean
  wait: (value: string) => void
  fail: (message: string) => void
  prompt: string
}) {
  const [gallery, browse] = useState(false)
  const [selected, choose] = useState(0)
  const [dragging, drag] = useState(false)
  const [renumbered, warn] = useState(false)
  const strip = useRef<HTMLDivElement>(null)
  const at = Math.min(selected, items.length - 1)
  const item = items[at]
  const pic = item && ctx.pics.get(item.id)
  const left = Math.max(0, limit - items.length)
  const limitHint = '参考图最多 ' + limit + ' 张，还能添加 ' + left + ' 张。'
  const included = items.some((r) => r.id === current?.id)
  useEffect(() => {
    const bar = strip.current
    const el = bar?.children[at] as HTMLElement | undefined
    if (!bar || !el) return
    if (el.offsetLeft < bar.scrollLeft) bar.scrollLeft = el.offsetLeft
    else if (el.offsetLeft + el.offsetWidth > bar.scrollLeft + bar.clientWidth)
      bar.scrollLeft = el.offsetLeft + el.offsetWidth - bar.clientWidth
  }, [at, items.length])
  function add(pics: Pic[]) {
    if (!pics.length) return
    if (pics.length > left) return fail(limitHint)
    const next = items.slice()
    for (const p of pics) {
      if (!next.some((r) => r.id === p.id)) next.push({ id: p.id, roles: [], note: '' })
    }
    fail('')
    change(next)
    choose(items.length)
  }
  async function upload(files: File[]) {
    if (busy || !files.length) return
    if (files.length > left) return fail(limitHint)
    if (files.some((f) => f.size > 20 * 1024 * 1024)) return fail('单张图片不能超过 20 MB。')
    if (
      files.some(
        (f) => !f.size || (f.type && !['image/jpeg', 'image/png', 'image/webp'].includes(f.type)),
      )
    ) {
      return fail('请选择 JPG、PNG 或 WebP 图片。')
    }
    wait('references')
    fail('')
    const added: Pic[] = []
    try {
      // Keep large batches in selection order without buffering all nine originals together.
      const batches: File[][] = []
      let size = 0
      for (const f of files) {
        if (!batches.length || size + f.size > 55 * 1024 * 1024) {
          batches.push([])
          size = 0
        }
        batches[batches.length - 1].push(f)
        size += f.size
      }
      for (const batch of batches) {
        const pics = await ctx.upload(batch, 'upload', '', account)
        if (!pics.length) break
        added.push(...pics)
      }
      add(added)
      if (added.length !== files.length)
        fail(
          (added.length ? '已添加 ' + added.length + ' 张，其余图片' : '图片') +
            '上传失败，请检查网络和图片格式。',
        )
    } finally {
      wait('')
    }
  }
  const edit = (diff: Partial<Reference>) => {
    change(items.map((r, i) => (i === at ? { ...r, ...diff } : r)))
    fail('')
  }
  const reorder = (to: number) => {
    const next = items.slice()
    next.splice(at, 1)
    if (to >= 0) next.splice(to, 0, item)
    choose(to < 0 ? Math.min(at, next.length - 1) : to)
    change(next)
    fail('')
    if (to >= 0 || at < next.length) warn(true)
  }
  return (
    <section
      className={'ai-refs' + (dragging ? ' drag-over' : '')}
      aria-label="参考图"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          drag(true)
        }
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
          drag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        void upload(Array.from(e.dataTransfer.files))
      }}
    >
      <div className="row between refs-top">
        <div className="row">
          <h3>参考图</h3>
          <span className="ref-count">{items.length} / {limit}</span>
          {!!items.length && (
            <button
              className="ref-clear"
              disabled={busy}
              onClick={() => {
                change([])
                choose(0)
                fail('')
                warn(false)
              }}
            >
              清空
            </button>
          )}
        </div>
        <div className="row ref-actions">
          {current && (
            <button
              className="btn"
              disabled={busy || !left || included}
              onClick={() => add([current])}
              aria-label="当前底图"
              title={included ? '已添加当前底图' : '添加当前底图'}
            >
              <img alt="" src={current.thumb} />
              当前底图
            </button>
          )}
          <button className="btn" disabled={busy || !left} onClick={() => browse(true)}>
            <Images size={16} />
            素材库选图
          </button>
          <Upload
            label={uploading ? '上传中…' : '上传图片'}
            multi={limit > 1}
            disabled={busy || !left}
            onPick={upload}
          />
        </div>
      </div>
      {gallery && <Gallery ctx={ctx} account={account} chosen={items} limit={limit} close={() => browse(false)} add={add} />}
      {!item && (
        <p className="ref-empty">
          {limit === 1
            ? '可上传或拖入一张图片，指定要参考的构图、配色或光影。'
            : '可上传或拖入图片。比如图 1 参考排版，图 2 参考构图，图 3 参考人物和配色。'}
        </p>
      )}
      {item && pic && (
        <>
          <div className="ref-strip" ref={strip}>
            {items.map((r, i) => {
              const p = ctx.pics.get(r.id)!
              const label = r.roles.join('、') || r.note.trim()
              return (
                <button
                  key={r.id}
                  className="ref-thumb"
                  aria-label={'图 ' + (i + 1) + ' ' + (label || p.name)}
                  aria-pressed={i === at}
                  title={label || p.name}
                  onClick={() => choose(i)}
                >
                  <span>
                    <img src={p.thumb} alt={p.name} />
                    <b>{i + 1}</b>
                  </span>
                  <small>{label || '图 ' + (i + 1)}</small>
                </button>
              )
            })}
          </div>
          <div className="ref-details">
            <img className="ref-preview" src={pic.thumb} alt={pic.name} />
            <div className="ref-controls">
              <div className="row between ref-control-title">
                <b>图 {at + 1} 参考什么？</b>
                <div className="row ref-sort">
                  <button
                    disabled={busy || at === 0}
                    onClick={() => reorder(at - 1)}
                    aria-label="前移"
                    title="前移"
                  >
                    <ArrowLeft size={16} />
                  </button>
                  <button
                    disabled={busy || at === items.length - 1}
                    onClick={() => reorder(at + 1)}
                    aria-label="后移"
                    title="后移"
                  >
                    <ArrowRight size={16} />
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => reorder(-1)}
                    aria-label="移除"
                    title="移除"
                  >
                    <Trash2 size={15} />
                    移除
                  </button>
                </div>
              </div>
              <div className="ref-uses" role="group" aria-label="参考用途">
                {uses.map((role) => {
                  const checked = item.roles.includes(role)
                  return (
                    <button
                      key={role}
                      disabled={busy}
                      aria-pressed={checked}
                      onClick={() =>
                        edit({
                          roles: checked
                            ? item.roles.filter((r) => r !== role)
                            : [...item.roles, role],
                        })
                      }
                    >
                      {checked && <Check size={13} />}
                      {role}
                    </button>
                  )
                })}
              </div>
              <textarea
                rows={2}
                maxLength={180}
                disabled={busy}
                aria-label="参考要求"
                value={item.note}
                onChange={(e) => edit({ note: e.target.value })}
                placeholder="可补充细节，例如保留主体构图，背景换成浅色"
              />
            </div>
          </div>
          {renumbered &&
            /图\s*[1-9一二三四五六七八九]|第\s*[1-9一二三四五六七八九]\s*张/.test(prompt) && (
              <p className="ref-notice">图号已更新，请核对创作提示词中的编号。</p>
            )}
        </>
      )}
    </section>
  )
}
