import { presetSize, ratios } from '../shared/canvas.mjs'
import { imageProviders } from '../shared/image-providers.mjs'
export { imageProviders, ratios }

export type Account = string
export type ImageProvider = keyof typeof imageProviders
export type ApiProvider = Exclude<ImageProvider, 'codex'>
export type Look = {
  series: string
  layout: string
  style: string
  role: string
  note: string
  brief: string
  photo: boolean
}
export type Pic = {
  id: string
  url: string
  thumb: string
  width: number
  height: number
  name: string
  account?: Account
  kind?: 'upload' | 'reference' | 'logo' | 'generated'
  source?: string
  xhs?: {
    noteId: string
    title: string
    author: string
    order: number
    page: number
    total: number
    caption: string
  }
  generation?: {
    provider?: ImageProvider
    prompt: string
    references: { id: string; roles: string[]; note: string }[]
  }
  look?: Look
}
export function matchesPic(p: Pic, query: string) {
  const l = p.look
  const text = [
    p.name,
    p.id,
    p.account && names[p.account],
    p.xhs?.author,
    p.xhs?.title,
    l?.layout,
    l?.role,
    l?.note,
    l?.style,
    l?.series,
  ]
    .join(' ')
    .toLowerCase()
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((term) => text.includes(term))
}
export type Post = {
  id: string
  account: Account
  title: string
  caption?: string
  date: string
  type: 'P' | 'T' | 'D'
  images: Pic[]
}
export type Bench = { id: string; name: string; url: string; platform: string; account?: Account }
export type Brand = {
  account: Account
  imported?: boolean
  label?: string
  name: string
  colors: string[]
  rules: string
  copySamples?: string
  logoId: string
}
export type TextStyle = {
  color: string
  fontSize: number
  align: 'left' | 'center' | 'right'
  x: number
  y: number
}
export type TextBlock = TextStyle & { label: string; text: string }
export type Poster = TextStyle & {
  title: string
  subtitle: string
  blocks?: TextBlock[]
  shade: number
}
export type Slide = Poster & {
  pageKey?: string
  imageId: string
  ratio: string
  size?: { width: number; height: number }
  zoom: number
  offsetX: number
  offsetY: number
  brand: string
  logoId: string
}
export type NoteCopy = { noteTitle: string; caption: string }
export type Project = NoteCopy & {
  id?: string
  revision?: number
  updatedAt?: string
  title: string
  prompt?: string
  originalPrompt?: string
  account: Account
  status: 'draft' | 'ready'
  pages: Slide[]
}
export type Generation = {
  legacy?: { source: '已保存稿' | '历史底图'; project: Project }
  id: string
  version: number
  at: number
  slide: Slide
  account: Account
  title: string
  createdAt: string
}
export type GeneratedDraft = { project: Project; record: Generation }
export type Library = {
  generations: Generation[]
  posts: Post[]
  retiredImages: Pic[]
  assets: Pic[]
  favorites: string[]
  benchmarks: Bench[]
  brands: Brand[]
  projects: Project[]
}
export type Ctx = {
  db: Library
  set: (data: Partial<Library>) => void
  account: Account
  pick: (id: Account) => void
  gallery: ReadonlyMap<string, Pic>
  pics: ReadonlyMap<string, Pic>
  notify: (text: string) => void
  openKeys: (provider: ApiProvider, refresh: () => void) => void
  star: (id: string) => Promise<void>
  upload: (files: File[], kind?: Pic['kind'], source?: string, account?: Account) => Promise<Pic[]>
}
// Refresh these labels together with the library after enabling or updating a brand.
export let names: Readonly<Record<Account, string>> = {}
export function loadAccountNames(brands: Brand[], saved: string | null) {
  if (!brands.length) throw Error('暂无可用的创作账号')
  names = Object.fromEntries(brands.map((b) => [b.account, b.label || b.name]))
  return saved && Object.hasOwn(names, saved) ? saved : brands[0].account
}

// Imported accounts have their own libraries. The original studio accounts
// share their gallery and benchmarks; a reference can serve several brands.
export function accountLibrary(db: Library, account: Account) {
  const imported = db.brands.find((b) => b.account === account)?.imported
  const owner = imported ? account : undefined
  const members = new Set(imported ? [account] : db.brands.filter(b => !b.imported).map(b => b.account))
  const benchmarks = db.benchmarks.filter(b => (b.account || undefined) === owner)
  const sources = new Set(benchmarks.map(b => b.url))
  const includes = (pic: Pic) => pic.kind === 'reference'
    ? sources.has(pic.source || '')
    : pic.account ? members.has(pic.account) : !imported
  return { owner, benchmarks, includes }
}
export const kinds = { P: '照片为主', T: '照片加标题', D: '版式设计' }
export const nearest = (p: Pic) => {
  const difference = (ratio: string) => {
    const { width, height } = presetSize(ratio)
    return Math.abs(height / width - p.height / p.width)
  }
  return ratios.slice().sort((a, b) => difference(a) - difference(b))[0]
}
export const initialSlide = (pic?: Pic, ratio = pic ? nearest(pic) : '3:4', size?: Slide['size']): Slide => ({
  pageKey: crypto.randomUUID(),
  imageId: pic?.id ?? '',
  ratio,
  size,
  title: '',
  subtitle: '',
  color: pic ? '#ffffff' : '#161d19',
  fontSize: 84,
  align: 'left',
  x: 6,
  y: 64,
  shade: 0,
  zoom: 1,
  offsetX: 50,
  offsetY: 50,
  brand: '',
  logoId: '',
})
export const err = (e: unknown) => (e instanceof Error ? e.message : '操作失败，请重试')
export async function request<T>(
  url: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const multipart = body instanceof FormData
  const res = await fetch('/api/' + url, {
    method,
    signal,
    headers: body && !multipart ? { 'Content-Type': 'application/json' } : {},
    body: !body ? undefined : multipart ? body : JSON.stringify(body),
  })
  if (!res.ok)
    throw Object.assign(
      Error((await res.json().catch(() => null))?.error || '请求未完成，请重试'),
      { status: res.status },
    )
  return res.json()
}
export async function download(
  project: Project,
  index: number,
  format: string,
  onProgress?: (percent: number) => void,
) {
  const r = await fetch('/api/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, index, format }),
  })
  if (!r.ok) throw Error((await r.json().catch(() => null))?.error || '导出失败')
  const size = Number(r.headers.get('content-length'))
  let file: Blob
  if (
    onProgress &&
    r.body &&
    size > 0 &&
    !r.headers.has('content-encoding') &&
    typeof TransformStream !== 'undefined'
  ) {
    let seen = 0,
      last = -1
    const progress = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength
        const percent = Math.min(100, Math.floor((seen * 100) / size))
        if (percent !== last) onProgress((last = percent))
        controller.enqueue(chunk)
      },
    })
    file = await new Response(r.body.pipeThrough(progress), { headers: r.headers }).blob()
  } else {
    file = await r.blob()
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download =
    (project.title || names[project.account] || '图文').replace(/[<>:"/\\|?*]/g, '-').slice(0, 60) +
    (format === 'zip' ? '' : '-' + String(index + 1).padStart(2, '0')) +
    '.' +
    format
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
