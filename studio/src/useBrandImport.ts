import { useEffect, useState } from 'react'
import { apiDefault } from './api-default'
import { useOpenAIKey } from './OpenAIKey'
import { err, request } from './lib'

export type Summary = {
  account: string
  name: string
  industry: string
  positioning: string
  visualStyle: string
  copyStyle: string
  colors: string[]
  notes: number
  images: number
  updatedAt: string
  cover?: string
}
type Job = {
  id: string
  provider?: 'codex' | 'openai'
  status: 'running' | 'done' | 'failed' | 'stopped' | 'activated'
  stage: string
  notes: number
  images: number
  error?: string
  needsLogin?: boolean
  result?: Summary
}
type Action = 'start' | 'stop' | 'enable'
const endpoint = 'brand-import'
const resumeKey = 'studio-pending-brand'

// Resume only the job started in this tab.
export function useBrandImport() {
  const [ticket, track] = useState(() => sessionStorage.getItem(resumeKey))
  const [viaApi, setViaApi] = useState(apiDefault)
  const keyCheck = useOpenAIKey(viaApi && !ticket)
  const [job, update] = useState<Job>()
  const [pending, wait] = useState<Action>()
  const [error, report] = useState('')
  const [offline, disconnect] = useState(false)
  const [revision, refresh] = useState(0)

  function remember(next?: Job) {
    const id = next && ['running', 'done'].includes(next.status) ? next.id : null
    if (id) sessionStorage.setItem(resumeKey, id)
    else sessionStorage.removeItem(resumeKey)
    track(id)
    if (next) setViaApi(next.provider === 'openai')
    update(next)
    disconnect(false)
  }

  useEffect(() => {
    if (!ticket || pending || (job && job.status !== 'running')) return
    let closed = false
    let timer: number
    async function read() {
      try {
        const { job: current } = await request<{job: Job | null}>(
          endpoint + '/jobs/' + encodeURIComponent(ticket!), 'GET', undefined, AbortSignal.timeout(8000),
        )
        if (closed) return
        remember(current?.status === 'activated' ? undefined : current ?? undefined)
        if (!current) report('导入任务已结束，请重新导入。')
        if (current?.status === 'running') timer = window.setTimeout(read, 850)
      } catch {
        if (!closed) disconnect(true)
      }
    }
    void read()
    return () => {
      closed = true
      window.clearTimeout(timer)
    }
  }, [ticket, pending, revision, job?.status])

  async function run(action: Action, task: () => Promise<void>) {
    if (pending) return
    wait(action)
    report('')
    try {
      await task()
    } catch (e) {
      if (action === 'start' && viaApi && e instanceof Error && 'status' in e && e.status === 503)
        keyCheck.recheck()
      else report(err(e))
    } finally {
      wait(undefined)
    }
  }

  function start(input: string, login: boolean) {
    if (!keyCheck.ready) return
    void run('start', async () => {
      const { job: next } = await request<{job: Job}>(endpoint, 'POST', {
        input, login, ...(viaApi && { provider: 'openai' }),
      })
      remember(next)
    })
  }

  return {
    job, pending, error, offline, viaApi, keyCheck, resuming: !!ticket && !job,
    setViaApi: (enabled: boolean) => {
      report('')
      if (!job?.needsLogin) remember()
      setViaApi(enabled)
    },
    reconnect: () => refresh(n => n + 1),
    reset: () => { remember(); report('') },
    start,
    stop: () => job && run('stop', async () => {
      const result = await request<{job: Job}>(endpoint + '/stop', 'POST', {id: job.id})
      remember(result.job)
    }),
    activate: (done: (account: string) => Promise<void>) => job && run('enable', async () => {
      const { account } = await request<{account: string}>(endpoint + '/activate', 'POST', {id: job.id})
      await done(account)
      sessionStorage.removeItem(resumeKey)
    }),
  }
}
