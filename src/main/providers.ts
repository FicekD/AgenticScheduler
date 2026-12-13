import type { Config, ProviderEntry, ProviderHealthMap, Run, UsageSnapshot } from '../shared/types'
import { resolveBin } from './agents'
import { errText, log } from './log'
import { listRuns } from './store'
import { refreshUsage } from './usage'

const LIMIT_RETRY = 30 * 60_000
const FAILURE_RETRY = 5 * 60_000
const RESET_MARGIN = 2 * 60_000

const label = (entry: ProviderEntry): string => `${entry.agent === 'claude' ? 'Claude Code' : 'Codex'} (${entry.model || 'default model'})`

export class ProvidersUnavailable extends Error {
  constructor(public retryAt: number, public reasons: string[]) {
    super(`No provider is available. ${reasons.join('. ')}`)
  }
}

export function unfinished(run: Run): boolean {
  return run.status === 'limit' || run.status === 'partial' ||
    (!!run.taskId && (run.status === 'error' || run.status === 'incomplete'))
}

export function taskHistory(run: Run): Run[] {
  const taskId = run.taskId ?? run.id
  return listRuns().filter((attempt) => (attempt.taskId ?? attempt.id) === taskId)
}

function modelsMatch(entry: ProviderEntry, run: Run): boolean {
  return entry.model === (run.model ?? '') && entry.reasoningEffort === (run.reasoningEffort ?? null)
}

function limitApplies(entry: ProviderEntry, run: Run): boolean {
  const type = run.rateLimit?.type ?? ''
  if (type === 'model') return entry.model === run.model
  const family = /(?:^|_)(opus|sonnet|haiku|fable)(?:_|$)/.exec(type)?.[1]
  return !family || !entry.model || entry.model.toLowerCase().includes(family)
}

function thresholdWait(cfg: Config, usage: UsageSnapshot | null | undefined, now: number, continuing: boolean): number {
  if (!usage) return 0
  const { fiveHour, weekly } = cfg.usageThresholds
  const windows = [
    [usage.fiveHour, fiveHour, usage.fiveHourResetsAt],
    [usage.sevenDay, weekly, usage.sevenDayResetsAt]
  ]
  return Math.max(0, ...windows.map(([used, threshold, resetsAt]) => {
    const cap = continuing ? 100 : threshold ?? 100
    if (used == null || used * 100 + 1e-8 < cap || (resetsAt != null && resetsAt <= now)) return 0
    return resetsAt ?? now + FAILURE_RETRY
  }))
}

export async function selectProvider(cfg: Config, previous: Run | null): Promise<ProviderEntry> {
  const statuses: ProviderHealthMap = await refreshUsage(cfg).catch((err) => {
    log.warn('providers', 'could not check provider availability', errText(err))
    return {}
  })
  const now = Date.now()
  const history = listRuns()
  const progressed = previous != null && taskHistory(previous).some((run) =>
    run.didWork || run.status === 'partial' || run.item || (run.commits ?? 0) > 0)
  const entries = [...cfg.providerSequence]
  const incumbent = previous && previous.status !== 'limit' && previous.status !== 'error'
    ? entries.find((entry) => entry.agent === (previous.agent ?? 'claude') && modelsMatch(entry, previous)) ??
      entries.find((entry) => entry.agent === (previous.agent ?? 'claude'))
    : undefined
  if (incumbent) entries.splice(0, 0, ...entries.splice(entries.indexOf(incumbent), 1))

  const reasons: string[] = []
  let retryAt = Infinity
  for (const entry of entries) {
    const health = statuses[entry.agent]
    const path = resolveBin(entry.agent, cfg)
    const relevant = history.filter((run) => (run.agent ?? 'claude') === entry.agent && (!run.providerPath || run.providerPath === path))
    const failures = relevant.filter((run) => run.endedAt && run.endedAt > now - LIMIT_RETRY)
    const hardLimitUntil = Math.max(0, ...relevant.map((run) => {
      if (!run.endedAt || run.status === 'cancelled' || !limitApplies(entry, run) ||
        (run.status !== 'limit' && run.rateLimit?.status !== 'rejected')) return 0
      const reset = run.rateLimit?.resetsAt
      return reset && reset > run.endedAt ? reset + RESET_MARGIN : run.endedAt + LIMIT_RETRY
    }))
    const lastAttempt = failures.find((run) => modelsMatch(entry, run))
    const lastFailure = lastAttempt?.status === 'error' && lastAttempt.providerFailure !== 'cli' &&
      lastAttempt.providerFailure !== 'login' ? lastAttempt : undefined
    const failureUntil = lastFailure?.endedAt ? lastFailure.endedAt +
      (lastFailure.providerFailure === 'entry' ? LIMIT_RETRY : FAILURE_RETRY) : 0
    const thresholdUntil = thresholdWait(cfg, health?.usage, now, progressed)
    const needsLogin = health?.signedIn === false || health?.available === false
    const until = Math.max(hardLimitUntil, thresholdUntil, failureUntil, needsLogin ? now + FAILURE_RETRY : 0)
    if (until <= now) {
      if (reasons.length) log.info('providers', `using ${label(entry)}`, reasons.join('. '))
      return entry
    }
    const reason = needsLogin ? health?.warning : until === hardLimitUntil ? 'usage limit reached' :
      until === thresholdUntil ? (progressed ? 'usage exhausted' : 'usage threshold reached') : lastFailure?.error ?? 'recent failure'
    reasons.push(`${label(entry)}: ${reason}`)
    retryAt = Math.min(retryAt, until)
  }
  throw new ProvidersUnavailable(retryAt, reasons)
}
