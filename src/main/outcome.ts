import { existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import type { ResultKind, RunStatus } from '../shared/types'
import { errText, log } from './log'

export type ReportSnapshot = Map<string, number>

export function snapshotReports(dir: string): ReportSnapshot {
  const snap: ReportSnapshot = new Map()
  if (!existsSync(dir)) return snap
  try {
    for (const name of readdirSync(dir)) {
      if (name.toLowerCase().endsWith('.md')) snap.set(name, statSync(join(dir, name)).mtimeMs)
    }
  } catch (err) {
    log.warn('runner', `could not read reports dir ${dir}`, errText(err))
  }
  return snap
}

export function changedReports(before: ReportSnapshot, after: ReportSnapshot): string[] {
  return [...after].filter(([name, mtime]) => !before.has(name) || mtime > before.get(name)!).map(([name]) => name)
}

// The last "SCHEDULER_RESULT: <kind> <item>" line of the final message. Agents sometimes wrap it
// in backticks or bold, so those marks are ignored. The older SCHEDULER_STOP still means stop.
export function parseResult(summary: string | null | undefined): { outcome: ResultKind | null; item: string | null } {
  if (!summary) return { outcome: null, item: null }
  const lines = summary.split(/\r?\n/).map((l) => l.replace(/[`*]/g, '').trim())
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^SCHEDULER_RESULT:\s*(done|blocked|partial|stop)\b\s*(.*)$/i.exec(lines[i])
    if (m) return { outcome: m[1].toLowerCase() as ResultKind, item: m[2].trim() || null }
    if (lines[i] === 'SCHEDULER_STOP') return { outcome: 'stop', item: null }
  }
  return { outcome: null, item: null }
}

export function decideStatus(e: {
  cancelled: boolean
  outcome: ResultKind | null
  limitHit: boolean
  reports: number
  commits: number
  exitCode: number | null
}): RunStatus {
  if (e.cancelled) return 'cancelled'
  if (e.outcome === 'done') return 'completed'
  if (e.outcome === 'blocked') return 'blocked'
  if (e.limitHit) return 'limit'
  if (e.outcome === 'partial') return 'partial'
  if (e.reports > 0 || e.outcome === 'stop') return 'completed'
  if (e.commits > 0) return 'partial'
  if (e.exitCode !== 0) return 'error'
  return 'no-progress'
}
