import { apiDefault } from './api-default'
import { OpenAIKeyStatus, useOpenAIKey } from './OpenAIKey'
import { useEffect, useRef, useState } from 'react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Download,
  FileArchive,
  FileImage,
  History,
  Images,
  Layers,
  LoaderCircle,
  NotebookPen,
  Pencil,
  Plus,
  Redo2,
  Search,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react'
import {
  type Pic,
  type Project,
  type NoteCopy,
  type Slide,
  type TextBlock,
  type Poster,
  type Ctx,
  type ImageProvider,
  accountLibrary,
  download,
  err,
  imageProviders,
  initialSlide,
  matchesPic,
  names,
  ratios,
  request,
} from './lib'
import { AccountSelect, Artwork, Choice, Modal, ModalTitle, Upload } from './ui'
import { layoutSize, presetSize } from '../shared/canvas.mjs'
import { CanvasSize } from './CanvasSize'
import { PromptField, PromptPanel, type PromptProps } from './PromptField'
import './editor.css'
import { References, type Reference } from './References'
import { type Connection, imageSource, pendingJob, readGeneration, submitImage, versionName, waitForImage } from './generation'
import { GenerationList, type Shelf, type Preview } from './GenerationList'

const ratioList = Object.fromEntries(ratios.map((v) => [v, v]))
function Elapsed({ start }: { start: number }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const handle = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - start) / 1000)),
      1000,
    )
    return () => window.clearInterval(handle)
  }, [start])
  return (
    <span className="ai-elapsed" role="timer">
      {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
    </span>
  )
}

const formats = [
  { id: 'psd', name: '分层 PSD', sub: '当前页 · Photoshop 编辑', Icon: Layers },
  { id: 'png', name: '高清 PNG', sub: '当前页 · 成品图片', Icon: FileImage },
  { id: 'zip', name: '整篇打包', sub: '全部页面 · PSD、PNG、笔记标题和配文', Icon: FileArchive },
]
const alignments = [
  ['left', '左对齐', AlignLeft, 6],
  ['center', '居中对齐', AlignCenter, 50],
  ['right', '右对齐', AlignRight, 94],
] as const
type Action = { work: Project; at: number; references?: Reference[] }
function editBlock(s: Slide, index: number, patch: Partial<TextBlock>) {
  return { blocks: s.blocks?.map((block, i) => i === index ? { ...block, ...patch } : block) }
}
function Range({
  name,
  min = 0,
  max = 100,
  value,
  onChange,
  unit = '%',
  scale = 1,
}: {
  name: string
  min?: number
  max?: number
  value: number
  onChange: (n: number) => void
  unit?: string
  scale?: number
}) {
  return (
    <label className="slider">
      <span>{name}</span>
      <input
        type="range"
        aria-label={name}
        min={min}
        max={max}
        value={Math.round(value)}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output>
        {Math.round(value * scale)}
        {unit}
      </output>
    </label>
  )
}
function Sources({
  brief,
  ctx,
  account,
  photos,
  inspect,
  shelf,
  setShelf,
  page,
  preview,
  viewRecord,
  add,
  startAI,
}: {
  brief: PromptProps
  ctx: Ctx
  account: Project['account']
  photos: Slide[]
  inspect: (im: Pic) => void
  shelf: Shelf
  setShelf: (shelf: Shelf) => void
  page: Slide
  preview?: Preview
  viewRecord: (id: string) => void
  add: (im: Pic) => void
  startAI: () => void
}) {
  const [filter, select] = useState('all'),
    [q, search] = useState(''),
    [byTitle, setByTitle] = useState(true),
    [batches, showBatches] = useState(1),
    [busy, wait] = useState(false)
  const keyword = q.trim().toLowerCase()
  const scope = accountLibrary(ctx.db, account)
  const ownPosts = ctx.db.posts.filter(post => post.images.some(scope.includes))
  const pageRecords = ctx.db.generations.filter(r => r.account === account && r.slide.pageKey === page.pageKey)
  const hasPosts = ownPosts.length > 0 && ['all', 'photo', 'base', 'star'].includes(filter)
  const titleSearch = hasPosts && byTitle
  const searchLabel = titleSearch ? '搜索原笔记标题' : '搜索素材'
  function setQuery(value: string) {
    search(value)
    if (!value.trim()) setByTitle(true)
    showBatches(1)
  }
  function inSource(p: Pic) {
    if (p.kind === 'logo' || !scope.includes(p)) return false
    if (filter === 'star') return ctx.db.favorites.includes(p.id)
    if (filter === 'photo') return !p.kind
    if (filter === 'base') return p.look?.photo
    return filter === 'all' || filter === p.kind
  }
  const posts =
    titleSearch && keyword
      ? ownPosts
          .filter((post) => post.title.toLowerCase().includes(keyword))
          .map((post) => ({ ...post, images: post.images.filter(inSource) }))
          .filter((post) => post.images.length)
          .sort((a, b) => Number(b.account === account) - Number(a.account === account))
      : null
  const list = posts
    ? posts.flatMap((post) => post.images)
    : Array.from(ctx.gallery.values())
        .filter((p) => inSource(p) && (!keyword || matchesPic(p, keyword)))
        .sort(
          (a, b) =>
            Number(!!b.kind) - Number(!!a.kind) ||
            Number(b.account === account) - Number(a.account === account),
        )
  const hasMore = posts ? posts.length > batches * 10 : list.length > batches * 40
  const grid = (images: Pic[]) => (
    <div className="source-grid">
      {images.map((pic) => (
        <div key={pic.id} className={photos.some((p) => p.imageId === pic.id) ? 'picked' : ''}>
          <button className="hit" title={'预览 · ' + pic.name} aria-pressed={preview?.pic.id === pic.id}
            onClick={() => inspect(pic)}>
            <img loading="lazy" src={pic.thumb} alt={pic.name} />
          </button>
          <button
            className="icon insert"
            title="添加为新的一页"
            aria-label="添加为新的一页"
            onClick={() => add(pic)}
          >
            <Plus size={16} />
          </button>
        </div>
      ))}
    </div>
  )
  return (
    <aside className="sources">
      <PromptPanel value={brief} startAI={startAI} busy={busy || brief.disabled} />
      <div className="row shelf-head">
        <div className="ed-tabs">
          <button aria-pressed={shelf === 'assets'} onClick={() => setShelf('assets')}>素材</button>
          <button aria-pressed={shelf !== 'assets'} onClick={() => setShelf(pageRecords.length ? 'page' : 'all')}>生成记录</button>
        </div>
        {shelf === 'assets' && <Upload
          cls="icon"
          label="上传底图"
          disabled={busy}
          onPick={async (f) => {
            wait(true)
            try {
              const pics = await ctx.upload(f, 'upload', '', account)
              if (pics.length) {
                select('upload')
                setQuery('')
                ctx.notify('已上传，点击图片预览')
              }
            } finally {
              wait(false)
            }
          }}
        />}
      </div>
      {shelf !== 'assets' ? (
        <GenerationList ctx={ctx} account={account} page={page} shelf={shelf} pageRecords={pageRecords}
          setShelf={setShelf} viewRecord={viewRecord} selected={preview?.draft?.record.id} />
      ) : <>
      <div className="row search">
        <Search size={16} />
        <input
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={q}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) setQuery('')
          }}
        />
        {q && (
          <button className="icon" aria-label="清空素材搜索" onClick={() => setQuery('')}>
            <X size={14} />
          </button>
        )}
      </div>
      {hasPosts && keyword && (
        <div className="ed-tabs source-scope">
          {['笔记标题', '综合搜索'].map((label, i) => (
            <button
              key={label}
              aria-pressed={byTitle === (i === 0)}
              onClick={() => {
                setByTitle(i === 0)
                showBatches(1)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="row between source-filter">
        <Choice
          label="素材来源"
          values={{
            all: '全部素材',
            photo: '历史图文',
            ...Object.fromEntries(
              ownPosts.some((p) => p.images[0].look) || filter === 'base' ? [['base', '整版摄影']] : [],
            ),
            upload: '上传图片',
            generated: 'AI 生图',
            reference: '对标参考',
            star: '我的收藏',
          }}
          value={filter}
          onChange={(v) => {
            select(v)
            showBatches(1)
          }}
        />
        <span className="hint" aria-live="polite">
          {posts && posts.length + ' 篇 · '}
          {list.length} 张
        </span>
      </div>
      <div className="source-results" key={filter + ':' + byTitle + ':' + keyword}>
        {posts
          ? posts.slice(0, batches * 10).map(({ id, title, images }) => {
              const start = title.toLowerCase().indexOf(keyword)
              const end = start + keyword.length
              return (
                <section key={id} className="source-post">
                  <h4>
                    {title.slice(0, start)}
                    <mark>{title.slice(start, end)}</mark>
                    {title.slice(end)}
                  </h4>
                  {grid(images)}
                </section>
              )
            })
          : grid(list.slice(0, batches * 40))}
        {list.length === 0 && (
          <div className="hint no-source">{posts ? '未找到匹配的笔记标题' : '暂无匹配的图片'}</div>
        )}
        {hasMore && (
          <button className="btn show-more" onClick={() => showBatches(batches + 1)}>
            更多图片
          </button>
        )}
      </div>
      </>}
    </aside>
  )
}

// Older saved versions used the name as their initial prompt. Read it just once.
function withPrompt(project: Project): Project {
  const legacy = project.id && project.title !== '未命名图文' ? project.title : ''
  return {
    ...project,
    prompt: project.prompt ?? legacy,
    originalPrompt: project.originalPrompt ?? '',
    pages: project.pages.map((page, i) => page.pageKey ? page : {
      ...page, pageKey: project.id ? project.id + '_' + i : crypto.randomUUID(),
    }),
  }
}

function hasArtworkText(page: Slide) {
  return Boolean(page.title.trim() || page.subtitle.trim() || page.blocks?.some(b => b.text.trim()))
}

export function Editor({ ctx, initial, initialAt = 0, initialAI, back }: {
  ctx: Ctx
  initial: Project
  initialAt?: number
  initialAI?: Pic[]
  back: () => void
}) {
  const [work, write] = useState(() => withPrompt(initial)),
    [at, choose] = useState(initialAt),
    [saved, mark] = useState<Project | undefined>(initial.id ? work : undefined)
  const [past, remember] = useState<Action[]>([]),
    [next, later] = useState<Action[]>([])
  const [modal, show] = useState(initialAI === undefined ? '' : 'ai'),
    [tab, switchTab] = useState(initial.noteTitle || initial.caption ? 'text' : 'art'),
    [mobile, drawer] = useState('')
  const [versions, history] = useState<Project[]>([]),
    [loading, wait] = useState(''),
    [problem, fail] = useState((initialAI?.length ?? 0) > 9 ? '最多使用 9 张参考图，已选取前 9 张。' : '')
  const [shelf, setShelf] = useState<Shelf>('assets')
  const [archived, markArchived] = useState<Project | undefined>(() =>
    !initial.id && ctx.db.generations.some(r => !r.legacy && r.id === initial.pages[initialAt].imageId)
      ? work : undefined)
  const [preview, setPreview] = useState<Preview>()
  const [includeCopy, setIncludeCopy] = useState(true)
  const pendingPreview = useRef(0)
  const prompt = work.prompt ?? ''
  const [mode, setMode] = useState<'poster' | 'background'>()
  const [copyPrompt, setCopyPrompt] = useState('')
  const [suggestion, suggest] = useState<NoteCopy>()
  const [copyMissing, setCopyMissing] = useState(false)
  const [layoutNotice, setLayoutNotice] = useState('')
  const inspector = useRef<HTMLElement>(null)
  // A brand switch changes the active selection without losing the order, roles
  // and notes the user chose for the previous brand. UNION and HUB share a scope.
  const scope = accountLibrary(ctx.db, work.account)
  const referenceKey = scope.owner ?? 'studio'
  const [byBrand, setByBrand] = useState<Record<string, Reference[]>>(() => ({
    [referenceKey]: [...new Set(initialAI?.map(pic => pic.id))].slice(0, 9)
      .map(id => ({ id, roles: [], note: '' })),
  }))
  const references = byBrand[referenceKey] ?? []
  const setReferences = (items: Reference[], key = referenceKey) =>
    setByBrand(prev => ({ ...prev, [key]: items }))
  const [viaApi, setViaApi] = useState(apiDefault)
  const [apiService, setApiService] = useState<Exclude<ImageProvider, 'codex'>>('openai')
  const provider: ImageProvider = viaApi ? apiService : 'codex'
  const [copyViaApi, setCopyViaApi] = useState(apiDefault)
  const copyKey = useOpenAIKey(modal === 'write' && copyViaApi)
  const [connection, setConnection] = useState<Connection | 'offline' | null>(null)
  const [checks, recheck] = useState(0)
  const [stage, setStage] = useState('')
  const [started, setStarted] = useState(0)
  const [interrupted, setInterrupted] = useState<string | null>(null)
  const generating = loading === 'generate'
  const locked = !!loading || !!interrupted
  const apiProvider = provider === 'codex' ? undefined : imageProviders[provider]
  const referenceLimit = imageProviders[provider].limit
  const overLimit = references.length > referenceLimit
  const ready = !!connection && connection !== 'offline' && connection[provider] === true
  const canGenerate = ready && !!prompt.trim() && !overLimit
  function checkConnection() {
    fail('')
    setConnection(null)
    recheck((value) => value + 1)
  }
  useEffect(() => {
    if (modal !== 'ai') return
    let active = true
    request<Connection>(viaApi ? 'image-providers?mode=api' : 'image-providers')
      .then((value) => {
        if (active) setConnection(value)
      })
      .catch(() => {
        if (active) setConnection('offline')
      })
    return () => {
      active = false
    }
  }, [modal, checks, viaApi])
  const [format, selectFormat] = useState('psd')
  const [percent, setPercent] = useState<number | null>(null)
  const drag = useRef<Action | null>(null),
    group = useRef({ key: '', time: 0 })
  const s = work.pages[at],
    current = ctx.pics.get(s.imageId),
    brand = ctx.db.brands.find((b) => b.account === work.account)!
  const { width: canvasWidth, height: canvasHeight } = s.size ?? presetSize(s.ratio)
  const fontScale = canvasWidth / layoutSize(s.ratio).width
  const count = work.pages.length
  const pageVersions = ctx.db.generations.filter(r => r.account === work.account && r.slide.pageKey === s.pageKey)
  const activeVersion = pageVersions.find(r => r.id === s.imageId)
  useEffect(() => {
    const url = new URL(window.location.href)
    if (saved && url.searchParams.has('generation')) {
      url.searchParams.delete('generation')
      url.searchParams.set('project', saved.id!)
    } else if (!saved && activeVersion) {
      url.searchParams.set('generation', activeVersion.id)
    } else return
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url)
  }, [activeVersion, saved])
  const dirty = work !== saved && (!saved || JSON.stringify(work) !== JSON.stringify(saved))
  const hasCopy = Boolean(work.noteTitle || work.caption)
  const hasText = hasArtworkText(s)
  const blankPages = modal === 'export' && format === 'zip'
    ? work.pages.flatMap((p, i) =>
        !p.imageId && !p.logoId && !p.brand.trim() && !hasArtworkText(p) ? [i + 1] : [])
    : []
  const preserveText = hasText || /(?:仅|只要|只做|只生成)(?:一张)?(?:无字)?底图|(?:不加|不要|不含|不带|无需)(?:任何)?文字|无字(?:版|底图|海报)/.test(prompt)
  const backgroundOnly = provider === 'minimax' || provider === 'seedream'
  const layoutMode = backgroundOnly ? 'background' : mode ?? (preserveText ? 'background' : 'poster')
  const apiPoster = provider === 'openai' && layoutMode === 'poster'
  const imageIds = work.pages.map((p) => p.imageId).filter(Boolean)
  const brief: PromptProps = {
    text: prompt,
    original: work.originalPrompt,
    disabled: locked || !!preview,
    onChange: (text, group) => {
      if (text !== prompt) change({ prompt: text }, at, group)
    },
  }
  function startAI() {
    drawer('')
    if (!interrupted) setMode(undefined)
    setConnection(null)
    fail('')
    show('ai')
  }
  function openTab(name: 'art' | 'text', mobileOpen = false) {
    switchTab(name)
    inspector.current?.scrollTo(0, 0)
    if (mobileOpen) drawer('props')
  }
  const close = () => {
    if (!loading) {
      show('')
      suggest(undefined)
      setLayoutNotice('')
      fail('')
    }
  }
  function record(action: Action) {
    remember((stack) => [...stack.slice(-59), action])
    later([])
  }
  function change(diff: Partial<Project>, index = at, key = '', newReferences?: Reference[]) {
    const now = Date.now()
    if (!key || group.current.key !== key || now - group.current.time > 650)
      record({ work, at, references: newReferences ? references : undefined })
    if (newReferences) setReferences(newReferences)
    group.current = { key, time: now }
    const edited = { ...work, ...diff }
    write(edited)
    choose(index)
    return edited
  }
  const update = (d: Partial<Slide>, key = '') =>
    change(
      { pages: work.pages.map((p, i) => (i === at ? { ...p, ...d } : p)) },
      at,
      key && key + at,
    )
  function undo(redo = false) {
    const stack = redo ? next : past,
      action = stack.at(-1)
    if (!action) return
    ;(redo ? remember : later)((a) => [...a, { work, at, references: action.references ? references : undefined }])
    ;(redo ? later : remember)(stack.slice(0, -1))
    if (action.references)
      setReferences(action.references, accountLibrary(ctx.db, action.work.account).owner ?? 'studio')
    write(action.work)
    choose(action.at)
    group.current.key = ''
  }
  function inspect(next?: Preview) {
    pendingPreview.current++
    setPreview(next)
    if (next) inspector.current?.scrollTo(0, 0)
    drawer('')
  }
  function openRecords() {
    setShelf(pageVersions.length ? 'page' : 'all')
    if (matchMedia('(max-width: 850px)').matches) drawer('images')
  }
  async function viewRecord(id: string) {
    const requestId = ++pendingPreview.current
    try {
      const draft = await readGeneration(ctx.db, id)
      if (requestId !== pendingPreview.current) return
      const pic = ctx.pics.get(id)
      if (!pic) return ctx.notify('请刷新后重新打开这版图文')
      if (draft.record.legacy?.source === '历史底图') return inspect({ pic })
      setIncludeCopy(true)
      inspect({ pic, draft })
    } catch (error) {
      if (requestId === pendingPreview.current) ctx.notify(err(error))
    }
  }
  function switchVersion() {
    if (!preview?.draft) return
    const { project, record } = preview.draft
    const { prompt, originalPrompt, noteTitle, caption } = project
    change({
      pages: work.pages.map((p, i) => i === at ? record.slide : p),
      prompt, originalPrompt, ...(includeCopy ? { noteTitle, caption } : {}),
    }, at, '', preview.pic.generation?.references ?? [])
    setCopyMissing(false)
    inspect()
    ctx.notify('已切换到' + versionName(record) + '，可撤销')
  }
  function useReference(pic: Pic) {
    if (!references.some(r => r.id === pic.id)) {
      if (references.length >= referenceLimit)
        return ctx.notify(imageProviders[provider].label + ' 最多选择 ' + referenceLimit + ' 张参考图')
      setReferences([...references, { id: pic.id, roles: [], note: '' }])
    }
    inspect()
    startAI()
  }
  const replace = (pic: Pic, copy?: NoteCopy, poster?: Poster | null) => {
    const pages = work.pages.map((p, i) => {
      if (i !== at) return p
      const page = { ...p, ...poster, imageId: pic.id, zoom: 1, offsetX: 50, offsetY: 50 }
      if (poster && (p.logoId || p.brand)) {
        page.blocks = poster.blocks?.filter(block => block.label !== '品牌')
      }
      return page
    })
    inspect()
    return change({ pages, ...copy })
  }
  function add(page: Slide) {
    if (count >= 20) {
      ctx.notify('每篇最多 20 页')
      return
    }
    const pages = work.pages.slice()
    pages.splice(at + 1, 0, { ...page, pageKey: crypto.randomUUID() })
    change({ pages }, at + 1)
    inspect()
    setShelf('assets')
  }
  function move(i: number) {
    const pages = work.pages.slice()
    pages.splice(i, 0, ...pages.splice(at, 1))
    change({ pages }, i)
  }
  async function save(leave = false) {
    if (loading) return
    group.current.key = ''
    wait('save')
    fail('')
    try {
      const id = saved?.id
      const { project } = await request<{ project: Project }>(
        id ? 'projects/' + id : 'projects',
        id ? 'PUT' : 'POST',
        {
          ...work,
          title: work.title.trim() || work.noteTitle.trim() || '未命名图文',
          id,
          revision: saved?.revision,
        },
      )
      ctx.set({ projects: [project, ...ctx.db.projects.filter((p) => p.id !== project.id)] })
      mark(project)
      write((prev) => (prev === work ? project : prev))
      if (leave) back()
      else ctx.notify('已保存到「我的作品」')
    } catch (e) {
      if (modal) fail(err(e))
      else ctx.notify(err(e))
    } finally {
      wait('')
    }
  }
  const exit = () => {
    if (!loading) {
      if (dirty) show('exit')
      else back()
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (preview && !modal) {
        if (e.key === 'Escape' && !e.isComposing) {
          if (mobile) drawer('')
          else inspect()
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') e.preventDefault()
        return
      }
      if (modal || loading || (!e.metaKey && !e.ctrlKey)) return
      if (e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (dirty) save()
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undo(e.shiftKey)
      }
      if (e.key.toLowerCase() === 'y') {
        e.preventDefault()
        undo(true)
      }
    }
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty || loading) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    // Browser Back follows the same save decision as the editor arrow.
    const pop = () => {
      if (window.history.state?.unionEditor) return
      if (!loading && !modal && !mobile && !dirty && !preview) return back()
      const path = !saved && activeVersion ? '?generation=' + encodeURIComponent(activeVersion.id) : ''
      window.history.pushState({ unionEditor: true }, '', path)
      if (loading) return
      if (modal) close()
      else if (mobile) drawer('')
      else if (preview) inspect()
      else exit()
    }
    window.addEventListener('keydown', key)
    window.addEventListener('popstate', pop)
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('popstate', pop)
      window.removeEventListener('beforeunload', warn)
    }
  })
  useEffect(() => {
    document
      .querySelector('.strip [aria-current]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [at, count])
  async function listVersions() {
    try {
      wait('history')
      const { versions } = await request<{ versions: Project[] }>(
        'projects/' + saved!.id + '/versions',
      )
      history(versions)
      show('history')
    } catch (e) {
      ctx.notify(err(e))
    } finally {
      wait('')
    }
  }
  async function generate() {
    if (loading || (!interrupted && !canGenerate)) return
    wait('generate')
    fail('')
    setStage(interrupted ? '正在重新获取进度…' : '正在提交…')
    if (!interrupted) setStarted(Date.now())
    let id = interrupted
    try {
      id ??= await submitImage(work, at, references, layoutMode, provider)
      setStage('正在获取生图进度…')
      const { asset, copy, poster, record, warning } = await waitForImage(id, setStage)
      setInterrupted(null)
      const missingLayout = layoutMode === 'poster' && !poster
      const missingCopy = (!apiProvider || apiPoster) && !copy
      ctx.set({
        assets: [asset, ...ctx.db.assets.filter((item) => item.id !== asset.id)],
        ...(record && { generations: [record, ...ctx.db.generations.filter(r => r.id !== record.id)] }),
      })
      if ((asset.account && asset.account !== work.account) || (record && record.slide.pageKey !== s.pageKey)) {
        show('')
        ctx.notify('已保存到「我的作品」的生成记录')
        return
      }
      const updated = replace(asset, !hasCopy && copy ? copy : undefined, poster)
      if (record && (!copy || !hasCopy || (copy.noteTitle === work.noteTitle && copy.caption === work.caption)))
        markArchived(updated)
      setShelf('page')
      setCopyMissing(missingCopy)
      openTab(apiProvider && !apiPoster ? 'art' : 'text')
      if (copy && hasCopy) {
        setLayoutNotice(missingLayout ? '底图已更新，未生成新的画面排版。' : '')
        suggest(copy)
        show('suggestion')
      } else {
        show('')
        const missing = [missingLayout && '画面排版', missingCopy && '笔记文案'].filter(Boolean)
        if (missing.length) {
          ctx.notify(warning ? '底图已保留。' + warning : '底图已应用，未生成新的' + missing.join('和'))
        } else {
          ctx.notify(record ? '第 ' + record.version + ' 版已存入生成记录' : '底图已应用')
        }
      }
    } catch (e) {
      setInterrupted(id && pendingJob() === id ? id : null)
      if (!id && apiProvider && e instanceof Error && 'status' in e && e.status === 503) {
        // The key may have been removed since the dialog opened. Refresh status only.
        return checkConnection()
      }
      fail(e instanceof TypeError ? '未收到提交结果，请先到素材库确认是否已生成。' : err(e))
    } finally {
      wait('')
    }
  }
  function openCopy() {
    const cover = ctx.pics.get(work.pages[0].imageId)
    const sameAccountPrompt = cover?.account === work.account ? cover.generation?.prompt : ''
    setCopyPrompt(prompt || sameAccountPrompt || '')
    show('write')
  }
  async function writeCopy() {
    if (loading || !copyKey.ready || (!copyPrompt.trim() && !imageIds.length && !hasCopy)) return
    wait('copy')
    fail('')
    try {
      const { copy } = await request<{ copy: NoteCopy }>('copy', 'POST', {
        account: work.account,
        provider: copyViaApi ? 'openai' : 'codex',
        prompt: copyPrompt,
        imageIds,
        previous: hasCopy ? { noteTitle: work.noteTitle, caption: work.caption } : undefined,
      })
      setCopyMissing(false)
      if (hasCopy) {
        suggest(copy)
        show('suggestion')
      } else {
        change(copy)
        show('')
        ctx.notify('标题和配文已生成')
      }
    } catch (error) {
      // A configured key may still lack access to the selected model.
      if (copyViaApi && error instanceof Error && 'status' in error && error.status === 503)
        copyKey.recheck()
      fail(err(error))
    } finally {
      wait('')
    }
  }
  async function copyField(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value)
      ctx.notify(label + '已复制')
    } catch {
      ctx.notify('复制失败，请选中文字后手动复制')
    }
  }
  async function deliver() {
    setPercent(null)
    wait('export')
    fail('')
    try {
      await download(work, at, format, setPercent)
      show('')
      ctx.notify('文件已生成')
    } catch (e) {
      fail(err(e))
    } finally {
      wait('')
    }
  }
  return (
    <div className={'editor ' + (mobile ? 'drawer-' + mobile : '')}>
      <header className="ed-head row between">
        <div className="row ed-title">
          <button className="icon" title={preview ? '退出预览' : '返回工作台'} disabled={!!loading}
            onClick={() => preview ? inspect() : exit()}>
            <ChevronLeft />
          </button>
          <label className="work-name" htmlFor="work-name">
            作品名
          </label>
          <input
            id="work-name"
            readOnly={!!preview}
            maxLength={500}
            aria-label="作品名称"
            placeholder="未命名图文"
            value={work.title}
            onChange={(e) => change({ title: e.target.value }, at, 'name')}
          />
          <span className="hint">{!dirty ? '已保存 · V' + saved?.revision :
            archived === work ? '已存入生成记录' : '未保存'}</span>
        </div>
        {preview ? <span className="preview-label">{preview.draft ? '版本预览' : '素材预览'}</span> :
        <div className="row ed-actions">
          <button className="icon" title="撤销" onClick={() => undo()} disabled={!past.length}>
            <Undo2 />
          </button>
          <button className="icon" title="重做" onClick={() => undo(true)} disabled={!next.length}>
            <Redo2 />
          </button>
          <button
            className="icon"
            title="历史版本"
            onClick={listVersions}
            disabled={!saved || !!loading}
          >
            <History />
          </button>
          <span className="divider" />
          <button className="btn" onClick={() => save()} disabled={!!loading || !dirty}>
            {loading === 'save' ? '保存中' : '保存'}
          </button>
          <button className="btn primary" onClick={() => show('export')} disabled={!!loading}>
            <Download size={16} />
            导出
          </button>
        </div>}
      </header>
      <div className="ed-main">
        {mobile && <button className="ed-shade" aria-label="关闭面板" onClick={() => drawer('')} />}
        <Sources
          brief={brief}
          ctx={ctx}
          account={work.account}
          photos={work.pages}
          page={s}
          shelf={shelf}
          setShelf={(next) => {
            pendingPreview.current++
            setShelf(next)
            setPreview(undefined)
          }}
          preview={preview}
          inspect={pic => inspect({ pic })}
          viewRecord={viewRecord}
          add={(pic) => add(initialSlide(pic, s.ratio, s.size))}
          startAI={startAI}
        />
        <section className="desk">
          {preview ? <div className="preview-tools">
            <button className="btn back-edit" onClick={() => inspect()}>
              <ArrowLeft size={16} />返回编辑
            </button>
            <div className="preview-actions">
              {preview.draft ? <>
                <label className="row copy-choice">
                  <input type="checkbox" checked={includeCopy} onChange={e => setIncludeCopy(e.target.checked)} />
                  同时切换标题和配文
                </label>
                <button className="btn" disabled={count >= 20}
                  onClick={() => add(preview.draft!.record.slide)}>复制为新页</button>
                <button className="btn primary" onClick={switchVersion}>切换到这版</button>
              </> : <>
                <button className="btn" onClick={() => useReference(preview.pic)}>添加为参考图</button>
                <button className="btn" disabled={count >= 20}
                  onClick={() => add(initialSlide(preview.pic, s.ratio, s.size))}>添加为新页</button>
                <button className="btn primary" onClick={() => replace(preview.pic)}>
                  {s.imageId ? '替换底图' : '用作底图'}
                </button>
              </>}
            </div>
          </div> :
          <div className="desk-tools row between">
            <div className="row">
              <Choice
                label="当前页画幅"
                values={ratios.includes(s.ratio) ? ratioList : {
                  ...ratioList, [s.ratio]: s.ratio.length <= 5 ? s.ratio : '自定义',
                }}
                value={s.ratio}
                onChange={(ratio) => update({ ratio, size: undefined })}
              />
              <button
                className="canvas-size row"
                title="调整当前页尺寸"
                aria-haspopup="dialog"
                onClick={() => show('size')}
              >
                {canvasWidth} × {canvasHeight} px <Pencil size={13} />
              </button>
              <button className="row version-picker" aria-label="本页版本" onClick={openRecords}
                title="查看生成记录" aria-pressed={shelf === 'page'}>
                <Clock3 size={15} />{activeVersion ? versionName(activeVersion) :
                  pageVersions.length ? '本页版本 · ' + pageVersions.length : '生成记录'}
              </button>
            </div>
            <div className="row">
              <button
                className="icon"
                title="向前移动"
                disabled={at === 0}
                onClick={() => move(at - 1)}
              >
                <ChevronLeft />
              </button>
              <button
                className="icon"
                title="向后移动"
                disabled={at === count - 1}
                onClick={() => move(at + 1)}
              >
                <ChevronRight />
              </button>
              <span className="divider" />
              <button
                className="icon"
                title="复制当前页"
                disabled={count === 20}
                onClick={() => add({ ...s })}
              >
                <Copy />
              </button>
              <button
                className="icon"
                title="删除当前页"
                disabled={count <= 1}
                onClick={() =>
                  change({ pages: work.pages.filter((_, i) => i !== at) }, Math.min(at, count - 2))
                }
              >
                <Trash2 />
              </button>
            </div>
          </div>}
          <div className="easel">
            {preview ? preview.draft ?
              <div className="paper version-art"><Artwork slide={preview.draft.record.slide} ctx={ctx} /></div> :
              <img key={preview.pic.id} className="preview-original" src={preview.pic.url} alt={preview.pic.name} />
            :
            <div
              className="paper"
              style={{ width: 'min(100cqw,' + (canvasWidth / canvasHeight) * 100 + 'cqh)' }}
            >
              <Artwork
                slide={s}
                ctx={ctx}
                drag={(x, y, done, index) => {
                  if (done) {
                    if (drag.current) record(drag.current)
                    drag.current = null
                    return
                  }
                  if (!drag.current) drag.current = { work, at }
                  write((prev) => ({
                    ...prev,
                    pages: prev.pages.map((p, i) => i === at
                      ? { ...p, ...(index < 0 ? { x, y } : editBlock(p, index, { x, y })) }
                      : p),
                  }))
                }}
              />
            </div>}
          </div>
          <div className="strip">
            {work.pages.map((page, i) => (
              <button
                key={i}
                onClick={() => { inspect(); choose(i) }}
                aria-label={'第 ' + (i + 1) + ' 页'}
                aria-current={at === i ? 'page' : undefined}
              >
                <Artwork slide={page} ctx={ctx} preview />
                <span>{i === 0 ? '封面' : i + 1}</span>
              </button>
            ))}
            {!preview && <button
              className="new"
              title="新增一页"
              disabled={count >= 20}
              onClick={() => add(initialSlide(undefined, s.ratio, s.size))}
            >
              <Plus size={20} />
            </button>}
          </div>
          {preview ? <div className="ed-mobile mobile-preview">
            <button onClick={() => drawer('images')}><Images size={16} />{shelf === 'assets' ? '素材' : '生成记录'}</button>
            <button onClick={() => drawer('props')}>{preview.draft ? '查看版本详情' : '查看素材详情'}</button>
          </div> : <>
          <PromptPanel value={brief} startAI={startAI} busy={!!loading} mobile />
          <div className="ed-mobile">
            <button onClick={() => drawer('images')}>
              <Images size={16} />
              素材
            </button>
            <button onClick={() => openTab('art', true)}>
              <Type size={16} />
              画面
            </button>
            <button onClick={() => openTab('text', true)}>
              <NotebookPen size={16} />
              标题与配文
            </button>
          </div></>}
        </section>
        <aside className="inspector" ref={inspector}>
          {mobile === 'props' && (
            <div className="drawer-top row between">
              <b>{preview ? '详情' : tab === 'text' ? '整篇笔记' : '第 ' + (at + 1) + ' 页'}</b>
              <button className="link" onClick={() => drawer('')}>
                完成
              </button>
            </div>
          )}
          {preview ? <div className="preview-info">
            {preview.draft ? <>
              <h3>{versionName(preview.draft.record)}</h3>
              <time>{new Date(preview.draft.record.createdAt).toLocaleString('zh-CN')}</time>
              <h4>创作提示词</h4><p>{preview.draft.project.prompt}</p>
              <h4>笔记标题</h4><p>{preview.draft.project.noteTitle || '暂无标题'}</p>
              <h4>笔记配文</h4><p>{preview.draft.project.caption || '暂无配文'}</p>
            </> : <>
              <h3>{preview.pic.name}</h3>
              <p>{preview.pic.width} × {preview.pic.height} px</p>
              {preview.pic.generation && <><h4>创作提示词</h4><p>{preview.pic.generation.prompt}</p></>}
              {(hasText || s.logoId || s.brand) && <p className="hint">更换底图会保留当前页的文字和标识。</p>}
            </>}
            {imageSource(preview.pic) && <><h4>生图方式</h4><p>{imageSource(preview.pic)}</p></>}
          </div> : <>
          <div className="ed-tabs">
            <button aria-pressed={tab === 'art'} onClick={() => openTab('art')}>
              <Layers size={16} />
              画面
            </button>
            <button aria-pressed={tab === 'text'} onClick={() => openTab('text')}>
              <NotebookPen size={16} />
              标题与配文
            </button>
          </div>
          {tab === 'art' ? (
            <>
              <div className="block">
                <div className="row between">
                  <h3>画面文字</h3>
                  <div className="row alignment">
                    {alignments.map(([align, label, Icon, x]) => (
                      <button
                        className="icon"
                        onClick={() => update({ align, x })}
                        aria-pressed={s.align === align}
                        title={label}
                        key={align}
                      >
                        <Icon />
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  placeholder="输入画面主标题"
                  aria-label="主标题"
                  rows={2}
                  maxLength={500}
                  value={s.title}
                  onChange={(e) => update({ title: e.target.value }, 'title')}
                />
                <textarea
                  placeholder="输入画面副标题"
                  aria-label="副标题"
                  rows={1}
                  maxLength={500}
                  value={s.subtitle}
                  onChange={(e) => update({ subtitle: e.target.value }, 'subtitle')}
                />
                <Range
                  name="字号"
                  min={24}
                  max={200}
                  value={s.fontSize}
                  scale={fontScale}
                  unit=" px"
                  onChange={(fontSize) => update({ fontSize }, 'font')}
                />
                <div className="row between color-row">
                  <span>字色</span>
                  <div className="row colors">
                    {Array.from(
                      new Set(['#ffffff', '#161d19', ...brand.colors.map((c) => c.toLowerCase())]),
                    )
                      .slice(0, 6)
                      .map((c) => (
                        <button
                          key={c}
                          title={c}
                          className="swatch"
                          style={{ background: c }}
                          aria-pressed={c === s.color}
                          onClick={() => update({ color: c })}
                        />
                      ))}
                    <input
                      type="color"
                      title="自选颜色"
                      value={s.color}
                      onChange={(e) => update({ color: e.target.value }, 'color')}
                    />
                  </div>
                </div>
                <details>
                  <summary>文字位置</summary>
                  <Range name="水平" value={s.x} onChange={(x) => update({ x }, 'x')} />
                  <Range name="垂直" value={s.y} onChange={(y) => update({ y }, 'y')} />
                </details>
              </div>
              {!!s.blocks?.length && (
                <div className="block">
                  <h3>海报信息</h3>
                  {s.blocks.map((block, i) => {
                    const edit = (patch: Partial<TextBlock>) =>
                      update(editBlock(s, i, patch), 'block-' + i + '-' + Object.keys(patch)[0])
                    return (
                      <div className="poster-field" key={i}>
                        <div className="row between">
                          <label htmlFor={'block-' + i}>{block.label}</label>
                          <div className="row colors">
                            <input type="color" title={block.label + '字色'} value={block.color}
                              onChange={e => edit({ color: e.target.value })} />
                            <button className="icon" title={'删除' + block.label}
                              onClick={() => update({ blocks: s.blocks?.filter((_, j) => j !== i) })}>
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                        <textarea id={'block-' + i} rows={Math.min(4, block.text.split('\n').length)}
                          value={block.text} maxLength={100}
                          onChange={e => edit({ text: e.target.value })} />
                        <details>
                          <summary>字号与位置</summary>
                          <Range name="字号" min={18} max={160} value={block.fontSize} unit=" px" scale={fontScale}
                            onChange={fontSize => edit({ fontSize })} />
                          <Range name="水平" value={block.x} onChange={x => edit({ x })} />
                          <Range name="垂直" value={block.y} onChange={y => edit({ y })} />
                        </details>
                      </div>
                    )
                  })}
                </div>
              )}
              {current && (
                <div className="block">
                  <div className="row between">
                    <h3>底图</h3>
                    <div className="row">
                      <button
                        className="link"
                        onClick={() => update({ zoom: 1, offsetX: 50, offsetY: 50, shade: 0 })}
                      >
                        重置
                      </button>
                      <button
                        className="link"
                        onClick={() =>
                          update({ imageId: '', zoom: 1, offsetX: 50, offsetY: 50, shade: 0 })
                        }
                      >
                        移除底图
                      </button>
                    </div>
                  </div>
                  <Range
                    name="压暗"
                    value={s.shade}
                    max={85}
                    onChange={(shade) => update({ shade }, 'shade')}
                  />
                  <Range
                    name="缩放"
                    value={s.zoom * 100}
                    min={100}
                    max={300}
                    onChange={(v) => update({ zoom: v / 100 }, 'zoom')}
                  />
                  <details>
                    <summary>裁切位置</summary>
                    <Range
                      name="水平"
                      value={s.offsetX}
                      onChange={(offsetX) => update({ offsetX }, 'offsetX')}
                    />
                    <Range
                      name="垂直"
                      value={s.offsetY}
                      onChange={(offsetY) => update({ offsetY }, 'offsetY')}
                    />
                  </details>
                </div>
              )}
              <div className="block">
                <div className="row between">
                  <h3>品牌标识</h3>
                  {(brand.logoId || s.logoId) && (
                    <label className="row">
                      使用标志
                      <input
                        type="checkbox"
                        checked={!!s.logoId}
                        onChange={(e) => update({ logoId: e.target.checked ? brand.logoId : '' })}
                      />
                    </label>
                  )}
                </div>
                {!s.logoId ? (
                  <input
                    placeholder="品牌文字"
                    aria-label="品牌文字"
                    value={s.brand}
                    maxLength={500}
                    onChange={(e) => update({ brand: e.target.value }, 'brand')}
                  />
                ) : (
                  <img className="ed-logo" src={ctx.pics.get(s.logoId)?.thumb} />
                )}
              </div>
            </>
          ) : (
            <div className="block note-fields">
              <h3>发布账号</h3>
              <AccountSelect account={work.account} pick={(account) => change({ account })} />
              <div className="row between note-label">
                <label htmlFor="note-title">笔记标题</label>
                <span className="hint">{Array.from(work.noteTitle).length} 字</span>
                <button
                  className="link row"
                  disabled={!work.noteTitle}
                  onClick={() => copyField(work.noteTitle, '标题')}
                  aria-label="复制标题"
                >
                  <Copy size={14} />
                  复制
                </button>
              </div>
              <textarea
                id="note-title"
                aria-label="笔记标题"
                rows={2}
                maxLength={500}
                placeholder="写一个小红书标题"
                value={work.noteTitle}
                onChange={(e) =>
                  change({ noteTitle: e.target.value.replace(/[\r\n]+/g, ' ') }, at, 'noteTitle')
                }
              />
              <div className="row between note-label">
                <label htmlFor="note-caption">笔记配文</label>
                <span className="hint">{Array.from(work.caption).length} 字</span>
                <button
                  className="link row"
                  disabled={!work.caption}
                  onClick={() => copyField(work.caption, '配文')}
                  aria-label="复制配文"
                >
                  <Copy size={14} />
                  复制
                </button>
              </div>
              <textarea
                id="note-caption"
                aria-label="笔记配文"
                rows={10}
                maxLength={20000}
                placeholder="写正文和话题，或让 AI 根据配图写一版"
                value={work.caption}
                onChange={(e) => change({ caption: e.target.value }, at, 'caption')}
              />
              {copyMissing && <span role="status">未收到完整文案，可以单独生成。</span>}
              <button className="btn note-write" onClick={openCopy} disabled={!!loading}>
                <Sparkles size={16} />
                {hasCopy ? 'AI 再写一版' : 'AI 写配文'}
              </button>
              <h3>作品状态</h3>
              <Choice
                label="作品状态"
                value={work.status}
                values={{ draft: '草稿', ready: '已定稿' }}
                onChange={(v) => change({ status: v as Project['status'] })}
              />
              {brand.rules && (
                <>
                  <h3>设计规则</h3>
                  <p className="hint">{brand.rules}</p>
                </>
              )}
            </div>
          )}
          </>}
        </aside>
      </div>
      {modal && (
        <Modal close={close} cls={'edit-modal ' + modal + '-dialog'}>
          <ModalTitle
            title={
              (
                {
                  ai: 'AI 生成图文',
                  write: hasCopy ? '再写一版标题和配文' : 'AI 写配文',
                  suggestion: '要换成这版标题和配文吗？',
                  history: '历史版本',
                  size: '调整当前页尺寸',
                  export: '导出作品',
                  exit: '保存这次修改？',
                } as Record<string, string>
              )[modal]
            }
            close={close}
            disabled={!!loading}
          />
          {modal === 'size' && <CanvasSize slide={s} ctx={ctx} apply={update} close={close} />}
          {modal === 'write' && (
            <div className="note-dialog">
              <p>
                {names[work.account]}　·　
                {imageIds.length ? imageIds.length + ' 张配图' : '按主题写作'}
              </p>
              <label className="api-check">
                <input type="checkbox" disabled={!!loading} checked={copyViaApi} aria-describedby="copy-cost"
                  onChange={e => { setCopyViaApi(e.target.checked); fail('') }} />
                使用 OpenAI API 写配文
              </label>
              <p className="hint" id="copy-cost">
                {copyViaApi
                  ? '将写作要求、品牌指引' + (hasCopy ? '、已有文案' : '') +
                    (imageIds.length ? '、配图缩略图' : '') + '发给 OpenAI，按量计费。'
                  : '使用 Codex 订阅额度。'}
              </p>
              <OpenAIKeyStatus check={copyKey} open={ctx.openKeys} disabled={!!loading} clear={() => fail('')} />
              <label htmlFor="copy-prompt">主题与写作要求</label>
              <textarea
                id="copy-prompt"
                rows={4}
                maxLength={2000}
                disabled={!!loading}
                placeholder={
                  brand.imported
                    ? imageIds.length ? '选填，写下希望重点介绍的内容' : '例如周末新品推荐'
                    : imageIds.length ? '选填，例如突出搭档之间的默契' : '例如周末双打体验课招募'
                }
                value={copyPrompt}
                onChange={(e) => setCopyPrompt(e.target.value)}
              />
              <button
                className="btn primary full"
                disabled={!!loading || !copyKey.ready || (!copyPrompt.trim() && !imageIds.length && !hasCopy)}
                onClick={writeCopy}
              >
                {loading ? (
                  <>
                    <LoaderCircle size={16} className="ai-spin" />
                    正在写作…
                  </>
                ) : (
                  '生成标题和配文'
                )}
              </button>
            </div>
          )}
          {modal === 'suggestion' && suggestion && (
            <div className="note-dialog">
              {layoutNotice && <p className="hint" role="status">{layoutNotice}</p>}
              <div className="ed-summary row">
                <div>
                  <Artwork slide={s} ctx={ctx} preview />
                </div>
                <section>
                  <h3 className="suggested-title">{suggestion.noteTitle}</h3>
                  <span className="hint">{names[work.account]}</span>
                </section>
              </div>
              <p className="suggested-body">{suggestion.caption}</p>
              <div className="row exit-actions">
                <button className="btn" onClick={close}>
                  保留原文
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    change(suggestion)
                    close()
                  }}
                >
                  使用新文案
                </button>
              </div>
            </div>
          )}
          {modal === 'export' && (
            <>
              <div className="ed-summary row">
                <div>
                  <Artwork slide={s} ctx={ctx} preview />
                </div>
                <section>
                  <h3>{work.title || '未命名图文'}</h3>
                  <span className="hint">
                    第 {at + 1} / {count} 页　{canvasWidth} × {canvasHeight} px
                  </span>
                </section>
              </div>
              {formats.map(({ id, name, sub, Icon }) => (
                <button
                  key={id}
                  className="format row"
                  aria-pressed={id === format}
                  onClick={() => selectFormat(id)}
                  disabled={!!loading}
                >
                  <Icon size={21} />
                  <div>
                    <b>{name}</b>
                    <small>{sub}</small>
                  </div>
                  {format === id && <Check size={19} />}
                </button>
              ))}
              {blankPages.length > 0 && (
                <div className="zip-blank row between" role="status">
                  <span>第 {blankPages.join('、')} 页为空白，将一并打包。</span>
                  <button className="link" disabled={!!loading} onClick={() => {
                    choose(blankPages[0] - 1)
                    close()
                  }}>检查空白页</button>
                </div>
              )}
              <button
                className="btn primary full"
                disabled={!!loading}
                onClick={deliver}
                aria-live="polite"
              >
                <ArrowDownToLine size={17} />
                {loading
                  ? percent === null
                    ? '正在导出…'
                    : '正在下载 ' + percent + '%'
                  : '下载' + (format === 'zip' ? ' ZIP' : ' ' + format.toUpperCase())}
              </button>
            </>
          )}
          {modal === 'exit' && (
            <>
              <p>{pageVersions.some(r => !r.legacy)
                ? '生成记录会保留。保存作品可同时保留手动修改。'
                : '提示词、图片、笔记标题和配文将一起保存到「我的作品」。'}</p>
              <div className="row exit-actions">
                <button className="link keep-editing" disabled={!!loading} onClick={close}>
                  继续编辑
                </button>
                <button className="btn" disabled={!!loading} onClick={back}>
                  放弃修改
                </button>
                <button className="btn primary" disabled={!!loading} onClick={() => save(true)}>
                  保存并返回
                </button>
              </div>
            </>
          )}
          {modal === 'history' && (
            <div className="versions">
              {versions.map((v) => (
                <div className="ed-summary row" key={v.revision}>
                  <div>
                    <Artwork slide={v.pages[0]} ctx={ctx} preview />
                  </div>
                  <section>
                    <h3>
                      版本 {v.revision} · {v.pages.length} 页
                    </h3>
                    {v.noteTitle && <p className="version-title">{v.noteTitle}</p>}
                    <span className="hint">{new Date(v.updatedAt!).toLocaleString('zh-CN')}</span>
                  </section>
                  <button
                    className="btn"
                    disabled={v.revision === saved?.revision && !dirty}
                    onClick={() => {
                      change(withPrompt(v), 0)
                      close()
                      ctx.notify('已载入版本 ' + v.revision + '，保存后将创建新版本')
                    }}
                  >
                    载入
                  </button>
                </div>
              ))}
            </div>
          )}
          {modal === 'ai' && (
            <>
              <div className="ai-body">
                <div className="ai-options row between">
                  <span className="hint ai-target">
                    {brand.imported ? <strong>{names[work.account]}</strong> : names[work.account]}
                    {'　·　'}{s.ratio}{' '}
                    {canvasHeight === canvasWidth ? '方形' : canvasHeight > canvasWidth ? '竖版' : '横版'}
                  </span>
                  {backgroundOnly ? <span className="ai-background">3:4 底图</span> : <div className="tabs row">
                    <button disabled={locked} aria-pressed={layoutMode === 'poster'}
                      onClick={() => setMode('poster')}>{hasText ? '重新排版' : '完整初稿'}</button>
                    <button disabled={locked} aria-pressed={layoutMode === 'background'}
                      onClick={() => setMode('background')}>{hasText ? '保留画面文字' : '无字底图'}</button>
                  </div>}
                </div>
                {apiPoster ? (
                  <p className="ai-outcome">
                    {count > 1 && '仅生成第 ' + (at + 1) + ' 页。'}
                    结合品牌指引生成底图、可编辑的海报文字和配文。{hasCopy && '新配文可预览后再替换。'}
                    {canvasWidth * 4 !== canvasHeight * 3 && '3:4 底图将按画布比例裁切。'}
                  </p>
                ) : apiProvider ? (
                  <p className="ai-outcome">
                    {count > 1 ? '仅生成第 ' + (at + 1) + ' 页底图' : '仅生成底图'}，保留画面文字和笔记文案。
                    {canvasWidth * 4 !== canvasHeight * 3 && '3:4 底图将按画布比例裁切。'}
                  </p>
                ) : (brand.imported || count > 1) && (
                  <p className="ai-outcome">
                    {count > 1 && '本次只生成第 ' + (at + 1) + ' 页画面。'}
                    {brand.imported && (layoutMode === 'poster'
                      ? hasText ? '替换底图并重新排版画面文字。' : '生成新底图和可编辑的海报文字。'
                      : hasText ? '更换底图，保留现有画面文字。' : '生成一张无字底图。')}
                    {brand.imported && (hasCopy ? '新标题和配文可预览后再替换。' : '同时撰写笔记标题和配文。')}
                  </p>
                )}
                <PromptField value={brief} place="dialog"
                  placeholder={apiProvider && !apiPoster ? '描述底图的主体、构图、配色和氛围…' : undefined} />
                {current?.generation && scope.includes(current) && (
                  <button
                    className="link ai-reuse"
                    title="复用提示词和参考图，保留当前生图方式与排版选项"
                    disabled={locked}
                    onClick={() => {
                      const settings = current.generation!
                      if (settings.references.some((r) => !ctx.pics.has(r.id))) {
                        return fail('部分参考图已不可用，请重新选择。')
                      }
                      // A saved image must never change the selected billing route.
                      if (!backgroundOnly) setMode(layoutMode)
                      brief.onChange(settings.prompt)
                      setReferences(settings.references)
                      fail('')
                    }}
                  >
                    复用生图设置
                  </button>
                )}
                <References
                  ctx={ctx}
                  current={current}
                  account={work.account}
                  items={references}
                  limit={referenceLimit}
                  change={setReferences}
                  busy={locked}
                  uploading={loading === 'references'}
                  wait={wait}
                  fail={fail}
                  prompt={prompt}
                />
              </div>
              <div className="ai-end">
                {viaApi && !locked && (
                  <div className="row between hint api-transfer">
                    {!overLimit && <span>
                      提示词{apiPoster && '、品牌指引、新底图缩略图'}
                      {references.length > 0 && '和所选的 ' + references.length + ' 张参考图'}
                      将发送给 {imageProviders[apiService].service}。
                    </span>}
                    {ready && <button className="link" aria-haspopup="dialog"
                      onClick={() => ctx.openKeys(apiService, checkConnection)}>管理密钥</button>}
                  </div>
                )}
                {overLimit ? (
                  <p role="alert">
                    {imageProviders[provider].label} 参考图最多 {referenceLimit} 张，请移除多余图片或切换生图方式。
                  </p>
                ) : problem && <p role="alert">{problem}</p>}
                <div className="ai-submit">
                  <div className="ai-provider row">
                    <label className="api-check">
                      <input type="checkbox" checked={viaApi} disabled={locked} onChange={e => {
                        setViaApi(e.target.checked)
                        checkConnection()
                      }} />
                      使用 API
                    </label>
                    {viaApi ? (
                      <select aria-label="生图方式" value={apiService} disabled={locked} onChange={e => {
                        setApiService(e.target.value as typeof apiService)
                        fail('')
                      }}>
                        <option value="openai">OpenAI · GPT Image</option>
                        <option value="minimax">{imageProviders.minimax.label}</option>
                        <option value="seedream">{imageProviders.seedream.label}</option>
                      </select>
                    ) : <span className="ai-included">Codex 订阅</span>}
                  </div>
                  <div className="image-status hint">
                    {generating ? (
                      <div className="row ai-progress">
                        <span role="status">{stage.replace(/^Codex | Codex$/, '')}</span>
                        <Elapsed start={started} />
                      </div>
                    ) : interrupted ? (
                      '可重新查询这次生成的结果。'
                    ) : !connection ? (
                      <span role="status">正在连接…</span>
                    ) : connection === 'offline' ? (
                      <span role="status">未能连接工作台，请检查后重新检测。</span>
                    ) : apiProvider ? (
                      ready ? (
                        <span role="status">{apiPoster ? 'OpenAI 按量计费 · 1 次生图 + 1 次图文排版'
                          : apiProvider.service + ' 按量计费 · 1 次生图'}</span>
                      ) : (
                        <>
                          <span role="status">未配置 {apiProvider.key}。</span>
                          <button className="link" disabled={!!loading} onClick={checkConnection}>重新检测</button>
                        </>
                      )
                    ) : !ready ? (
                      <span role="status">{connection.message || '请登录 Codex 后重新检测。'}</span>
                    ) : null}
                  </div>
                  {viaApi && connection && connection !== 'offline' && !ready && !generating && !interrupted ? (
                    <button className="btn primary full" disabled={!!loading} aria-haspopup="dialog"
                      onClick={() => ctx.openKeys(apiService, checkConnection)}>配置密钥</button>
                  ) : connection && !ready && !generating && !interrupted ? (
                    <button
                      className="btn full"
                      disabled={!!loading}
                      onClick={checkConnection}
                    >
                      重新检测
                    </button>
                  ) : (
                    <button
                      className="btn primary full"
                      onClick={generate}
                      disabled={!!loading || (!interrupted && !canGenerate)}
                    >
                      {generating ? (
                        <LoaderCircle size={16} className="ai-spin" />
                      ) : (
                        <Sparkles size={16} />
                      )}
                      {generating
                        ? '生成中…'
                        : interrupted
                          ? '重新查询'
                          : current
                            ? '生成并替换'
                            : '生成并应用'}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
          {modal !== 'ai' && problem && <p role="alert">{problem}</p>}
        </Modal>
      )}
    </div>
  )
}
