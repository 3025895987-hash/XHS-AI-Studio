import { useEffect, useState } from 'react'
import { request, type Ctx } from './lib'

// Only check local configuration. No provider calls or Codex startup.
export function useOpenAIKey(enabled: boolean) {
  const [status, setStatus] = useState<'checking' | 'ready' | 'missing' | 'offline'>('checking')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    if (!enabled) {
      setStatus('checking')
      return
    }
    let active = true
    request<{ openai: boolean }>('image-providers?mode=api', 'GET', undefined, AbortSignal.timeout(8000))
      .then(result => {
        if (active) setStatus(result.openai === true ? 'ready' : 'missing')
      })
      .catch(() => {
        if (active) setStatus('offline')
      })
    return () => { active = false }
  }, [enabled, revision])

  function recheck() {
    setStatus('checking')
    refresh(n => n + 1)
  }
  return { enabled, ready: !enabled || status === 'ready', status, recheck }
}

export function OpenAIKeyStatus({ check, open, disabled, clear }: {
  check: ReturnType<typeof useOpenAIKey>
  open: Ctx['openKeys']
  disabled: boolean
  clear: () => void
}) {
  if (!check.enabled) return null
  const refresh = () => {
    clear()
    check.recheck()
  }
  const manage = () => open('openai', refresh)
  if (check.ready) return (
    <button type="button" className="link manage-key" aria-haspopup="dialog"
      disabled={disabled} onClick={manage}>管理密钥</button>
  )
  return (
    <div className="api-key-status" role="status">
      {check.status === 'checking' ? '正在检测本机密钥…' : (
        <>
          {check.status === 'offline'
            ? '无法连接本机工作台，请检查连接。'
            : '请先配置 OpenAI 密钥（OPENAI_API_KEY）。'}
          <div className="row">
            {check.status === 'missing' && (
              <button type="button" className="btn primary" aria-haspopup="dialog"
                onClick={manage} disabled={disabled}>配置密钥</button>
            )}
            <button type="button" className="link" onClick={refresh} disabled={disabled}>重新检测</button>
          </div>
        </>
      )}
    </div>
  )
}
