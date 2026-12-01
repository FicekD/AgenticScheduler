import { useEffect, useRef, useState } from 'react'
import { Check, Pencil, RotateCcw, Send, Square } from 'lucide-react'
import type { ChatMessage, PlannerState } from '@shared/types'
import { useStore } from '../store'
import { Card, cx } from './common'
import Markdown from './Markdown'

function Message({ m }: { m: ChatMessage }): JSX.Element {
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[75%] whitespace-pre-wrap rounded-xl acc-soft px-4 py-2.5 text-sm text-zinc-100">{m.text}</div>
      </div>
    )
  }
  if (m.role === 'tool') return <div className="truncate font-mono text-xs text-zinc-500">› {m.text}</div>
  if (m.role === 'status') return <div className="text-center text-xs text-zinc-500">{m.text}</div>
  if (m.role === 'error') return <div className="whitespace-pre-wrap text-sm text-rose-300">{m.text}</div>
  return <Markdown>{m.text}</Markdown>
}

function Proposal({ plan, onApprove, disabled }: { plan: string; onApprove: (plan: string) => void; disabled: boolean }): JSX.Element {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(plan)

  useEffect(() => setText(plan), [plan])

  return (
    <div className="rounded-xl border acc-border bg-black/30">
      <div className="flex items-center gap-2 border-b border-white/8 px-4 py-2.5">
        <span className="text-sm font-medium text-white">Proposed plan</span>
        <span className="text-xs text-zinc-500">Nothing has changed yet. The agent sets this up only once you approve it.</span>
        <button
          onClick={() => setEditing((e) => !e)}
          disabled={disabled}
          className="ml-auto flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-sm text-zinc-300 hover:bg-white/5"
        >
          <Pencil size={14} /> {editing ? 'Preview' : 'Edit'}
        </button>
        <button disabled={disabled} onClick={() => onApprove(text)} className="flex items-center gap-1.5 rounded-lg acc-solid px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
          <Check size={15} /> Approve and set up
        </button>
      </div>
      <div className="max-h-[40vh] overflow-auto p-4">
        {editing ? (
          <textarea
            className="h-[36vh] w-full resize-none bg-transparent font-mono text-xs leading-relaxed text-zinc-200 outline-none"
            value={text}
            readOnly={disabled}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
          />
        ) : (
          <Markdown>{text}</Markdown>
        )}
      </div>
    </div>
  )
}

export default function PlannerChat(): JSX.Element {
  const { config, activeRunId } = useStore()
  const [state, setState] = useState<PlannerState | null>(null)
  const [input, setInput] = useState('')
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.api.getPlanner().then(setState)
    return window.api.onPlannerChanged(setState)
  }, [])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [state?.messages.length, state?.proposal])

  const call = async (fn: () => Promise<PlannerState | void>): Promise<void> => {
    try {
      const next = await fn()
      if (next) setState(next)
    } catch (err) {
      alert(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    }
  }

  const send = (): void => {
    const text = input.trim()
    if (!text) return
    setInput('')
    void call(() => window.api.sendToPlanner(text))
  }

  if (!config?.repoPath) {
    return <div className="text-sm text-zinc-500">Choose a repository in Settings first, then plan its work here.</div>
  }
  if (!state) return <div className="text-sm text-zinc-500">Loading the conversation…</div>

  const busy = state.phase !== 'idle'
  const runActive = !!activeRunId
  const otherRepo = state.repoPath && state.repoPath !== config.repoPath

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-zinc-400">
          Describe what you want done. The agent reads the repository and proposes the work; nothing changes until you approve it.
        </p>
        <button
          onClick={() => void call(() => window.api.resetPlanner())}
          disabled={runActive || state.messages.length === 0}
          className="flex shrink-0 items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5 disabled:opacity-40"
        >
          <RotateCcw size={15} /> New conversation
        </button>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col">
        <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-auto p-5">
          {otherRepo && (
            <div className="text-xs text-amber-300">This conversation was about another repository. Your next message starts a new one.</div>
          )}
          {state.messages.map((m) => (
            <Message key={m.id} m={m} />
          ))}
          {busy && (
            <div className="flex items-center gap-2 text-xs acc-text">
              <span className="h-2 w-2 animate-pulse rounded-full acc-dot" />
              {state.phase === 'thinking' ? 'The agent is working on it' : 'Setting up the approved plan'}
            </div>
          )}
          {runActive && <div className="text-center text-xs text-amber-300">Planning is disabled while a run is active.</div>}
          {state.proposal && !busy && <Proposal plan={state.proposal} disabled={runActive} onApprove={(plan) => void call(() => window.api.approvePlan(plan))} />}
        </div>

        <div className="flex items-end gap-2 border-t border-white/8 p-3">
          <textarea
            rows={3}
            value={input}
            disabled={busy || runActive}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            placeholder={runActive ? 'Planning is disabled while a run is active' : busy ? '' : state.proposal ? 'Ask for changes, or approve the plan above' : 'Message the planning agent'}
            className="min-h-0 flex-1 resize-none rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none acc-focus disabled:opacity-50"
          />
          {busy ? (
            <button
              onClick={() => void call(() => window.api.cancelPlanner())}
              disabled={runActive}
              className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm text-zinc-300 hover:bg-white/5"
            >
              <Square size={14} /> Stop
            </button>
          ) : (
            <button
              onClick={send}
              disabled={runActive || !input.trim()}
              className={cx('flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium', input.trim() ? 'acc-solid text-white' : 'bg-zinc-800 text-zinc-500')}
            >
              <Send size={15} /> Send
            </button>
          )}
        </div>
      </Card>
    </div>
  )
}
