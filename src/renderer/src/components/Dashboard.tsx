import { useLayoutEffect, useRef } from 'react'
import { Play, Zap } from 'lucide-react'
import type { Run } from '@shared/types'
import { useStore } from '../store'
import { Card } from './common'
import Continuous from './Continuous'
import RunEventRow from './RunEventRow'
import RunItem from './RunItem'

export default function Dashboard(): JSX.Element {
  const { runs, log, activeRunId, runNow, clearLog } = useStore()
  const logRef = useRef<HTMLDivElement>(null)
  const followLog = useRef(true)

  useLayoutEffect(() => {
    if (followLog.current && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [log])

  const active = runs.find((r) => r.id === activeRunId)
  const tasks = new Map<string, Run[]>()
  for (const run of runs) {
    const key = run.taskId ?? run.id
    const attempts = tasks.get(key)
    if (attempts) attempts.push(run)
    else tasks.set(key, [run])
  }

  const start = async (): Promise<void> => {
    const err = await runNow()
    if (err) alert(err)
  }

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white">Dashboard</h1>
        </div>
        <div className="flex gap-2">
          <button
            onClick={clearLog}
            className="rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
          >
            Clear
          </button>
          <button
            onClick={start}
            disabled={!!active}
            title={active ? 'A run is already going' : 'Start or continue one task'}
            className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5 disabled:cursor-not-allowed disabled:text-zinc-600 disabled:hover:bg-transparent"
          >
            <Play size={15} /> Run once
          </button>
        </div>
      </div>

      <Continuous />

      <div className="grid min-h-0 flex-1 grid-cols-5 gap-4">
        <Card className="col-span-3 flex min-h-0 min-w-0 flex-col">
          <div className="flex items-center gap-2 border-b border-white/8 px-4 py-3">
            <Zap size={15} className="acc-text" />
            <span className="text-sm font-medium text-white">Current status</span>
            {active && (
              <span className="ml-auto flex items-center gap-1.5 text-xs acc-text">
                <span className="h-2 w-2 animate-pulse rounded-full acc-dot" />
                {active.agent === 'codex' ? 'Codex' : 'Claude Code'} · {active.label}
              </span>
            )}
          </div>
          <div
            ref={logRef}
            onScroll={({ currentTarget: pane }) => {
              followLog.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 24
            }}
            className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed"
          >
            {log.length === 0 && (
              <div className="text-zinc-600">
                Nothing is happening yet. Once you start a run, you'll see it unfold here line by line.
              </div>
            )}
            {log.map((line) => <RunEventRow key={line.id} event={line} />)}
          </div>
        </Card>

        <Card className="col-span-2 flex min-h-0 flex-col">
          <div className="border-b border-white/8 px-4 py-3 text-sm font-medium text-white">
            Recent tasks
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {runs.length === 0 && (
              <div className="p-4 text-sm text-zinc-600">You haven't run anything yet.</div>
            )}
            {[...tasks.entries()].slice(0, 40).map(([id, attempts]) => {
              const latest = attempts[0]
              const item = attempts.find((r) => r.item)?.item
              const finishedBy = latest.status === 'completed' && latest.outcome !== 'stop'
                ? (latest.agent === 'codex' ? 'Codex' : 'Claude Code') : null
              return (
                <section key={id} className="border-b border-white/10">
                  <div className="flex items-center justify-between gap-2 bg-white/5 px-4 py-2 text-xs">
                    <span className="truncate font-medium text-zinc-200" title={item ?? latest.label}>{item ?? latest.label}</span>
                    {finishedBy && <span className="shrink-0 text-emerald-300">Finished by {finishedBy}</span>}
                  </div>
                  {attempts.map((run) => <RunItem key={run.id} run={run} />)}
                </section>
              )
            })}
          </div>
        </Card>
      </div>
    </div>
  )
}
