import { useEffect, useState } from 'react'
import { request } from './lib'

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
  return { ready: !enabled || status === 'ready', status, recheck }
}

export function OpenAIKeyStatus({ check }: { check: ReturnType<typeof useOpenAIKey> }) {
  if (check.ready) return null
  return (
    <div className="api-key-status" role="status">
      {check.status === 'checking' ? '正在检测本机密钥…' : (
        <>
          {check.status === 'offline'
            ? '无法连接本机工作台，请检查连接。'
            : '请在本机的 studio 目录运行「配置OpenAI密钥.cmd」，或在 studio/.env 中设置 OPENAI_API_KEY。'}
          <button type="button" className="link" onClick={check.recheck}>重新检测</button>
        </>
      )}
    </div>
  )
}
