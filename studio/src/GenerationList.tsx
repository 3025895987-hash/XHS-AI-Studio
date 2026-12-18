import { Clock3 } from 'lucide-react'
import type { Account, Ctx, GeneratedDraft, Generation, Pic, Slide } from './lib'
import { Artwork } from './ui'
import { imageSource, versionName } from './generation'

export type Shelf = 'assets' | 'page' | 'all'
export type Preview = { pic: Pic; draft?: GeneratedDraft }

export function GenerationList({
  ctx, account, page, shelf, pageRecords, selected, setShelf, viewRecord,
}: {
  ctx: Ctx
  account: Account
  page: Slide
  shelf: Shelf
  pageRecords: Generation[]
  selected?: string
  setShelf: (s: Shelf) => void
  viewRecord: (id: string) => void
}) {
  const records = shelf === 'page' ? pageRecords : ctx.db.generations.filter(r => r.account === account)
  return (
    <>
      <div className="row record-filter">
        <button aria-pressed={shelf === 'page'} onClick={() => setShelf('page')}>本页版本</button>
        <button aria-pressed={shelf === 'all'} onClick={() => setShelf('all')}>本账号全部</button>
      </div>
      <div className="source-results record-list" key={shelf + account + page.pageKey}>
        {!records.length && <div className="hint no-source">
          <Clock3 size={24} />
          <p>{shelf === 'page' ? '本页还没有生成记录' : '这个账号还没有生成记录'}</p>
        </div>}
        {records.map(r => (
          <button key={r.id} className="record-item" aria-pressed={r.id === selected}
            onClick={() => viewRecord(r.id)}>
            <div className="record-thumb"><Artwork ctx={ctx} slide={r.slide} preview /></div>
            <div className="record-info">
              <b>{versionName(r)}{r.id === page.imageId && <span>使用中</span>}</b>
              <p>{r.title}</p>
              <small>{imageSource(ctx.pics.get(r.id))}</small>
              {r.createdAt && <time>{new Date(r.createdAt).toLocaleString('zh-CN', {
                month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
              })}</time>}
            </div>
          </button>
        ))}
      </div>
    </>
  )
}
