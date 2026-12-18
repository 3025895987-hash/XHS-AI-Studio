import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  CircleHelp,
  Compass,
  FileStack,
  FolderOpen,
  Images,
  KeyRound,
  Layers,
  LayoutGrid,
  Menu,
  Palette,
  PanelLeft,
  Plus,
  Proportions,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import {
  type Account,
  type ApiProvider,
  type Ctx,
  type Library,
  type Pic,
  type Post,
  type Project,
  accountLibrary,
  err,
  initialSlide,
  kinds,
  loadAccountNames,
  matchesPic,
  names,
  ratios,
  request,
} from './lib'
import {
  AccountSelect,
  Artwork,
  Badge,
  Card,
  Choice,
  Empty,
  Grid,
  Modal,
  ModalTitle,
  Star,
  Upload,
  Viewer,
} from './ui'
import { Benchmarks, Brands } from './Manage'
import { BrandImport } from './BrandImport'
import { ApiKeys } from './ApiKeys'
import { useBenchmarkSync } from './benchmarkSync'
import { Editor } from './Editor'
import { pendingJob, readGeneration, versionName, waitForImage, withLegacyGenerations } from './generation'
import './style.css'

const nav = [
  { label: '创作台', icon: LayoutGrid },
  { label: '我的作品', icon: FolderOpen },
  { label: '我的收藏', icon: Bookmark },
  { label: '素材库', icon: Images },
  { label: '对标灵感', icon: Compass },
  { label: '品牌设置', icon: Palette },
]
const filters = () => ({ all: '全部账号', ...names })
const defaultFilter = (ctx: Ctx) => ctx.db.brands.some(b => b.imported) ? ctx.account : 'all'
function galleryFilter(db: Library, account: Account) {
  const scope = accountLibrary(db, account)
  return (pic?: Pic) => pic && pic.kind !== 'logo' &&
    (account === 'all' || (pic.kind === 'reference' ? scope.includes(pic) : pic.account === account))
}
const contains = (s: string, q: string) => s.toLowerCase().includes(q.toLowerCase().trim())
const date = (s: string) =>
  new Date(s).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
function Logo() {
  return (
    <div className="wordmark">
      <svg viewBox="0 0 40 40" fill="currentColor" aria-hidden="true">
        <circle cx="20" cy="20" r="19" />
        <path
          d="M3 9c10 0 19-1 27-8M1 22C18 22 30 17 37 6M13 39c3-13 13-15 26-16"
          stroke="var(--nav)"
          strokeWidth="2.6"
          fill="none"
        />
      </svg>
      <b>图文工作台</b>
    </div>
  )
}

type ComposerState = { prompt: string; ratio: string; count: string; files: Pic[] }
const emptyComposer: ComposerState = { prompt: '', ratio: '3:4', count: '1', files: [] }

function Home({
  ctx,
  query,
  open,
  edit,
  onImport,
}: {
  ctx: Ctx
  query: string
  open: (p: Post, brief: ComposerState) => void
  edit: (p: Project, refs?: Pic[]) => void
  onImport: () => void
}) {
  const [kind, filter] = useState('all'),
    [account, show] = useState(() => defaultFilter(ctx)),
    [sort, order] = useState('default')
  const [busy, wait] = useState(false)
  const [inputs, change] = useState<Record<string, ComposerState>>({})
  const all = ctx.db.posts
  const imported = ctx.db.brands.find(b => b.account === ctx.account)?.imported
  const available = account === 'all' ? all : all.filter(p => p.account === account)
  const canSort = available.length > 1 && available.every(p => p.date)
  const canFilterKind = available.length > 0 && !ctx.db.brands.some(
    b => b.imported && (account === 'all' || b.account === account),
  )
  const defaultAccount = defaultFilter(ctx)
  useEffect(() => {
    show(defaultAccount)
    filter('all')
    order('default')
  }, [defaultAccount])
  // Switching brands should neither carry a previous prompt into a fresh brief nor lose it.
  const key = imported ? ctx.account : 'studio'
  const { prompt, ratio, count, files } = inputs[key] ?? emptyComposer
  const directAI = imported && !files.length
  const patch = (values: Partial<ComposerState>) => change(prev => ({
    ...prev, [key]: { ...(prev[key] ?? emptyComposer), ...values },
  }))
  // Prefer an inside page so the cover headline doesn't compete with the composer.
  const photos = all.find(p => p.account === ctx.account)?.images
  const scenery = photos?.[1] ?? photos?.[0]
  const list = available.filter(
    (p) =>
      (!canFilterKind || kind === 'all' || p.type === kind) &&
      (!query || contains(p.title, query) || contains(p.caption ?? '', query) ||
        p.images.some((pic) => matchesPic(pic, query))),
  )
  if (canSort && sort !== 'default')
    list.sort((a, b) => (sort === 'desc' ? 1 : -1) * b.date.localeCompare(a.date))
  const submit = () => {
    if (busy) return
    edit({
      title: '',
      prompt,
      originalPrompt: prompt,
      noteTitle: '',
      account: ctx.account,
      status: 'draft',
      caption: '',
      pages: Array.from({ length: Number(count) }, (_, i) => initialSlide(files[i], ratio)),
    }, directAI ? [] : undefined)
    patch({ files: [] })
  }
  return (
    <>
      {!query && (
        <section className={imported ? 'hero profile-hero' : 'hero'}>
          {scenery && <img className="scenery" src={scenery.url} alt="" />}
          <div className="hero-content">
            <h1>{imported && names[ctx.account].length <= 8
              ? '为「' + names[ctx.account] + '」创作图文'
              : '今天，想创作什么？'}</h1>
            <div className="composer">
              <div className="row input-row">
                {files.length > 0 && (
                  <button className="attachment" title="移除所选图片" onClick={() => patch({ files: [] })}>
                    <img src={files[0].thumb} alt="" />
                    <span>{files.length} 张 ×</span>
                  </button>
                )}
                <textarea
                  aria-label="图文主题"
                  maxLength={2000}
                  value={prompt}
                  onChange={(e) => patch({ prompt: e.target.value })}
                  placeholder={imported
                    ? '写下主题和要求，例如「为本周新品做一篇小红书图文」'
                    : '写下创作提示词，例如「做一张周末双打体验课招募海报」'}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      submit()
                    }
                  }}
                />
              </div>
              <div className="row controls">
                <Upload
                  cls="icon"
                  label="添加底图"
                  disabled={busy}
                  onPick={async (fs) => {
                    wait(true)
                    try {
                      const added = await ctx.upload(fs)
                      if (added.length) {
                        patch({ files: added, count: String(added.length) })
                      }
                    } finally {
                      wait(false)
                    }
                  }}
                />
                <span className="divider" />
                <AccountSelect account={ctx.account} pick={ctx.pick} />
                <button className="add-brand row" onClick={onImport} disabled={busy} aria-haspopup="dialog">
                  <Plus size={15} />新增品牌
                </button>
                <Choice
                  label="画幅"
                  value={ratio}
                  onChange={ratio => patch({ ratio })}
                  icon={<Proportions size={16} />}
                  values={Object.fromEntries(ratios.map((k) => [k, k]))}
                />
                <Choice
                  label={imported ? '画布页数' : '页数'}
                  value={count}
                  onChange={count => patch({ count })}
                  icon={<Layers size={15} />}
                  values={Object.fromEntries(
                    Array.from(
                      new Set([
                        ...[1, 3, 4, 6, 9, 12, Number(count)].filter((n) => n >= files.length),
                        files.length,
                      ]),
                    )
                      .filter(Boolean)
                      .sort((a, b) => a - b)
                      .map((n) => [n, n + ' 页']),
                  )}
                />
                <button className="btn primary create" disabled={busy} onClick={submit}>
                  {busy ? '准备中…' : directAI ? 'AI 创作' : '开始创作'}
                  <ArrowRight size={17} />
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
      <div className="gallery-bar row between">
        <div className="row section-heading">
          <h2>{query ? '搜索结果' : '品牌图文库'}</h2>
          <span className="count">{list.length} 篇</span>
        </div>
        <div className="row sort">
          <div className="row gallery-filter">
            {ctx.db.brands.some(b => b.imported) && <span>图库筛选</span>}
            <Choice value={account} values={filters()} label="筛选账号" onChange={show} />
          </div>
          {canSort && <Choice
            label="排序"
            onChange={order}
            value={sort}
            icon={<SlidersHorizontal size={15} />}
            values={{ default: '默认顺序', desc: '最新发布', asc: '最早发布' }}
          />}
        </div>
      </div>
      {canFilterKind && <div className="row tabs">
        {Object.entries({ all: '全部', ...kinds }).map(([k, v]) => (
          <button key={k} aria-pressed={kind === k} onClick={() => filter(k)}>
            {v}
          </button>
        ))}
      </div>}
      {list.length ? (
        <Grid list={list}>
          {list.map((p) => (
            <Card key={p.id} post={p} ctx={ctx} open={() => open(p, { prompt, ratio, count, files })} />
          ))}
        </Grid>
      ) : !query && !all.length ? (
        <Empty title="还没有品牌图文">
          <span>点「新增品牌」，用小红书主页链接导入图文。</span>
        </Empty>
      ) : (
        <Empty title="没有找到匹配的图文">
          <span>试试其他关键词或筛选条件</span>
        </Empty>
      )}
    </>
  )
}
function Works({
  ctx,
  query,
  edit,
  home,
}: {
  ctx: Ctx
  query: string
  edit: (p: Project, at?: number) => void
  home: () => void
}) {
  const [account, pick] = useState(() => defaultFilter(ctx)),
    [status, filter] = useState('all')
  const records = ctx.db.generations.filter(r =>
    (account === 'all' || account === r.account) &&
    contains([r.title, ctx.pics.get(r.id)?.generation?.prompt, r.slide.title].join(' '), query))
  async function openRecord(id: string) {
    try {
      const { project, record } = await readGeneration(ctx.db, id)
      edit(project, record.at)
    } catch (error) {
      ctx.notify(err(error))
    }
  }
  const list = ctx.db.projects.filter(
    (p) =>
      contains([p.title, p.prompt, p.noteTitle, p.caption].join(' '), query) &&
      (p.account === account || account === 'all') &&
      (status === 'all' || status === p.status),
  )
  return (
    <>
      <div className="row between page-heading">
        <h2>我的作品</h2>
        <button className="btn primary" onClick={home}>
          新建图文
          <ArrowUpRight size={17} />
        </button>
      </div>
      <div className="row between work-filter">
        <div className="tabs row">
          {Object.entries({ all: '全部', draft: '草稿', ready: '已定稿', generated: '生成记录' }).map(([k, v]) => (
            <button key={k} aria-pressed={k === status} onClick={() => filter(k)}>
              {v}
            </button>
          ))}
        </div>
        <Choice value={account} values={filters()} label="筛选账号" onChange={pick} />
      </div>
      {status === 'generated' ? (records.length ? (
        <Grid list={records}>
          {records.map(r => (
            <button className="project card generated-work" key={r.id} onClick={() => openRecord(r.id)}>
              <div className="cover">
                <Artwork slide={r.slide} ctx={ctx} preview />
                <span className="status">{versionName(r)}</span>
              </div>
              <div className="card-title">{r.title}</div>
              <div className="byline"><Badge account={r.account} />{r.createdAt && <time>{date(r.createdAt)}</time>}</div>
            </button>
          ))}
        </Grid>
      ) : <Empty title={query ? '没有匹配的生成记录' : '还没有生成记录'}>
        <button className="link" onClick={home}>去创作台 →</button>
      </Empty>) : list.length ? (
        <Grid list={list}>
          {list.map((p) => (
            <button className="project card" key={p.id} onClick={() => edit(p)}>
              <div className="cover">
                <Artwork slide={p.pages[0]} preview ctx={ctx} />
                <span className="total">
                  <FileStack size={13} />
                  {p.pages.length}
                </span>
                <span className="status">{p.status === 'draft' ? '草稿' : '已定稿'}</span>
              </div>
              <div className="card-title">{p.title || '未命名图文'}</div>
              <div className="byline">
                <Badge account={p.account} />
                版本 {p.revision}
                <time>{date(p.updatedAt!)}</time>
              </div>
            </button>
          ))}
        </Grid>
      ) : (
        <Empty title={ctx.db.projects.length ? '没有匹配的作品' : '还没有保存的作品'}>
          <button className="link" onClick={home}>
            去创作台 →
          </button>
        </Empty>
      )}
    </>
  )
}
function Resources({
  ctx,
  query,
  open,
  saved,
  home,
}: {
  ctx: Ctx
  query: string
  open: (p: Pic) => void
  saved: boolean
  home: () => void
}) {
  const [type, filter] = useState('all'),
    [account, pick] = useState(() => defaultFilter(ctx)),
    [uploading, wait] = useState(false),
    [layout, selectLayout] = useState('all')
  const inGallery = galleryFilter(ctx.db, account)
  const layouts = Array.from(
    new Set(
      ctx.db.posts
        .filter(p => account === 'all' || p.account === account)
        .flatMap((p) => p.images.map((pic) => pic.look?.layout))
        .filter((v): v is string => !!v),
    ),
  )
  const tags: Record<string, string> = {
    all: '全部',
    archive: '历史图文',
    upload: '上传图片',
    generated: 'AI 生图',
    reference: '对标参考',
  }
  const list = (
    saved
      ? ctx.db.favorites.flatMap(id => ctx.gallery.get(id) ?? [])
      : Array.from(ctx.gallery.values())
  ).filter(
    (p) =>
      inGallery(p) &&
      (!query || matchesPic(p, query)) &&
      (layout === 'all' || p.look?.layout === layout) &&
      (type === 'all' || (p.kind || 'archive') === type),
  )
  return (
    <>
      <div className="row between page-heading">
        <div className="row">
          <h2>{saved ? '我的收藏' : '素材库'}</h2>
          <span className="count">{list.length} 张</span>
        </div>
        {!saved && (
          <div className="row">
            <AccountSelect account={ctx.account} pick={ctx.pick} />
            <Upload
              cls="btn primary"
              disabled={uploading}
              label={uploading ? '上传中…' : '上传图片'}
              onPick={async (files) => {
                wait(true)
                try {
                  if ((await ctx.upload(files)).length) {
                    filter('upload')
                    selectLayout('all')
                    pick(defaultFilter(ctx))
                  }
                } finally {
                  wait(false)
                }
              }}
            />
          </div>
        )}
      </div>
      <div className="row between work-filter">
        <div className="tabs row">
          {Object.entries(tags).map(([k, v]) => (
            <button
              key={k}
              aria-pressed={type === k}
              onClick={() => {
                filter(k)
                selectLayout('all')
              }}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="row">
          {layouts.length > 0 && ['all', 'archive'].includes(type) && (
            <Choice
              label="筛选版式"
              values={{ all: '全部版式', ...Object.fromEntries(layouts.map((v) => [v, v])) }}
              value={layout}
              onChange={selectLayout}
            />
          )}
          <Choice value={account} values={filters()} label="筛选账号" onChange={(value) => {
            selectLayout('all')
            pick(value)
          }} />
        </div>
      </div>
      {list.length ? (
        <Grid list={list}>
          {list.map((p) => (
            <article key={p.id} className="card">
              <div className="cover">
                <button className="hit" onClick={() => open(p)}>
                  <img src={p.thumb} loading="lazy" alt={p.name} />
                </button>
                <Star ctx={ctx} id={p.id} />
              </div>
              <button className="card-title" onClick={() => open(p)}>
                {p.name}
              </button>
              <div className="byline">
                {p.look?.layout || tags[p.kind || 'archive']}
                <time>
                  {p.width} × {p.height}
                </time>
              </div>
            </article>
          ))}
        </Grid>
      ) : !saved && !query && type === 'all' && !ctx.db.posts.length && !ctx.db.assets.some(p => p.kind !== 'logo') ? (
        <Empty title="还没有素材">
          <span>上传自己的图片，或在创作台新增品牌。</span>
        </Empty>
      ) : (
        <Empty title={saved && !ctx.db.favorites.length ? '还没有收藏图片' : '没有找到匹配的图片'}>
          <button className="link" onClick={home}>
            {ctx.db.posts.length ? '浏览品牌图文 →' : '去创作台 →'}
          </button>
        </Empty>
      )}
    </>
  )
}

function App() {
  const [db, update] = useState<Library>(),
    [problem, fail] = useState(''),
    [msg, say] = useState('')
  const [page, navigate] = useState(0),
    [query, search] = useState(''),
    [collapsed, collapse] = useState(false),
    [mobile, menu] = useState(false)
  const [account, setAccount] = useState<Account>('')
  const [importing, setImporting] = useState(false)
  const [keyDialog, setKeyDialog] = useState<{ provider: ApiProvider; refresh?: () => void }>()
  const [help, tips] = useState(false),
    [view, open] = useState<{ post: Post; at?: number; brief?: ComposerState }>(),
    [project, edit] = useState<Project>()
  const [initialAI, setInitialAI] = useState<Pic[]>()
  const [initialAt, setInitialAt] = useState(0)
  const timer = useRef<number>(0),
    input = useRef<HTMLInputElement>(null),
    content = useRef<HTMLElement>(null)
  const scroll = useRef(0)
  const notify = useCallback((s: string) => {
    say(s)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => say(''), 3500)
  }, [])
  const load = () => {
    fail('')
    request<Library>('library')
      .then(withLegacyGenerations)
      .then(async (data) => {
        setAccount(loadAccountNames(data.brands, localStorage.getItem('union-account')))
        update(data)
        const params = new URLSearchParams(window.location.search)
        const id = params.get('project')
        const generationId = params.get('generation')
        if (generationId && !id) {
          try {
            const { project, record } = await readGeneration(data, generationId)
            if (!Object.hasOwn(names, project.account)) return notify('请先恢复这篇作品的账号配置')
            if (!window.history.state?.unionEditor) {
              window.history.replaceState(null, '', window.location.pathname)
              window.history.pushState({ unionEditor: true }, '', '?generation=' + encodeURIComponent(generationId))
            }
            setInitialAt(record.at)
            edit(project)
          } catch (error) { notify(err(error)) }
        }
        if (id) {
          const draft = data.projects.find(p => p.id === id)
          navigate(1)
          if (draft && Object.hasOwn(names, draft.account)) {
            if (!window.history.state?.unionEditor) {
              const url = new URL(window.location.href)
              url.searchParams.delete('project')
              window.history.replaceState(null, '', url)
              window.history.pushState({ unionEditor: true }, '', '?project=' + encodeURIComponent(id))
            }
            edit(draft)
          } else notify('找不到这份作品')
        }
      })
      .catch((e) => fail(err(e)))
  }
  useEffect(() => {
    load()
  }, [])
  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && input.current) {
        e.preventDefault()
        input.current.focus()
      }
    }
    document.addEventListener('keydown', focus)
    return () => document.removeEventListener('keydown', focus)
  }, [])
  // Recover a detached job as a new unsaved note. Never change an open
  // project or persist a version just because the tab reloaded.
  const [recovered, recover] = useState<{ project: Project; at: number; summary: string }>()
  const ready = !!db
  const mergeReferences = useCallback((assets: Pic[]) => {
    update((prev) => {
      if (!prev) return prev
      const incoming = new Map(assets.filter((p) => p.kind === 'reference').map((p) => [p.id, p]))
      let changed = false
      const current = prev.assets.map((pic) => {
        const next = incoming.get(pic.id)
        incoming.delete(pic.id)
        if (!next?.xhs || next.xhs.order === pic.xhs?.order) return pic
        changed = true
        return next
      })
      return incoming.size || changed ? { ...prev, assets: [...incoming.values(), ...current] } : prev
    })
  }, [])
  const sync = useBenchmarkSync(!!db?.benchmarks.length, mergeReferences)
  useEffect(() => {
    const id = pendingJob()
    if (!id || !ready) return
    notify('上次生成的底图完成后会加入素材库')
    waitForImage(id, () => {})
      .then(async ({ asset, copy, ratio, size, poster, record, warning }) => {
        update((prev) =>
          prev
            ? { ...prev, assets: [asset, ...prev.assets.filter(item => item.id !== asset.id)],
                generations: record ? [record, ...prev.generations.filter(r => r.id !== record.id)] : prev.generations }
            : prev,
        )
        const summary = ['底图', poster && '画面排版', copy && '笔记文案'].filter(Boolean).join('、')
        if (record) {
          const { project } = await readGeneration(db!, record.id)
          recover({ project, at: record.at, summary })
        } else if (asset.account) {
          recover({ at: 0, summary, project: {
            title: poster?.title.replace(/\n/g, '') || copy?.noteTitle || asset.name,
            prompt: asset.generation?.prompt ?? '',
            noteTitle: copy?.noteTitle ?? '',
            caption: copy?.caption ?? '',
            account: asset.account,
            status: 'draft',
            pages: [{ ...initialSlide(asset, ratio, size), ...poster }],
          } })
        }
        notify(warning ? '底图已保留。' + warning : '上次生成的底图已加入素材库')
      })
      .catch((error) => notify(err(error)))
  }, [ready, notify])
  const gallery = useMemo(
    () =>
      new Map<string, Pic>(
        [...(db?.assets ?? []), ...(db?.posts.flatMap(p => p.images) ?? [])].map(p => [p.id, p]),
      ),
    [db?.posts, db?.assets],
  )
  // Saved pages and reference selections can outlive the current profile's gallery.
  const pics = useMemo(() => {
    if (!db?.retiredImages?.length) return gallery
    const index = new Map(gallery)
    for (const pic of db.retiredImages) if (!index.has(pic.id)) index.set(pic.id, pic)
    return index
  }, [gallery, db?.retiredImages])
  if (!db)
    return (
      <div className="loading">
        <Logo />
        {problem ? (
          <>
            <p>{problem}</p>
            <button className="btn primary" onClick={load}>
              重新加载
            </button>
          </>
        ) : (
          <span>正在加载图文…</span>
        )}
      </div>
    )
  const set = (data: Partial<Library>) => update((prev) => ({ ...prev!, ...data }))
  const pick = (a: Account) => {
    setAccount(a)
    localStorage.setItem('union-account', a)
  }
  const refreshBrands = async (target: Account) => {
    const next = withLegacyGenerations(await request<Library>('library'))
    if (!next.brands.some(b => b.account === target)) throw Error('品牌尚未启用，请重新选择品牌')
    pick(loadAccountNames(next.brands, target))
    update(next)
    navigate(0)
    menu(false)
    search('')
    say('')
    content.current?.scrollTo(0, 0)
  }
  const imported = db.brands.find(b => b.account === account)?.imported
  const accountKey = db.brands.some(b => b.imported) ? account : 'studio'
  const inGallery = galleryFilter(db, accountKey === 'studio' ? 'all' : account)
  const savedCount = db.favorites.filter(id => inGallery(gallery.get(id))).length
  const workCount = db.projects.filter(p => accountKey === 'studio' || p.account === account).length
  const ctx: Ctx = {
    db,
    set,
    account,
    pick,
    gallery,
    pics,
    notify,
    openKeys: (provider, refresh) => setKeyDialog({ provider, refresh }),
    star: async (id) => {
      try {
        const result = await request<{ favorites: string[] }>('favorites/' + id, 'PUT', {
          active: !db.favorites.includes(id),
        })
        set(result)
      } catch (e) {
        notify(err(e))
      }
    },
    upload: async (files, kind = 'upload', source = '', acc = account) => {
      try {
        const fd = new FormData()
        fd.append('account', acc)
        fd.append('kind', kind)
        if (source) fd.append('source', source)
        files.forEach((f) => fd.append('files', f))
        const { assets } = await request<{ assets: Pic[] }>('assets', 'POST', fd)
        update((old) => ({ ...old!, assets: [...assets, ...old!.assets] }))
        notify('已上传 ' + assets.length + ' 张图片')
        return assets
      } catch (e) {
        notify(err(e))
        return []
      }
    },
  }
  const go = (i: number) => {
    if (page !== i && !window.dispatchEvent(new Event('studio:leave', { cancelable: true }))) return
    search('')
    navigate(i)
    menu(false)
    content.current?.scrollTo(0, 0)
  }
  const preview = (pic: Pic) => {
    if (pic.xhs) {
      const note = pic.xhs
      const images = db.assets
        .filter((p) => p.source === pic.source && p.xhs?.noteId === note.noteId)
        .sort((a, b) => a.xhs!.page - b.xhs!.page)
      open({
        post: { id: '', title: note.title || pic.name, account, images, type: 'P', date: '' },
        at: images.findIndex((p) => p.id === pic.id),
      })
      return
    }
    const post = db.posts.find((p) => p.images.some((im) => im.id === pic.id))
    open(
      post
        ? { post, at: post.images.findIndex((p) => p.id === pic.id) }
        : {
            post: {
              id: '',
              account: pic.account || account,
              title: pic.name,
              images: [pic],
              type: 'P',
              date: '',
            },
          },
    )
  }
  const start = (p: Project, at = 0, refs?: Pic[]) => {
    if (!Object.hasOwn(names, p.account)) return notify('请先恢复这篇作品的账号配置')
    scroll.current = content.current?.scrollTop || 0
    if (!window.history.state?.unionEditor) window.history.pushState({ unionEditor: true }, '')
    open(undefined)
    setInitialAt(at)
    setInitialAI(refs)
    edit(p)
  }
  const props = { ctx, query, open: preview }
  return (
    <>
      <div
        style={project ? { display: 'none' } : undefined}
        className={'shell ' + (collapsed ? 'slim ' : '') + (mobile ? 'expanded' : '')}
      >
        {mobile && <button className="veil" aria-label="收起导航" onClick={() => menu(false)} />}
        <aside className="nav">
          <button className="home-link" onClick={() => go(0)} aria-label="图文工作台首页">
            <Logo />
          </button>
          <nav>
            {nav.map(({ label, icon: Icon }, i) => (
              <div key={label}>
                {(i === 0 || i === 3) && (
                  <div className="nav-label">{i ? '资源管理' : '工作空间'}</div>
                )}
                <button
                  title={label}
                  aria-current={page === i ? 'page' : undefined}
                  onClick={() => go(i)}
                >
                  <Icon size={19} />
                  <span>{label}</span>
                  {(i === 1 || i === 2) && (
                    <small>{i === 1 ? workCount : savedCount}</small>
                  )}
                </button>
              </div>
            ))}
            <button
              title="API 密钥" aria-label="API 密钥" aria-haspopup="dialog"
              onClick={() => {
                menu(false)
                setKeyDialog({ provider: 'openai' })
              }}
            >
              <KeyRound size={19} />
              <span>API 密钥</span>
            </button>
          </nav>
          <div className="nav-bottom">
            <button
              title="使用帮助"
              onClick={() => {
                tips(true)
                menu(false)
              }}
            >
              <CircleHelp size={19} />
              <span>使用帮助</span>
            </button>
            <div className="team">
              <span className="avatar">{imported ? Array.from(names[account])[0] : 'U'}</span>
              <div>
                <b title={names[account]}>{imported ? names[account] : 'UNION'}</b>
                <small>{imported ? '创作账号' : '设计工作室'}</small>
              </div>
            </div>
          </div>
        </aside>
        <div className="workspace">
          <header className="topbar row between">
            <div className="row">
              <button
                className="icon desktop"
                title="切换侧栏"
                onClick={() => collapse(!collapsed)}
              >
                <PanelLeft size={18} />
              </button>
              <button className="icon phone" aria-label="打开导航" onClick={() => menu(true)}>
                <Menu />
              </button>
              <span className="divider" />
              <b>{page === 0 ? '图文工作台' : nav[page].label}</b>
            </div>
            {page !== 5 && (
              <label className="search row">
                <Search size={17} />
                <input
                  ref={input}
                  placeholder={
                    [
                      '搜索图文、场景或账号',
                      '搜索作品名、提示词、标题或配文',
                      '搜索收藏图片',
                      '搜索图片、场景或版式',
                      '搜索对标账号或链接',
                    ][page]
                  }
                  value={query}
                  onChange={(e) => {
                    search(e.target.value)
                    content.current?.scrollTo(0, 0)
                  }}
                />
                {query ? (
                  <button onClick={() => search('')} aria-label="清空搜索">
                    <X size={16} />
                  </button>
                ) : (
                  <kbd>Ctrl K</kbd>
                )}
              </label>
            )}
          </header>
          <main ref={content}>
            <div className="main-content">
              {page === 0 && recovered && (!db.brands.some(b => b.imported) || recovered.project.account === account) &&
                db.brands.some(b => b.account === recovered.project.account) && (
                <div className="row recovered">
                  <div className="recovered-cover">
                    <Artwork slide={recovered.project.pages[recovered.at]} preview ctx={ctx} />
                  </div>
                  <div>
                    <b>上次已生成{recovered.summary}</b>
                    <p>{recovered.project.noteTitle || recovered.project.title}</p>
                  </div>
                  <button
                    className="link"
                    onClick={() => {
                      start(recovered.project, recovered.at)
                      recover(undefined)
                    }}
                  >
                    打开图文
                  </button>
                  <button
                    className="icon"
                    aria-label="忽略上次生成的图文"
                    onClick={() => recover(undefined)}
                  >
                    <X />
                  </button>
                </div>
              )}
              {page === 0 ? (
                <Home
                  onImport={() => setImporting(true)}
                  ctx={ctx}
                  query={query.trim()}
                  open={(post, brief) =>
                    open({
                      post,
                      brief,
                      at: Math.max(
                        0,
                        post.images.findIndex((pic) => matchesPic(pic, query)),
                      ),
                    })
                  }
                  edit={(draft, refs) => start(draft, 0, refs)}
                />
              ) : page === 1 ? (
                <Works ctx={ctx} query={query} edit={start} home={() => go(0)} />
              ) : page === 2 || page === 3 ? (
                <Resources key={page + accountKey} {...props} saved={page === 2} home={() => go(0)} />
              ) : page === 4 ? (
                <Benchmarks {...props} sync={sync} clearSearch={() => search('')} />
              ) : (
                <Brands {...props} />
              )}
            </div>
          </main>
        </div>
      </div>
      {importing && (
        <BrandImport ctx={ctx} close={() => setImporting(false)} refreshBrands={refreshBrands} />
      )}
      {view && (
        <Viewer
          ctx={ctx}
          {...view}
          close={() => open(undefined)}
          start={(photos, asReference) => {
            if (photos.length > 20) return notify('每篇最多 20 页')
            const {prompt = '', ratio = '3:4', count = '1'} = view.brief ?? {}
            start({
              title: !asReference && photos.every((pic) => pic.account === account && pic.kind !== 'reference')
                ? view.post.title.slice(0, 500)
                : '',
              prompt, originalPrompt: prompt,
              noteTitle: '',
              account,
              status: 'draft',
              caption: '',
              pages: asReference
                ? Array.from({ length: Number(count) }, () => initialSlide(undefined, ratio))
                : photos.map((pic) => initialSlide(pic)),
            }, 0, asReference ? photos : undefined)
          }}
        />
      )}
      {project && (
        <Editor
          initial={project}
          initialAI={initialAI}
          initialAt={initialAt}
          ctx={ctx}
          back={() => {
            if (window.history.state?.unionEditor) window.history.back()
            edit(undefined)
            requestAnimationFrame(() => content.current?.scrollTo(0, scroll.current))
          }}
        />
      )}
      {help && (
        <Modal close={() => tips(false)}>
          <ModalTitle title="使用帮助" close={() => tips(false)} />
          <div className="help">
            <h3>新增品牌</h3>
            <p>在创作台点「新增品牌」，粘贴小红书主页链接或完整分享口令，选择 OpenAI API 或 Codex 分析，点「导入品牌」。核对品牌档案后点「启用并进入创作台」，即可按该账号的风格创作。</p>
            <h3>选题与配图</h3>
            <p>
              选择画幅和页数，点「开始创作」打开画布。新品牌输入主题后，可点「AI 创作」确认生成设置。点击素材预览原图，按 Esc 返回编辑。预览时可以添加参考图、添加为新页或更换底图。
              也可以打开一篇图文，勾选图片，按选择顺序创建多页作品。
            </p>
            <h3>生成图文</h3>
            <p>
              在「AI 生成图文」勾选「使用 API」，选 OpenAI 可生成带文字和配文的初稿。只想换图时，选择「无字底图」或「保留画面文字」。MiniMax 和 Seedream 也可生成底图。
              取消勾选后使用 Codex 订阅。Codex 和 MiniMax 最多可用 9 张参考图，Seedream 和 OpenAI 最多 1 张。
            </p>
            <h3>标题与配文</h3>
            <p>在「标题与配文」中点「AI 写配文」或「AI 再写一版」。可单独选择 OpenAI API 写作，按当前配图和要求生成文案，预览后再替换原稿。</p>
            <h3>排版与保存</h3>
            <p>
              在「画面」里编辑当前页的文字。按 Ctrl + S 保存作品。
              每次生成后，可在「生成记录」切换版本。要找回之前的生成稿，打开「我的作品」里的「生成记录」。手动保存后可从「历史版本」载入整篇图文。
            </p>
            <h3>交给设计师</h3>
            <p>选择分层 PSD 保留新增的文字和图层。整篇打包可获取每页的 PSD、PNG 和一份笔记文案。</p>
          </div>
        </Modal>
      )}
      {keyDialog && (
        <ApiKeys initial={keyDialog.provider} fromTask={!!keyDialog.refresh}
          close={() => {
            setKeyDialog(undefined)
            keyDialog.refresh?.()
          }} />
      )}
      {msg && (
        <div className="toast" role="status">
          {msg}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
