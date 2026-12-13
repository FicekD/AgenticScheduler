import type { Run } from '@shared/types'
import { StatusBadge, fmtDuration, fmtTime } from './common'

const HANDOFF: Record<NonNullable<Run['handoff']>, string> = {
  resumed: 'resumed the last session',
  compacted: 'compacted and resumed the last session',
  note: 'picked up a handoff note',
  'provider-switch': 'continued after switching providers'
}

export default function RunItem({ run: r }: { run: Run }): JSX.Element {
  const provider = r.agent === 'codex' ? 'Codex' : 'Claude Code'
  const bits = [`Started ${fmtTime(r.startedAt)}`]
  bits.push(r.endedAt ? `ran ${fmtDuration(r.startedAt, r.endedAt)}` : 'still going')
  if (r.numTurns != null) bits.push(`${r.numTurns} turns`)
  if (r.costUsd != null) bits.push(`about $${r.costUsd.toFixed(2)}`)

  const work: string[] = []
  if (r.item) work.push(r.item)
  if (r.commits != null) work.push(r.commits === 1 ? '1 commit' : `${r.commits} commits`)
  if (r.changedReports.length) work.push(`report ${r.changedReports.join(', ')}`)
  if (r.handoff) work.push(HANDOFF[r.handoff])

  return (
    <div className="border-b border-white/5 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm text-white">{[provider, r.model, r.reasoningEffort].filter(Boolean).join(' · ')}</span>
        <StatusBadge status={r.status} />
      </div>
      {work.length > 0 && <div className="mt-1 text-xs text-zinc-300">{work.join(' · ')}</div>}
      <div className="mt-0.5 text-xs text-zinc-500">{bits.join(', ')}</div>
      {r.error && (
        <div className="mt-0.5 truncate text-xs text-rose-400" title={r.error}>
          {r.error}
        </div>
      )}
    </div>
  )
}
