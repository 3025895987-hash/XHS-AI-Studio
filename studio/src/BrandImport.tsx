import { useState } from 'react'
import { ArrowRight, ArrowLeft, LoaderCircle, Sparkles } from 'lucide-react'
import { type Ctx } from './lib'
import { Modal, ModalTitle } from './ui'
import { type Summary, useBrandImport } from './useBrandImport'
import { OpenAIKeyStatus } from './OpenAIKey'
import './brand-import.css'

type Props = {
  ctx: Ctx
  close: () => void
  refreshBrands: (account: string) => Promise<void>
}

function BrandSummary({ result }: { result: Summary }) {
  const updated = new Date(result.updatedAt).toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  return (
    <section className="brand-profile">
      <div className="row brand-identity">
        {result.cover && <img src={result.cover} alt="" />}
        <div>
          <div className="brand-industry">{result.industry}</div>
          <h3>{result.name}</h3>
          <p>{result.notes} 篇图文 · {result.images} 张图片</p>
          <div className="brand-swatches" aria-label="品牌配色">
            {result.colors.map(color => (
              <span key={color} title={color} aria-label={color} style={{backgroundColor: color}} />
            ))}
          </div>
        </div>
      </div>
      <dl>
        <dt>品牌定位</dt><dd>{result.positioning}</dd>
        <dt>视觉风格</dt><dd>{result.visualStyle}</dd>
        <dt>文案风格</dt><dd>{result.copyStyle}</dd>
      </dl>
      <p className="brand-time">档案更新于 <time dateTime={result.updatedAt}>{updated}</time></p>
    </section>
  )
}

export function BrandImport({ ctx, close, refreshBrands }: Props) {
  const service = useBrandImport()
  const { job, pending, error, offline, resuming } = service
  const [input, write] = useState('')
  const busy = !!pending
  const ready = job?.status === 'done' && job.result
  const running = job?.status === 'running'
  const title = ready ? '品牌档案' : running ? '正在导入品牌' : '新增品牌'
  const active = ready && ctx.db.brands.some(b => b.account === ready.account)
  const cancel = () => {
    if (busy) return
    if (!running && !resuming) service.reset()
    close()
  }
  return (
    <Modal cls="brand-import" close={cancel}>
      <ModalTitle title={title} close={cancel} disabled={busy} />
      {error && <p className="brand-issue" role="alert">{error}</p>}
      {offline && (
        <div className="brand-issue row between">
          暂时无法获取导入进度
          <button className="link" onClick={service.reconnect}>重新连接</button>
        </div>
      )}
      {resuming ? (
        !offline && <p role="status">正在查看导入进度…</p>
      ) : ready ? (
        <>
          <BrandSummary result={ready} />
          <div className="row brand-actions">
            <button className="link row" disabled={busy} onClick={service.reset}><ArrowLeft size={15} />返回</button>
            <button className="btn primary" disabled={busy || offline} onClick={() => service.activate(async account => {
              await refreshBrands(account)
              close()
            })}>
              <Sparkles size={17} />{busy ? '正在切换…' : active ? '更新并进入创作台' : '启用并进入创作台'}
            </button>
          </div>
        </>
      ) : running ? (
        <>
          <div className="brand-stage" role="status">
            <strong className="row"><LoaderCircle size={18} className="ai-spin" />{job.stage}</strong>
            <progress aria-label="图文导入进度" max={10} value={job.notes < 10 ? job.notes : undefined} />
            <div className="row between"><span>已整理 {job.notes} 篇图文</span><span>{job.images} 张图片</span></div>
          </div>
          <div className="row brand-actions">
            <button className="btn" disabled={busy} onClick={service.stop}>
              {pending === 'stop' ? '正在停止…' : '停止导入'}
            </button>
            <button className="link" disabled={busy} onClick={close}>稍后查看</button>
          </div>
        </>
      ) : (
        <form onSubmit={event => {
          event.preventDefault()
          if (input.trim()) service.start(input.trim(), !!job?.needsLogin)
        }}>
          {!error && job?.status === 'failed' && <p className="brand-issue" role="alert">
            {job.error || '导入未完成，请重新尝试。'}
          </p>}
          {job?.status === 'stopped' && <p className="hint" role="status">导入已停止</p>}
          <label className="brand-input">
            小红书主页链接或分享口令
            <textarea rows={3} value={input} maxLength={5000} disabled={busy} autoFocus
              placeholder="粘贴品牌的小红书主页链接或完整分享口令"
              onChange={event => {
                write(event.target.value)
                if (!job?.needsLogin && (job || error)) service.reset()
              }} />
          </label>
          <p className="hint">从主页前 10 篇可见图文中提炼品牌定位、视觉和文案风格，跳过视频。</p>
          <label className="brand-api">
            <input type="checkbox" disabled={busy} checked={service.viaApi}
              aria-describedby="brand-analysis-cost" onChange={event => service.setViaApi(event.target.checked)} />
            使用 OpenAI API 分析
          </label>
          <p className="hint" id="brand-analysis-cost">
            {service.viaApi ? '账号名、笔记文字和缩略图将发送给 OpenAI，按用量计费。' : '使用 Codex 分析，消耗当前账号的额度。'}
          </p>
          <OpenAIKeyStatus check={service.keyCheck} open={ctx.openKeys} disabled={busy}
            clear={() => service.setViaApi(true)} />
          <div className="row brand-actions">
            <button className="btn primary" type="submit" disabled={busy || !service.keyCheck.ready || !input.trim()}>
              {pending === 'start' ? '正在导入…' : job?.needsLogin ? '登录小红书并重试'
                : job?.status === 'failed' ? '重新导入' : '导入品牌'}
              <ArrowRight size={16} />
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
