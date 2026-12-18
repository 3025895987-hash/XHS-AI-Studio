import {
  imageProviders, initialSlide, request, type Generation, type GeneratedDraft, type ImageProvider,
  type Library, type NoteCopy, type Pic, type Poster, type Project, type Slide,
} from './lib'
import type { Reference } from './References'

export type Connection = Record<ImageProvider, boolean> & { message: string }
type Job = {
  id: string
  status: 'running' | 'done' | 'failed'
  stage: string
  asset?: Pic
  record?: Generation
  copy?: NoteCopy | null
  poster?: Poster | null
  ratio?: string
  size?: Slide['size']
  error?: string
  warning?: string
}
const pendingKey = 'union-codex-job'

export const pendingJob = () => sessionStorage.getItem(pendingKey)

// A status request can be retried safely. Never repeat a generation request.
export async function waitForImage(id: string, progress: (stage: string) => void) {
  let failures = 0
  for (;;) {
    await new Promise((resolve) => window.setTimeout(resolve, 1500))
    let job: Job
    try {
      job = await request<Job>(
        'generate/' + encodeURIComponent(id),
        'GET',
        undefined,
        AbortSignal.timeout(8000),
      )
      failures = 0
    } catch (error) {
      if (
        error instanceof Error &&
        'status' in error &&
        (error.status === 404 || error.status === 410)
      ) {
        if (pendingJob() === id) sessionStorage.removeItem(pendingKey)
        throw Error('进度已过期，请到「我的作品」查看生成记录。')
      }
      if (++failures >= 5) throw Error('暂时无法获取进度，请检查工作台连接。')
      progress('连接中断，正在重新获取进度…')
      continue
    }
    if (job.status === 'running') {
      progress(job.stage || '正在生成底图…')
      continue
    }
    if (pendingJob() === id) sessionStorage.removeItem(pendingKey)
    if (job.status !== 'done' || !job.asset) throw Error(job.error || '底图生成失败，请重试。')
    return { asset: job.asset, warning: job.warning, record: job.record, copy: job.copy, ratio: job.ratio, size: job.size, poster: job.poster }
  }
}

// Earlier releases only archived the bitmap. Reuse real saved layers when available.
export function withLegacyGenerations(data: Library) {
  const records = [...(data.generations ?? [])]
  const indexed = new Set(records.map(r => r.id))
  for (const pic of data.assets) {
    if (pic.kind !== 'generated' || !pic.account || indexed.has(pic.id)) continue
    const saved = data.projects.find(p => p.account === pic.account && p.pages.some(s => s.imageId === pic.id))
    const at = saved ? saved.pages.findIndex(s => s.imageId === pic.id) : 0
    const original = saved?.pages[at] ?? initialSlide(pic)
    const pageKey = saved ? saved.pages[at].pageKey ?? saved.id + '_' + at : pic.id
    const slide = { ...original, pageKey }
    const project: Project = {
      account: pic.account, title: saved?.title || pic.name, status: 'draft',
      noteTitle: saved?.noteTitle ?? '', caption: saved?.caption ?? '',
      prompt: saved?.prompt ?? pic.generation?.prompt ?? '', originalPrompt: saved?.originalPrompt,
      pages: saved ? saved.pages.map((s,i) => i === at ? slide : s) : [slide],
    }
    records.push({ id: pic.id, at, account: pic.account, slide, version: 0, title: project.title,
      createdAt: saved?.updatedAt ?? '', legacy: { source: saved ? '已保存稿' : '历史底图', project } })
  }
  return { ...data, generations: records }
}

export const versionName = (record: Generation) => record.legacy?.source ?? '第 ' + record.version + ' 版'

export function imageSource(pic?: Pic) {
  const provider = pic?.generation?.provider
  return provider && imageProviders[provider]?.label
}

export async function readGeneration(data: Library, id: string): Promise<GeneratedDraft> {
  const record = data.generations.find(r => r.id === id)
  if (record?.legacy) return { record, project: record.legacy.project }
  return request<GeneratedDraft>('generations/' + encodeURIComponent(id))
}

export async function submitImage(
  draft: Project,
  at: number,
  references: Reference[],
  mode: 'background' | 'poster',
  provider: ImageProvider,
) {
  const { account, prompt } = draft
  const slide = draft.pages[at]
  const { ratio, x, y, align, fontSize, title, subtitle } = slide
  const { id } = await request<{ id: string }>('generate', 'POST', {
    provider,
    draft,
    at,
    account,
    prompt,
    references,
    mode,
    ratio,
    size: slide.size,
    layout: { x, y, align, fontSize, title, subtitle },
  })
  sessionStorage.setItem(pendingKey, id)
  return id
}
