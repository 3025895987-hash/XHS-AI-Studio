import { useEffect, useRef, useState } from 'react'
import { KeyRound, LockKeyhole, Plus, Trash2 } from 'lucide-react'
import { imageProviders, type ApiProvider } from './lib'
import { Modal, ModalTitle } from './ui'
import './api-keys.css'

const platforms = ['openai', 'minimax', 'seedream'] as const
const mask = '************'
const names = { openai: 'OpenAI', minimax: 'MiniMax', seedream: 'Seedream' }
const usage = {
  openai: '品牌分析、图文生成和配文',
  minimax: 'MiniMax H3 Image 底图生成',
  seedream: '火山方舟 Seedream 底图生成',
}
type KeyInfo = { source: 'none' | 'external' | 'workspace'; fallback: boolean; unavailable?: boolean }
type KeyState = Record<ApiProvider, KeyInfo>

function hasKey(info?: KeyInfo) {
  return !!info && info.source !== 'none' && !info.unavailable
}

// Never show arbitrary server text, even if a proxy echoes the request body.
class KeyRequestError extends Error {}
async function keysRequest(provider?: ApiProvider, body?: { key: string } | Record<string, never>) {
  const response = await fetch(provider ? '/api/keys/' + provider : '/api/keys', {
    method: !provider ? 'GET' : body?.key ? 'PUT' : 'DELETE',
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) {
    if (body?.key && [400, 413, 422].includes(response.status))
      throw new KeyRequestError('密钥格式不正确，请确认平台并重新粘贴完整密钥。')
    if (response.status === 403) throw new KeyRequestError('请在运行工作台的电脑上管理密钥。')
    if (response.status === 409) throw new KeyRequestError('请等当前任务结束后重试。如密钥已变更，请重新打开设置。')
    throw new KeyRequestError('无法更新密钥状态，请检查工作台连接后重试。')
  }
  const data = await response.json()
  const state = {} as KeyState
  for (const name of platforms) {
    const item = data?.[name]
    if (!item || !['none', 'external', 'workspace'].includes(item.source))
      throw new KeyRequestError('无法确认密钥状态，请重新检测。')
    state[name] = {
      source: item.source, fallback: item.fallback === true, unavailable: item.unavailable === true,
    }
  }
  return state
}

const problem = (e: unknown) => e instanceof KeyRequestError
  ? e.message : '未能确认密钥状态，请检查工作台连接后重新检测。'

function KeyList({ data, edit, remove }: {
  data: KeyState
  edit: (provider: ApiProvider) => void
  remove: (provider: ApiProvider) => void
}) {
  const records = platforms.filter(id => data[id].source !== 'none')
  const missing = platforms.find(id => data[id].source === 'none')
  const count = records.filter(id => hasKey(data[id])).length
  return (
    <>
      <div className="key-summary row between">
        <b>已配置 {count} 条</b>
        {missing && <button className="btn primary" onClick={() => edit(missing)}>
          <Plus size={16} />添加密钥
        </button>}
      </div>
      {records.length ? (
        <ul className="key-records" aria-label="密钥列表">
          {records.map(id => {
            const item = data[id]
            const local = item.source === 'workspace'
            return (
              <li key={id} className="key-record">
                <span className="key-icon"><KeyRound size={18} /></span>
                <div className="key-details">
                  <div className="row">
                    <b>{names[id]}</b>
                    <span className="key-origin">{local ? '工作台保存' : '本机配置'}</span>
                  </div>
                  {hasKey(item)
                    ? <span className="key-mask" aria-label="密钥已隐藏">{mask}</span>
                    : <span className="key-unavailable">需重新配置</span>}
                  <small>{usage[id]}</small>
                </div>
                <div className="row key-tools">
                  <button className="link" aria-label={'更换 ' + names[id] + ' 密钥'}
                    onClick={() => edit(id)}>更换</button>
                  {local && <button className="icon key-delete" aria-label={'删除 ' + names[id] + ' 密钥'}
                    title="删除密钥" onClick={() => remove(id)}><Trash2 size={16} /></button>}
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="key-empty">
          <KeyRound size={24} />
          <b>还没有添加密钥</b>
          <span>添加 OpenAI 密钥后，即可分析品牌、生成图文和写配文。</span>
        </div>
      )}
    </>
  )
}

export function ApiKeys({ initial, fromTask, close }: {
  initial: ApiProvider
  fromTask: boolean
  close: () => void
}) {
  const [provider, select] = useState(initial)
  const [editing, setEditing] = useState(fromTask)
  const [data, update] = useState<KeyState>()
  const [revision, retry] = useState(0)
  const [busy, wait] = useState(false)
  const [confirming, confirm] = useState(false)
  const [error, fail] = useState('')
  const [notice, notify] = useState('')
  const [filled, setFilled] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const current = data?.[provider]
  const saved = current?.source === 'workspace'
  const configured = current && current.source !== 'none'
  const name = names[provider]
  const choices = fromTask ? [initial] : platforms.filter(id => data?.[id].source === 'none')

  useEffect(() => {
    let active = true
    keysRequest()
      .then(state => { if (active) update(state) })
      .catch(e => { if (active) fail(problem(e)) })
    return () => { active = false }
  }, [revision])

  function resetInput() {
    if (field.current) field.current.value = ''
    setFilled(false)
    fail('')
    notify('')
  }
  function dismiss() {
    if (busy) return
    resetInput()
    if (confirming) return confirm(false)
    close()
  }
  function openRecord(id: ApiProvider, removing = false) {
    resetInput()
    select(id)
    setEditing(!removing)
    confirm(removing)
  }
  function cancelEdit() {
    resetInput()
    if (fromTask) close()
    else setEditing(false)
  }
  async function change(removing: boolean) {
    if (busy || !current || (removing && (!saved || !confirming))) return
    const key = field.current?.value.trim()
    if (!removing && !key) return
    wait(true)
    resetInput()
    try {
      const next = await keysRequest(provider, removing ? {} : { key: key! })
      update(next)
      confirm(false)
      if (fromTask) return close()
      setEditing(false)
      notify(removing
        ? next[provider].source === 'external' ? '已删除工作台密钥，恢复使用本机原有配置。' : '已删除 ' + name + ' 密钥。'
        : '已保存 ' + name + ' 密钥。')
    } catch (e) {
      fail(problem(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal cls="api-keys-dialog" close={dismiss}>
      <ModalTitle title={!editing || confirming || !current ? 'API 密钥'
        : configured ? '更换密钥' : '添加密钥'} close={dismiss} disabled={busy} />
      <p className="key-intro">所有品牌共用密钥。请在可信电脑上配置。</p>
      {!current && !error && <p role="status">正在检测本机配置…</p>}
      {current && (confirming ? (
        <section className="key-remove">
          <h3>删除 {name} 密钥？</h3>
          <p>{current.fallback
            ? '删除后，所有品牌将恢复使用本机原有的 ' + name + ' 密钥。'
            : '删除后，所有品牌都需要重新配置密钥才能使用 ' + name + '。'}</p>
        </section>
      ) : !editing && data ? (
        <KeyList data={data} edit={id => openRecord(id)} remove={id => openRecord(id, true)} />
      ) : (
        <>
          {!configured && (
            <div className="key-platforms" role="group" aria-label="密钥平台">
              {choices.map(id => (
                <button key={id} className="key-provider" aria-label={names[id]} aria-pressed={provider === id}
                  disabled={busy} onClick={() => { if (provider !== id) openRecord(id) }}>
                  {names[id]}
                </button>
              ))}
            </div>
          )}
          <div className="key-heading row between">
            <label htmlFor="provider-key">{name} 密钥</label>
            <span>{usage[provider]}</span>
          </div>
          <div className="key-field">
            <LockKeyhole size={16} />
            <input ref={field} id="provider-key" type="password" aria-label="API 密钥"
              aria-describedby={configured ? 'key-source' : undefined} data-configured={hasKey(current)}
              autoComplete="off" spellCheck={false} autoCapitalize="none" disabled={busy}
              placeholder={hasKey(current) ? mask : '粘贴 ' + imageProviders[provider].key}
              onInput={e => {
                setFilled(!!e.currentTarget.value.trim())
                notify('')
                fail('')
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void change(false)
                }
              }} />
          </div>
          {configured && (
            <p className="key-source" id="key-source">
              {current.unavailable ? '保存的密钥已无法读取，请更换或删除。'
                : saved ? '正在使用工作台保存的密钥。粘贴新密钥即可更换。'
                  : '正在使用本机已有配置。粘贴并保存新密钥后，将优先使用新密钥。'}
              {saved && current.fallback && '删除后将恢复本机原有配置。'}
            </p>
          )}
          <p className="key-storage">
            密钥保存在运行工作台的电脑上，调用时发送给所选平台。保存不收费，调用按平台规则计费。
          </p>
        </>
      ))}
      {notice && <p className="key-success" role="status">{notice}</p>}
      {error && <p className="key-error" role="alert">{error}</p>}
      <div className="key-actions row">
        {confirming ? (
          <>
            <button className="btn" disabled={busy} onClick={() => { fail(''); confirm(false) }}>取消</button>
            <button className="btn key-danger" disabled={busy} onClick={() => void change(true)}>
              {busy ? '正在删除…' : '确认删除'}
            </button>
          </>
        ) : editing && current ? (
          <>
            {fromTask && saved && (
              <button className="key-delete row" disabled={busy} onClick={() => { resetInput(); confirm(true) }}>
                <Trash2 size={15} />删除密钥
              </button>
            )}
            <button className="btn" disabled={busy} onClick={cancelEdit}>取消</button>
            <button className="btn primary" disabled={busy || !filled} onClick={() => void change(false)}>
              {busy ? '正在保存…' : configured ? '更换密钥' : '保存密钥'}
            </button>
          </>
        ) : (
          <>
            <button className="btn" disabled={busy} onClick={dismiss}>完成</button>
            {!current && error && <button className="btn" onClick={() => { fail(''); retry(n => n + 1) }}>重新检测</button>}
          </>
        )}
      </div>
    </Modal>
  )
}
