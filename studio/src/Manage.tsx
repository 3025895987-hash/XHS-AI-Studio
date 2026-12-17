import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, Images, Layers, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { type Bench, type Brand, type Ctx, type Pic, accountLibrary, err, names, request } from './lib'
import { type BenchmarkSync, canSync } from './benchmarkSync'
import { rowStatus, SyncStatus } from './SyncStatus'
import { Badge, Empty, Grid, Modal, ModalTitle, Star, Upload } from './ui'
import './manage.css'

type Props = { ctx: Ctx; query: string; open: (pic: Pic) => void }
type ImportRow = Omit<Bench, 'id'>
const hosts: Record<string, string> = {
  'xiaohongshu.com': '小红书',
  'xhslink.com': '小红书',
  'pinterest.com': 'Pinterest',
  'pin.it': 'Pinterest',
  'instagram.com': 'Instagram',
  'behance.net': 'Behance',
  'douyin.com': '抖音',
  'weibo.com': '微博',
  'bilibili.com': '哔哩哔哩',
}

function parseAccount(raw: string, label: string): ImportRow {
  const link = new URL(raw.replace(/[.,;:!?)\]}]+$/, ''))
  if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) throw Error()
  link.hash = ''
  for (const key of [...link.searchParams.keys()]) {
    if (/^utm_/i.test(key)) link.searchParams.delete(key)
  }
  const url = link.href.replace(/\/$/, '')
  const host = link.hostname.replace(/^www\./, '')
  const domain = Object.keys(hosts).find((h) => h === host || host.endsWith('.' + h))
  const platform = domain ? hosts[domain] : host.slice(0, 60)
  const tail = link.pathname.split('/').filter(Boolean).at(-1)
  const given = label
    .trim()
    .replace(/^[@＠]/, '')
    .replace(/\s*在小红书.*$/, '')
    .replace(/[\s,，、;；:：\-|｜>》]+$/, '')
  const name = given || (tail ? platform + ' · ' + tail.slice(0, 40) : platform)
  if (name.length > 180 || url.length > 4096) throw Error()
  return { name, platform, url }
}

function parseAccounts(raw: string, existing: Bench[]) {
  const items: ImportRow[] = []
  const seen = new Set(existing.map((item) => item.url))
  const invalid: number[] = []
  let duplicates = 0
  raw.split(/\r?\n/).forEach((line, index) => {
    const text = line
      .replace(/\\:/g, ':')
      .replace(/[,;](?=https?:\/\/)/gi, ' ')
      .trim()
    if (!text) return
    const links = [...text.matchAll(/https?:\/\/[^\s，。、；！）》」<>]+/gi)]
    if (!links.length) invalid.push(index + 1)
    let start = 0
    for (const link of links) {
      try {
        const row = parseAccount(link[0], text.slice(start, link.index))
        if (seen.has(row.url)) duplicates++
        else {
          items.push(row)
          seen.add(row.url)
        }
      } catch {
        invalid.push(index + 1)
        break
      }
      start = link.index! + link[0].length
    }
  })
  return { items, invalid, duplicates }
}

type ImportProps = { ctx: Ctx; done: (item: Bench) => void; sync: BenchmarkSync }

function ImportPanel({ ctx, done, sync }: ImportProps) {
  const [raw, write] = useState('')
  const [busy, wait] = useState(false)
  const [automatic, check] = useState(true)
  const [error, fail] = useState('')
  const scope = accountLibrary(ctx.db, ctx.account)
  const { items, invalid, duplicates } = parseAccounts(raw, scope.benchmarks)
  const profiles = items.filter(canSync)
  const shouldSync = automatic && profiles.length > 0
  const problem = invalid.length
    ? '请检查第 ' +
      invalid.slice(0, 5).join('、') +
      (invalid.length > 5 ? ' 等' : '') +
      ' 行的名称和链接'
    : items.length > 1000
      ? '一次最多导入 1000 个账号'
      : error

  async function save() {
    wait(true)
    fail('')
    try {
      const { benchmarks } = await request<{ benchmarks: Bench[] }>('benchmarks', 'POST', { items, account: scope.owner })
      ctx.set({ benchmarks })
      const own = accountLibrary({ ...ctx.db, benchmarks }, ctx.account).benchmarks
      const first = own.find((b) => b.url === items[0].url) ?? own[0]
      done(first)
      ctx.notify('已导入 ' + items.length + ' 个对标账号')
      if (shouldSync) {
        const ids = new Map(own.map((b) => [b.url, b.id]))
        sync.start(profiles.flatMap((p) => ids.get(p.url) || []))
      }
    } catch (e) {
      fail(err(e))
    } finally {
      wait(false)
    }
  }

  return (
    <div className="manage-import">
      <p className="hint">每行粘贴一个主页链接，也可以在链接前填写账号名称。</p>
      <textarea
        aria-label="对标账号链接"
        rows={6}
        value={raw}
        disabled={busy}
        onChange={(e) => {
          write(e.target.value)
          fail('')
        }}
        placeholder={'账号名称  https://…\nhttps://…'}
      />
      {(!raw.trim() || profiles.length > 0) && (
        <label className="row manage-auto">
          <input
            type="checkbox"
            checked={automatic}
            disabled={busy}
            onChange={(e) => check(e.target.checked)}
          />
          导入时同步每个小红书账号的前 10 篇图文，跳过视频
        </label>
      )}
      {shouldSync && sync.busy && <p className="hint">已有同步任务，取消勾选可先导入账号。</p>}
      {problem && (
        <p className="manage-error" role="alert">
          {problem}
        </p>
      )}
      <div className="row between manage-import-bar">
        <span className="hint" aria-live="polite">
          {raw.trim() ? '可导入 ' + items.length + ' 个' : '支持小红书分享口令'}
          {duplicates > 0 && '，跳过 ' + duplicates + ' 个重复链接'}
        </span>
        <button
          className="btn primary"
          disabled={busy || !!invalid.length || !items.length || items.length > 1000 || (shouldSync && sync.busy)}
          onClick={save}
        >
          <Plus size={17} />
          {busy ? '正在导入…' : '导入账号'}
        </button>
      </div>
    </div>
  )
}

function SearchPanel({ query }: { query: string }) {
  const [keyword, write] = useState(query.trim())
  const term = encodeURIComponent(keyword.trim())
  const engines = [
    ['小红书', 'https://www.xiaohongshu.com/search_result/?keyword=' + term],
    ['Pinterest', 'https://www.pinterest.com/search/pins/?q=' + term],
    ['必应图片', 'https://www.bing.com/images/search?q=' + term + '&cc=cn'],
  ]
  return (
    <div className="manage-search">
      <label className="row">
        <Search size={17} />
        <input
          aria-label="站外搜索关键词"
          placeholder="输入关键词"
          value={keyword}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      {engines.map(([name, href]) => (
        <a
          className="row between"
          key={name}
          aria-disabled={!term}
          href={term ? href : undefined}
          target="_blank"
          rel="noopener noreferrer"
        >
          {name}
          <ArrowUpRight size={17} />
        </a>
      ))}
    </div>
  )
}

function coversOf(list: Pic[]) {
  const groups = new Map<string, Map<string, Pic>>()
  for (const pic of list) {
    const key = pic.source || ''
    const group = groups.get(key) || new Map<string, Pic>()
    const id = pic.xhs?.noteId || pic.id
    const current = group.get(id)
    if (!current || (pic.xhs && pic.xhs.page < current.xhs!.page)) group.set(id, pic)
    groups.set(key, group)
  }
  return [...groups.values()].flatMap((group) =>
    [...group.values()].sort((a, b) => (a.xhs?.order ?? 0) - (b.xhs?.order ?? 0)),
  )
}

type BenchmarkProps = Props & { sync: BenchmarkSync; clearSearch: () => void }
export function Benchmarks({ ctx, query, open, sync, clearSearch }: BenchmarkProps) {
  const { benchmarks, includes, owner } = accountLibrary(ctx.db, ctx.account)
  const searchTerm = query.trim() || (owner ? names[owner] : '网球')
  const [selected, select] = useState(benchmarks[0]?.id ?? '')
  const [dialog, show] = useState<'import' | 'search' | 'remove'>()
  const [busy, wait] = useState(false)
  const close = () => show(undefined)
  const done = (account: Bench) => {
    clearSearch()
    select(account.id)
    close()
  }
  const profiles = benchmarks.filter(canSync)
  const progress = new Map(sync.job?.rows.map((r) => [r.id, r]))
  const needle = query.normalize('NFKC').toLowerCase().trim()
  const match = (value: string) => value.normalize('NFKC').toLowerCase().includes(needle)
  const refs = ctx.db.assets.filter((pic) => pic.kind === 'reference' && includes(pic))
  const counts = new Map<string, number>()
  const fileMatches = new Set<string>()
  const accountMatches = new Set<string>()
  for (const pic of refs) {
    if (!pic.source) continue
    counts.set(pic.source, (counts.get(pic.source) ?? 0) + 1)
    if (match([pic.name, pic.xhs?.author, pic.xhs?.title].join(' '))) fileMatches.add(pic.source)
  }
  const accounts = benchmarks.filter((item) => {
    if (match([item.name, item.url, item.platform].join(' '))) accountMatches.add(item.url)
    return accountMatches.has(item.url) || fileMatches.has(item.url)
  })
  const active = selected ? (accounts.find((item) => item.id === selected) ?? accounts[0]) : undefined
  const activeRow = active && progress.get(active.id)
  const pending = sync.running && activeRow && ['queued', 'running', 'login'].includes(activeRow.status)
  const list = refs.filter(
    (pic) =>
      (!active || pic.source === active.url) &&
      (!needle ||
        match([pic.name, pic.xhs?.title, pic.xhs?.author, pic.source].join(' ')) ||
        accountMatches.has(pic.source || '')),
  )
  const covers = coversOf(list)
  const notes = covers.filter((p) => p.xhs).length
  const empty = !benchmarks.length && !refs.length

  async function remove(item: Bench) {
    wait(true)
    try {
      const data = await request<{ benchmarks: Bench[] }>('benchmarks/' + item.id, 'DELETE')
      ctx.set(data)
      select(accountLibrary({ ...ctx.db, ...data }, ctx.account).benchmarks[0]?.id ?? '')
      ctx.notify('已移除对标账号')
    } catch (e) {
      ctx.notify(err(e))
    } finally {
      close()
      wait(false)
    }
  }

  async function upload(files: File[], item: Bench) {
    wait(true)
    try {
      await ctx.upload(files, 'reference', item.url)
    } finally {
      wait(false)
    }
  }

  return (
    <section className="manage-page">
      <div className="row between page-heading manage-head">
        <div className="row">
          <h2>对标灵感</h2>
          {!empty && <span className="count">{benchmarks.length} 个账号</span>}
        </div>
        {!empty && (
          <div className="row">
            <button className="btn" onClick={() => show('search')}>
              <Search size={16} />
              站外搜索
            </button>
            {profiles.length > (active && canSync(active) ? 1 : 0) && (
              <button
                className="btn"
                title="同步所有小红书账号的前 10 篇图文"
                disabled={sync.busy}
                onClick={() => sync.start(profiles.map((b) => b.id))}
              >
                <RotateCcw size={16} />
                同步全部
              </button>
            )}
            <button className="btn primary" onClick={() => show('import')}>
              <Plus size={17} />
              导入账号
            </button>
          </div>
        )}
      </div>
      {!empty && <SyncStatus sync={sync} accounts={benchmarks} />}
      {empty ? (
        <div className="manage-start">
          <div>
            <h3>批量导入账号</h3>
            <ImportPanel ctx={ctx} done={done} sync={sync} />
          </div>
          <div>
            <h3>站外搜索</h3>
            <SearchPanel key={query} query={searchTerm} />
          </div>
        </div>
      ) : (
        <div className="manage-split">
          <div className="manage-accounts" role="navigation" aria-label="对标账号">
            <button onClick={() => select('')} aria-pressed={!active}>
              <Images size={17} />
              <strong>全部参考图</strong>
              <span>{refs.length}</span>
            </button>
            {accounts.map((item) => (
              <button
                key={item.id}
                onClick={() => select(item.id)}
                aria-pressed={active?.id === item.id}
                title={item.name}
              >
                <div>
                  <strong>{item.name}</strong>
                  <small>
                    {sync.running && progress.has(item.id)
                      ? rowStatus(progress.get(item.id)!)
                      : item.platform}
                  </small>
                </div>
                <span>{counts.get(item.url) ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="manage-gallery">
            <div className="row between manage-gallery-bar">
              {active ? (
                <>
                  <div className="manage-current">
                    <h3>{active.name}</h3>
                    <a
                      className="row"
                      href={active.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={active.url}
                    >
                      {active.platform}主页
                      <ArrowUpRight size={14} />
                    </a>
                  </div>
                  <div className="row manage-gallery-actions">
                    {canSync(active) && (
                      <button className="btn primary" disabled={sync.busy}
                        title="按主页顺序同步前 10 篇图文，跳过视频"
                        onClick={() => sync.start([active.id])}>
                        <RotateCcw size={16} />
                        同步图文
                      </button>
                    )}
                    <Upload
                      label={busy ? '处理中…' : '添加参考图'}
                      disabled={busy}
                      onPick={(files) => upload(files, active)}
                    />
                    <button
                      className="icon"
                      disabled={busy || (sync.busy && !!activeRow)}
                      aria-label="移除对标账号"
                      title="移除对标账号"
                      onClick={() => show('remove')}
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                </>
              ) : (
                <h3>全部参考图</h3>
              )}
            </div>
            {!!notes && <p className="manage-note-count">{notes} 篇图文，{list.length} 张参考图</p>}
            {covers.length ? (
              <Grid list={covers}>
                {covers.map((pic) => (
                  <article className="card" key={pic.id}>
                    <div className="cover">
                      <button className="hit" aria-label={'查看 ' + (pic.xhs?.title || pic.name)} onClick={() => open(pic)}>
                        <img loading="lazy" alt={pic.xhs?.title || pic.name} src={pic.thumb} />
                      </button>
                      {pic.xhs && pic.xhs.total > 1 && (
                        <span className="total"><Layers size={13} />{pic.xhs.total}</span>
                      )}
                      <Star id={pic.id} ctx={ctx} />
                    </div>
                    <button className="card-title" onClick={() => open(pic)} title={pic.xhs?.title || pic.name}>
                      {pic.xhs?.title || pic.name}
                    </button>
                    {!active && pic.xhs && <div className="byline"><span>{pic.xhs.author}</span></div>}
                  </article>
                ))}
              </Grid>
            ) : pending ? (
              <Empty title={rowStatus(activeRow)}>
                <span className="hint">每篇图文同步后会出现在这里。</span>
              </Empty>
            ) : (
              <Empty title={needle && !active ? '没有匹配的账号或参考图' : '还没有参考图'}>
                <span className="hint">
                  {active
                    ? canSync(active)
                      ? '同步主页前 10 篇图文，或从设备添加参考图。'
                      : '从设备添加图片，收录到这个账号。'
                    : needle
                      ? '换个关键词试试'
                      : '选择一个对标账号添加图片'}
                </span>
              </Empty>
            )}
          </div>
        </div>
      )}
      {dialog === 'import' && (
        <Modal close={close} cls="manage-modal">
          <ModalTitle title="批量导入账号" close={close} />
          <ImportPanel ctx={ctx} done={done} sync={sync} />
        </Modal>
      )}
      {dialog === 'search' && (
        <Modal close={close} cls="manage-modal">
          <ModalTitle title="站外搜索" close={close} />
          <SearchPanel query={searchTerm} />
        </Modal>
      )}
      {dialog === 'remove' && active && (
        <Modal close={close} cls="manage-modal">
          <ModalTitle title="移除对标账号" close={close} />
          <p>确定移除「{active.name}」？已添加的参考图会保留在素材库中。</p>
          <div className="row manage-actions">
            <button className="btn" onClick={close}>
              取消
            </button>
            <button className="btn manage-danger" disabled={busy} onClick={() => remove(active)}>
              确认移除
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}

const validColor = (color: string) => /^#[0-9a-f]{6}$/i.test(color)

export function Brands({ ctx, open }: Props) {
  const { brands } = ctx.db
  const [draft, edit] = useState(() => brands.find((item) => item.account === ctx.account)!)
  const [operation, run] = useState<'save' | 'reset' | 'upload'>()
  const [resetting, reset] = useState(false)
  const original = brands.find((item) => item.account === draft.account)!
  const changed = JSON.stringify(draft) !== JSON.stringify(original)
  const logo = ctx.pics.get(draft.logoId)
  const valid = draft.colors.every(validColor) && draft.name.trim()
  const busy = !!operation
  const patch = (data: Partial<Brand>) => edit((old) => ({ ...old, ...data }))
  const canLeave = () => !busy && (!changed || window.confirm('品牌设置尚未保存，确定放弃修改？'))

  useEffect(() => {
    if (!changed && !busy) return
    const guard = (event: Event) => {
      if (!canLeave()) event.preventDefault()
    }
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('studio:leave', guard)
    window.addEventListener('beforeunload', unload)
    return () => {
      window.removeEventListener('studio:leave', guard)
      window.removeEventListener('beforeunload', unload)
    }
  }, [changed, busy])

  async function update(method: 'PUT' | 'DELETE') {
    const restoring = method === 'DELETE'
    run(restoring ? 'reset' : 'save')
    try {
      const data = await request<{ brands: Brand[] }>(
        'brands/' + draft.account,
        method,
        restoring ? undefined : draft,
      )
      ctx.set(data)
      edit(data.brands.find((item) => item.account === draft.account)!)
      ctx.notify(restoring ? '已恢复默认设置' : '已保存品牌设置')
    } catch (e) {
      ctx.notify(err(e))
    } finally {
      run(undefined)
      reset(false)
    }
  }

  async function upload(files: File[]) {
    run('upload')
    try {
      const [pic] = await ctx.upload(files, 'logo', '', draft.account)
      if (pic) patch({ logoId: pic.id })
    } finally {
      run(undefined)
    }
  }

  function recolor(index: number, value: string) {
    patch({ colors: draft.colors.map((color, i) => (i === index ? value : color)) })
  }

  return (
    <section className="manage-page">
      <div className="row between page-heading manage-head">
        <div className="row">
          <h2>品牌设置</h2>
          {changed && <span className="hint">未保存</span>}
        </div>
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => reset(true)}>
            <RotateCcw size={16} />
            恢复默认
          </button>
          <button
            className="btn primary"
            disabled={busy || !changed || !valid}
            onClick={() => update('PUT')}
          >
            <Check size={17} />
            {operation === 'save' ? '保存中…' : '保存设置'}
          </button>
        </div>
      </div>
      <div className="manage-tabs row" aria-label="品牌账号">
        {brands.map((item) => (
          <button
            className="row"
            key={item.account}
            aria-pressed={draft.account === item.account}
            disabled={busy}
            onClick={() => {
              if (draft.account !== item.account && canLeave()) edit(item)
            }}
          >
            <Badge account={item.account} />
            {names[item.account]}
          </button>
        ))}
      </div>
      <fieldset className="manage-settings" disabled={busy}>
        <div className="manage-identity">
          <div className="manage-stack">
            <label className="manage-label">
              品牌名称
              <input
                aria-label="品牌名称"
                value={draft.name}
                maxLength={120}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <div className="manage-stack">
              <h3>品牌标志</h3>
              <div className="row manage-logo">
                {logo && (
                  <button
                    aria-label="查看品牌标志"
                    className="manage-logo-preview"
                    onClick={() => open(logo)}
                  >
                    <img alt={draft.name} src={logo.thumb} />
                  </button>
                )}
                <div>
                  <div className="row">
                    <Upload
                      multi={false}
                      onPick={upload}
                      disabled={busy}
                      label={operation === 'upload' ? '上传中…' : logo ? '更换标志' : '上传标志'}
                    />
                    {logo && (
                      <button
                        className="icon"
                        title="移除标志"
                        aria-label="移除标志"
                        onClick={() => patch({ logoId: '' })}
                      >
                        <Trash2 size={17} />
                      </button>
                    )}
                  </div>
                  <p className="hint">建议使用透明背景 PNG</p>
                </div>
              </div>
            </div>
          </div>
          <div className="manage-palette">
            <div className="row between">
              <h3>品牌色</h3>
              <button
                className="row link"
                disabled={draft.colors.length >= 24}
                onClick={() => patch({ colors: [...draft.colors, '#12644a'] })}
              >
                <Plus size={15} />
                添加颜色
              </button>
            </div>
            <div className="manage-colors">
              {draft.colors.map((color, index) => (
                <div className="manage-color" key={index}>
                  <label
                    className="manage-swatch"
                    style={{ backgroundColor: validColor(color) ? color : '#eeeeee' }}
                  >
                    <input
                      type="color"
                      aria-label={'选择颜色 ' + (index + 1)}
                      value={validColor(color) ? color : '#eeeeee'}
                      onChange={(e) => recolor(index, e.target.value)}
                    />
                  </label>
                  <div className="row">
                    <input
                      aria-label={'品牌色 ' + (index + 1)}
                      aria-invalid={!validColor(color)}
                      value={color}
                      spellCheck={false}
                      maxLength={7}
                      onChange={(e) => recolor(index, e.target.value)}
                      onBlur={() => {
                        if (/^[0-9a-f]{6}$/i.test(color)) recolor(index, '#' + color)
                      }}
                    />
                    {draft.colors.length > 1 && (
                      <button
                        className="icon"
                        title="删除颜色"
                        aria-label={'删除颜色 ' + (index + 1)}
                        onClick={() => patch({ colors: draft.colors.filter((_, i) => i !== index) })}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {!draft.colors.every(validColor) && (
              <p className="manage-error" role="alert">
                请输入六位色值，例如 #12644A
              </p>
            )}
          </div>
        </div>
        <label className="manage-label manage-rules">
          <span className="row between">
            配文范例<span className="hint">{draft.copySamples?.length ?? 0} / 4000</span>
          </span>
          <textarea
            aria-label="配文范例"
            rows={5}
            placeholder="选填，粘贴本账号或对标账号的标题和配文。多篇之间空一行。"
            maxLength={4000}
            value={draft.copySamples ?? ''}
            onChange={(e) => patch({ copySamples: e.target.value })}
          />
        </label>
        <label className="manage-label manage-rules">
          <span className="row between">
            设计规则<span className="hint">{draft.rules.length} / 20000</span>
          </span>
          <textarea
            aria-label="设计规则"
            rows={8}
            placeholder="记录封面构图、标题排版和配色规范"
            maxLength={20000}
            value={draft.rules}
            onChange={(e) => patch({ rules: e.target.value })}
          />
        </label>
      </fieldset>
      {resetting && (
        <Modal close={() => reset(false)} cls="manage-modal">
          <ModalTitle title="恢复默认设置" close={() => reset(false)} />
            <p>「{original.name}」的名称、标志、配色、配文范例和设计规则将恢复默认，已有作品保持不变。</p>
          <div className="row manage-actions">
            <button className="btn" onClick={() => reset(false)}>
              取消
            </button>
            <button className="btn primary" disabled={busy} onClick={() => update('DELETE')}>
              确认恢复
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
