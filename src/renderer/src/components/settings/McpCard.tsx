import { useEffect, useState } from 'react'
import { Check, Copy, Eye, EyeOff } from 'lucide-react'
import type { McpInfo } from '@shared/types'
import { cx } from '../common'
import Section from './Section'
import { field, hint, label, type CardProps } from './fields'

const NAME = 'agentic-scheduler'

function snippets(url: string, token: string): Array<[string, string]> {
  return [
    ['Claude Code', `claude mcp add --transport http ${NAME} ${url} --header "Authorization: Bearer ${token}"`],
    ['Codex', `[mcp_servers.${NAME}]\nurl = "${url}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }`],
    ['JSON', JSON.stringify({ mcpServers: { [NAME]: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)]
  ]
}

function CopyButton({ text }: { text: string }): JSX.Element {
  const [done, setDone] = useState(false)
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(text)
    setDone(true)
    setTimeout(() => setDone(false), 1500)
  }
  return (
    <button onClick={copy} title="Copy" className="shrink-0 text-zinc-500 hover:text-zinc-200">
      {done ? <Check size={14} /> : <Copy size={14} />}
    </button>
  )
}

export default function McpCard({ draft, update }: CardProps): JSX.Element {
  const [port, setPort] = useState(String(draft.apiPort))
  const [info, setInfo] = useState<McpInfo | null>(null)
  const [reveal, setReveal] = useState(false)
  const [tab, setTab] = useState(0)

  // The server restarts after the config is saved, so look again a moment later.
  useEffect(() => {
    void window.api.mcpInfo().then(setInfo)
    const t = setTimeout(() => void window.api.mcpInfo().then(setInfo), 1500)
    return () => clearTimeout(t)
  }, [draft.apiPort])

  const commitPort = (): void => {
    const n = Number(port)
    if (Number.isInteger(n) && n >= 0 && n <= 65535) update({ apiPort: n })
    else setPort(String(draft.apiPort))
  }

  const status = !info
    ? 'Checking…'
    : !info.port
      ? 'Turned off'
      : info.listening
        ? `Listening on ${info.url}`
        : `Not listening: ${info.error ?? 'starting'}`
  const shown = info?.url ? snippets(info.url, info.token) : []
  const masked = info ? (reveal ? info.token : '•'.repeat(24)) : ''

  return (
    <Section title="MCP server" className="col-span-2">
      <div className="space-y-4">
      <div className="grid grid-cols-3 gap-4">
        <div>
          <div className={label}>Port</div>
          <input
            className={`${field} mt-1`}
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
            onBlur={commitPort}
            onKeyDown={(e) => e.key === 'Enter' && commitPort()}
          />
          <div className={cx(hint, info?.listening ? 'text-emerald-300' : info?.error ? 'text-amber-300' : '')}>{status}</div>
        </div>
        <div className="col-span-2">
          <div className={label}>Access token</div>
          <div className="mt-1 flex items-center gap-3 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
            <code className="min-w-0 flex-1 truncate text-sm text-zinc-300">{masked}</code>
            <button onClick={() => setReveal((r) => !r)} title={reveal ? 'Hide' : 'Show'} className="text-zinc-500 hover:text-zinc-200">
              {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            {info && <CopyButton text={info.token} />}
          </div>
          <div className={hint}>Agents connect over HTTP on this machine only. Port 0 turns the server off.</div>
        </div>
      </div>

      {shown.length > 0 && (
        <div>
          <div className="flex items-center gap-1">
            {shown.map(([name], i) => (
              <button
                key={name}
                onClick={() => setTab(i)}
                className={cx('rounded-md px-2.5 py-1 text-xs', tab === i ? 'acc-soft text-white' : 'text-zinc-400 hover:bg-white/5')}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-start gap-3 rounded-lg border border-white/10 bg-black/30 p-3">
            <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all font-mono text-xs text-zinc-300">
              {reveal ? shown[tab][1] : shown[tab][1].replaceAll(info!.token, '<token>')}
            </pre>
            <CopyButton text={shown[tab][1]} />
          </div>
        </div>
      )}
      </div>
    </Section>
  )
}
