import { spawn, ChildProcess } from 'child_process'
import { randomUUID } from 'crypto'
import type { Config, PreflightResult, Run, RunEvent, RunEventDetails, RunEventKind, RunStatus } from '../shared/types'
import { renderPrompt, resumePrompt } from '../shared/prompt'
import { addRun, getRun, updateRun } from './store'
import { ensurePlanDirectoryIgnored } from './repo'
import { ensurePlanFile } from './plan'
import { adapterFor, resolveBin, shellQuote } from './agents'
import { runPreflight, reportsPath } from './preflight'
import { branchTips, commitsSince } from './git'
import { changedReports, decideStatus, parseResult, snapshotReports } from './outcome'
import { compactSession, planHandoff, saveTranscript, writeHandoffNote } from './handoff'
import { notify as toast, sendToUi } from './ui'
import { killTree } from './proc'
import { errText, log } from './log'

export class PreflightError extends Error {
  constructor(public result: PreflightResult) {
    super(result.message)
  }
}

const active = new Map<string, ChildProcess>()
const finishListeners: Array<(run: Run) => void> = []
let starting = false

export function onRunFinished(cb: (run: Run) => void): void {
  finishListeners.push(cb)
}

export function activeRunId(): string | null {
  return active.keys().next().value ?? null
}

export function isBusy(): boolean {
  return starting || active.size > 0
}

function emit(runId: string, kind: RunEventKind, text: string, details?: RunEventDetails): void {
  const ev: RunEvent = { runId, ts: Date.now(), kind, text, ...details }
  sendToUi('run:event', ev)
}

// Preflight, handoff and launch. Throws PreflightError when the setup is not ready, in which case
// no run is recorded at all.
export async function runOrchestrator(cfg: Config, label: string, slotId: string | null): Promise<Run> {
  if (isBusy()) throw new Error('A run is already active.')
  starting = true
  try {
    ensurePlanFile(cfg)
    const preflight = await runPreflight(cfg)
    if (!preflight.ok) throw new PreflightError(preflight)
    ensurePlanDirectoryIgnored(cfg)

    const run: Run = {
      id: randomUUID(),
      slotId,
      label,
      repoPath: cfg.repoPath,
      agent: cfg.agent,
      startedAt: Date.now(),
      endedAt: null,
      status: 'running',
      exitCode: null,
      sessionId: null,
      reportCreated: false,
      newReports: [],
      changedReports: [],
      outcome: null,
      item: null,
      commits: null,
      commitSubjects: [],
      handoff: null,
      costUsd: null,
      numTurns: null,
      error: null,
      summary: null,
      rateLimit: null
    }

    const plan = planHandoff(cfg)
    addRun(run)
    sendToUi('runs:changed')

    let prompt: string
    let resumeId: string | null = null
    if (plan?.mode === 'resume' || plan?.mode === 'compact') {
      resumeId = plan.previous.sessionId!
      run.handoff = 'resumed'
      if (plan.mode === 'compact') {
        emit(run.id, 'status', `compacting session ${resumeId} from "${plan.previous.label}"`)
        try {
          await compactSession(cfg, resumeId)
          run.handoff = 'compacted'
        } catch (err) {
          log.warn('runner', 'could not compact the session, resuming it as it is', errText(err))
        }
      }
      const reason = plan.previous.status === 'limit' ? 'it hit the usage limit' : 'it ended with the item unfinished'
      prompt = resumePrompt(reason)
      emit(run.id, 'status', `resuming session ${resumeId} from "${plan.previous.label}"`)
    } else if (plan?.mode === 'note') {
      emit(run.id, 'status', `writing a handoff note from "${plan.previous.label}" with ${cfg.handoffAgent} (${cfg.handoffModel || 'default model'})`)
      const note = await writeHandoffNote(cfg, plan.previous)
      run.handoff = 'note'
      prompt = renderPrompt(cfg, note)
      emit(run.id, 'status', `handoff note:\n${note}`)
    } else {
      prompt = renderPrompt(cfg)
    }
    updateRun(run.id, { handoff: run.handoff })

    const tips = await branchTips(cfg.repoPath).catch((err) => {
      log.warn('runner', 'could not read the branch tips, commits will not be counted', errText(err))
      return null
    })
    launch(cfg, run, prompt, resumeId, tips)
    return run
  } finally {
    starting = false
  }
}

function launch(cfg: Config, run: Run, prompt: string, resumeId: string | null, tips: string[] | null): void {
  const agent = adapterFor(cfg.agent)
  const transcript: string[] = []
  let failText = ''
  const emitEvent = (kind: RunEventKind, text: string, details?: RunEventDetails): void => {
    // Claude reports usage limits on stderr; Codex reports them as stream error events.
    if (kind === 'error' || kind === 'stderr') failText = (failText + '\n' + text).slice(-4000)
    if (kind === 'error') log.error('agent', text)
    else if (kind === 'stderr') log.debug('agent', text)
    if (kind !== 'stderr' && kind !== 'tool-result') {
      const preview = details?.detail?.replace(/\s+/g, ' ').slice(0, 120)
      transcript.push(`[${new Date().toISOString().slice(11, 19)}] ${kind}: ${text}${preview ? ` (${preview})` : ''}`)
    }
    emit(run.id, kind, text, details)
  }
  const parseLine = agent.createParser(run, emitEvent)

  const reportsDir = reportsPath(cfg)
  const before = snapshotReports(reportsDir)
  const bin = shellQuote(resolveBin(cfg.agent, cfg))
  const args = agent.args(cfg, resumeId)
  log.info(
    'runner',
    `starting "${run.label}" with ${agent.label} (${cfg.model}${cfg.reasoningEffort ? `, effort ${cfg.reasoningEffort}` : ''})`,
    `run ${run.id} in ${cfg.repoPath}, reports in ${reportsDir}${resumeId ? `, resuming ${resumeId}` : ''}`
  )
  log.debug('runner', `${bin} ${args.join(' ')}`)

  const child = spawn(bin, args, {
    cwd: cfg.repoPath,
    shell: true,
    windowsHide: true,
    env: { ...process.env }
  })
  active.set(run.id, child)

  emitEvent('status', `launching ${agent.label} (${cfg.model}) in ${cfg.repoPath}`)
  child.stdin.write(prompt)
  child.stdin.end()

  let buf = ''
  child.stdout.setEncoding('utf-8')
  child.stdout.on('data', (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) parseLine(line)
    }
  })

  child.stderr.setEncoding('utf-8')
  child.stderr.on('data', (chunk: string) => {
    const t = chunk.trim()
    if (t) emitEvent('stderr', t)
  })

  let finalized = false
  const finalize = async (code: number | null): Promise<void> => {
    if (finalized) return
    finalized = true
    if (buf.trim()) parseLine(buf.trim())

    const changed = changedReports(before, snapshotReports(reportsDir))
    const created = changed.filter((f) => !before.has(f))
    const commitSubjects = tips
      ? await commitsSince(cfg.repoPath, tips).catch((err) => {
          log.warn('runner', 'could not count the commits of this run', errText(err))
          return []
        })
      : []
    active.delete(run.id)
    saveTranscript(run.id, transcript)

    const { outcome, item } = parseResult(run.summary)
    const limitHit =
      run.rateLimit?.status === 'rejected' ||
      /usage limit|rate limit|limit reached|hit your limit|resets? (at )?\d/i.test(failText)
    const status: RunStatus = decideStatus({
      cancelled: getRun(run.id)?.status === 'cancelled',
      outcome,
      limitHit,
      reports: changed.length,
      commits: commitSubjects.length,
      exitCode: code
    })

    const updated = updateRun(run.id, {
      endedAt: Date.now(),
      exitCode: code,
      status,
      sessionId: run.sessionId,
      reportCreated: changed.length > 0,
      newReports: created,
      changedReports: changed,
      outcome,
      item,
      commits: tips ? commitSubjects.length : null,
      commitSubjects,
      costUsd: run.costUsd,
      numTurns: run.numTurns,
      error: status === 'error' ? failText.trim().slice(-400) || null : null,
      summary: run.summary,
      rateLimit: run.rateLimit
    })

    const secs = Math.round((Date.now() - run.startedAt) / 1000)
    const summary = `"${run.label}" finished: ${status} (exit ${code ?? '?'}) after ${secs}s`
    const detail = [
      outcome ? `result ${outcome}${item ? ` ${item}` : ''}` : 'no result line',
      changed.length ? `reports ${changed.join(', ')}` : 'no report',
      tips ? `${commitSubjects.length} commit(s)` : 'commits unknown'
    ].join(', ')
    if (status === 'error') log.error('runner', summary, failText.trim().slice(-400) || detail)
    else if (status === 'limit' || status === 'no-progress') log.warn('runner', summary, detail)
    else log.info('runner', summary, detail)
    if (outcome === 'done' && changed.length === 0 && commitSubjects.length === 0) {
      log.warn('runner', `"${run.label}" claims ${item ?? 'its item'} is done, but wrote no report and made no commit`)
    }

    emit(run.id, 'status', `finished: ${status} (exit ${code ?? '?'})`)
    sendToUi('runs:changed')
    notify(status, run.label, item, changed)
    if (updated) {
      for (const cb of finishListeners) {
        try {
          cb(updated)
        } catch (err) {
          log.error('runner', 'a run-finished listener failed', errText(err))
        }
      }
    }
  }

  child.on('close', (code) => void finalize(code))
  child.on('error', (err) => {
    emitEvent('error', `could not launch ${bin}: ${err.message}`)
    void finalize(null)
  })
}

export function cancelRun(runId: string): boolean {
  const child = active.get(runId)
  if (!child) {
    log.warn('runner', `cancel ignored, run ${runId} is not active`)
    return false
  }
  log.info('runner', `cancelling run ${runId}`)
  updateRun(runId, { status: 'cancelled' })
  killTree(child)
  return true
}

const TITLES: Partial<Record<RunStatus, string>> = {
  completed: 'Item completed',
  blocked: 'Item waits on you',
  partial: 'Work committed, item unfinished',
  limit: 'Usage limit, will resume',
  'no-progress': 'Run made no progress',
  error: 'Run errored',
  cancelled: 'Run cancelled'
}

function notify(status: RunStatus, label: string, item: string | null, reports: string[]): void {
  toast(TITLES[status] ?? 'Run finished', [label, item, reports.join(', ')].filter(Boolean).join(': '))
}
