import { useState } from 'react'
import { Check, X } from 'lucide-react'
import type { Bench } from './lib'
import type { BenchmarkSync, SyncRow } from './benchmarkSync'

const states = {
  queued: '等待同步',
  running: '正在同步',
  login: '等待扫码',
  done: '已同步',
  failed: '同步失败',
  stopped: '已停止',
}

export function rowStatus(row: SyncRow) {
  return row.status === 'running' && row.stage ? row.stage : states[row.status]
}

export function SyncStatus({ sync, accounts }: { sync: BenchmarkSync; accounts: Bench[] }) {
  const [hidden, hide] = useState('')
  const { job, running, pending } = sync
  const valid = new Set(accounts.map((b) => b.id))
  const rows = job?.rows.filter((r) => valid.has(r.id)) || []
  if (sync.connection || sync.error) {
    return (
      <div className="sync-panel sync-warning row between" role="alert">
        <span>{sync.connection || sync.error}</span>
        <button className="link" onClick={sync.retry}>重新查询进度</button>
      </div>
    )
  }
  if (pending === 'start') return <p className="sync-panel" role="status">正在准备同步…</p>
  if (!job || hidden === job.id || !rows.length) return null

  const current = rows.find((r) => r.status === 'login' || r.status === 'running')
  const failed = rows.filter((r) => r.status === 'failed')
  const retry = rows.filter((r) => r.status !== 'done')
  const login = retry.some((r) => r.needsLogin)
  const done = rows.filter((r) => r.status === 'done').length
  const count = (key: 'notes' | 'images' | 'videos' | 'added') =>
    rows.reduce((n, r) => n + r[key], 0)
  const heading = running
    ? current
      ? current.name + '　' + rowStatus(current)
      : '等待同步'
    : job.status === 'stopped'
      ? '已停止同步'
      : failed.length
        ? rows.length > 1 ? failed.length + ' 个账号未同步完成' : '同步未完成'
        : '同步完成'
  const waiting = current?.status === 'login'
  const details = waiting
    ? '请在新打开的小红书窗口扫码登录，登录后会继续同步。'
    : !running && failed.length
      ? failed[0].error || failed[0].stage || '请检查账号主页后重试。'
      : ''
  return (
    <section className={'sync-panel' + (failed.length && !running ? ' sync-warning' : '')}
      aria-label="小红书同步进度">
      <div className="row between">
        <div className="sync-readout" role="status">
          <strong className="row">
            {!running && !retry.length && <Check size={17} />}
            {heading}
          </strong>
          <div className="sync-stats row">
            {rows.length > 1 && <span>完成 {done}/{rows.length} 个账号</span>}
            <span>{count('notes')}{running && rows.length === 1 ? ' / 10' : ''} 篇图文</span>
            <span>{count('images')} 张图片</span>
            {!running && count('images') > 0 && <span>新增 {count('added')} 张</span>}
            {count('videos') > 0 && <span>已跳过 {count('videos')} 条视频</span>}
          </div>
          {details && <p>{details}</p>}
        </div>
        {running ? (
          <button className="btn" disabled={!!pending} onClick={sync.stop}>
            {pending === 'stop' ? '正在停止…' : '停止同步'}
          </button>
        ) : (
          <div className="row">
            {!!retry.length && (
              <button className="btn primary" onClick={() => sync.start(retry.map((r) => r.id), login)}>
                {login ? '登录小红书并重试' : job.status === 'stopped' ? '继续同步' : '重新同步'}
              </button>
            )}
            <button className="icon" aria-label="收起同步结果" onClick={() => hide(job.id)}>
              <X />
            </button>
          </div>
        )}
      </div>
      {running && (
        <progress max={rows.length * 10} aria-label="图文同步进度"
          value={rows.reduce((n, r) => n + (r.status === 'done' || r.status === 'failed' ? 10 : r.notes), 0)} />
      )}
      {rows.length > 1 && (
        <details>
          <summary>各账号进度</summary>
          {rows.map((r) => (
            <div className="sync-detail row" key={r.id}>
              <b>{r.name}</b>
              <span>{r.error || rowStatus(r)}</span>
              <span>{r.notes} 篇图文，{r.images} 张图片，跳过 {r.videos} 条视频</span>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
