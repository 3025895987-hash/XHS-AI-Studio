import { useEffect, useRef, useState } from 'react'
import { type Bench, type Pic, err, request } from './lib'

export type SyncRow = {
  id: string
  name: string
  status: 'queued' | 'running' | 'login' | 'done' | 'failed' | 'stopped'
  stage: string
  notes: number
  images: number
  videos: number
  added: number
  error?: string
  needsLogin?: boolean
}
type SyncJob = { id: string; status: 'running' | 'done' | 'stopped'; rows: SyncRow[] }
type Response = { job: SyncJob | null }
export type BenchmarkSync = ReturnType<typeof useBenchmarkSync>

export function canSync(item: Pick<Bench, 'url'>) {
  let url: URL
  try {
    url = new URL(item.url)
  } catch {
    return false
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return false
  return (
    (/^(www\.)?xiaohongshu\.com$/i.test(url.hostname) &&
      /^\/user\/profile\/[a-f0-9]{24}\/?$/i.test(url.pathname)) ||
    (/^(www\.)?xhslink\.com$/i.test(url.hostname) &&
      /^\/(?:[a-z]\/)?[a-z0-9]+\/?$/i.test(url.pathname))
  )
}

// The server owns the queue. Returning to the app resumes progress without submitting work twice.
export function useBenchmarkSync(ready: boolean, merge: (pics: Pic[]) => void) {
  const [job, setJob] = useState<SyncJob | null>(null)
  const [pending, submit] = useState<'start' | 'stop'>()
  const [error, report] = useState('')
  const [connection, warn] = useState('')
  const [revision, refresh] = useState(0)
  const read = useRef('')
  const running = job?.status === 'running'

  useEffect(() => {
    if (!ready || pending) return
    let closed = false
    let timer: number
    let failures = 0
    async function poll() {
      try {
        const { job: current } = await request<Response>(
          'benchmarks/sync', 'GET', undefined, AbortSignal.timeout(8000),
        )
        if (closed) return
        setJob(current)
        if (current) {
          const key = [current.id, current.status, ...current.rows.map((r) => r.added)].join('/')
          if (read.current !== key) {
            const { assets } = await request<{ assets: Pic[] }>(
              'benchmarks/references', 'GET', undefined, AbortSignal.timeout(15000),
            )
            if (closed) return
            merge(assets)
            read.current = key
          }
        }
        warn('')
        failures = 0
        if (current?.status === 'running') timer = window.setTimeout(poll, 1100)
      } catch {
        if (closed) return
        if (++failures < 4) timer = window.setTimeout(poll, 2000)
        else warn('暂时无法获取同步进度')
      }
    }
    void poll()
    return () => {
      closed = true
      window.clearTimeout(timer)
    }
  }, [ready, pending, revision, merge])

  async function change(action: 'start' | 'stop', body: unknown) {
    if (pending) return
    submit(action)
    report('')
    warn('')
    try {
      const url = action === 'start' ? 'benchmarks/sync' : 'benchmarks/sync/stop'
      const result = await request<Response>(url, 'POST', body, AbortSignal.timeout(15000))
      setJob(result.job)
    } catch (e) {
      report(err(e))
    } finally {
      submit(undefined)
      refresh((n) => n + 1)
    }
  }

  return {
    job,
    running,
    pending,
    busy: running || !!pending,
    error,
    connection,
    retry: () => {
      warn('')
      report('')
      refresh((n) => n + 1)
    },
    start: (ids: string[], login = false) => {
      if (!running && ids.length) void change('start', { ids, login })
    },
    stop: () => running && void change('stop', { id: job.id }),
  }
}
