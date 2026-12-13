import { spawn, ChildProcess } from 'child_process'
import { randomUUID } from 'crypto'
import type { Config, PreflightResult, Run, RunEvent, RunEventDetails, RunEventKind, RunStatus } from '../shared/types'
import { renderPrompt, resumePrompt } from '../shared/prompt'
import { addRun, getRun, listRuns, updateRun } from './store'
import { ensurePlanDirectoryIgnored } from './repo'
import { ensurePlanFile } from './plan'
import { adapterFor, resolveBin, shellQuote } from './agents'
import { runPreflight, reportsPath } from './preflight'
import { branchTips, commitsSince } from './git'
import { changedReports, decideStatus, parseResult, snapshotReports } from './outcome'
import { compactSession, planHandoff, saveTranscript, temporaryHandoff, writeHandoffNote } from './handoff'
import { selectProvider, taskHistory, unfinished } from './providers'
import { parseReset, warnProvider } from './usage'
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
export async function runOrchestrator(
  config: Config,
  label: string,
  slotId: string | null,
  options: { manual?: boolean; canStart?: () => boolean } = {}
): Promise<Run> {
  if (isBusy()) throw new Error('A run is already active.')
  starting = true
  let temporary: ReturnType<typeof temporaryHandoff> | null = null
  try {
    ensurePlanFile(config)
    const preflight = await runPreflight(config)
    if (!preflight.ok) throw new PreflightError(preflight)
    ensurePlanDirectoryIgnored(config)
    const last = listRuns().find((r) => !r.repoPath || r.repoPath === config.repoPath)
    const previous = last && unfinished(last) ? last : null
    const cfg = { ...config, ...await selectProvider(config, previous) }
    if (options.canStart && !options.canStart()) throw new Error('The campaign ended before the next attempt could start.')

    const id = randomUUID()
    const run: Run = {
      id,
      slotId,
      label,
      repoPath: cfg.repoPath,
      agent: cfg.agent,
      model: cfg.model,
      reasoningEffort: cfg.reasoningEffort,
      providerPath: resolveBin(cfg.agent, cfg),
      taskId: previous?.taskId ?? previous?.id ?? id,
      manual: options.manual ?? false,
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

    let prompt = renderPrompt(cfg)
    let resumeId: string | null = null
    if (previous) {
      const mode = planHandoff(cfg, previous)
      const attempts = taskHistory(previous).reverse()
      if (mode === 'resume' || mode === 'compact') {
        resumeId = previous.sessionId!
        run.handoff = 'resumed'
        if (mode === 'compact') {
          try {
            await compactSession(cfg, resumeId)
            run.handoff = 'compacted'
          } catch (err) {
            log.warn('handoff', 'could not compact the session, resuming it as it is', errText(err))
          }
        }
        const reason = previous.status === 'limit' ? 'it hit the usage limit' : `the item is unfinished (${previous.status})`
        prompt = resumePrompt(cfg, reason, attempts)
      } else {
        const switching = mode === 'provider-switch'
        run.handoff = mode
        const note = await writeHandoffNote(cfg, previous, switching)
        if (switching) {
          try {
            temporary = temporaryHandoff(note)
          } catch (err) {
            log.warn('handoff', 'could not write the temporary handoff, passing it in the prompt', errText(err))
          }
        }
        prompt = renderPrompt(cfg, temporary
          ? `Continue the unfinished task. Read the handoff at ${JSON.stringify(temporary.path)} before making changes. It includes a summary and paths to the saved transcripts.`
          : note, attempts)
      }
    }


    const tips = await branchTips(cfg.repoPath).catch((err) => {
      log.warn('runner', 'could not read the branch tips, commits will not be counted', errText(err))
      return null
    })
    if (options.canStart && !options.canStart()) throw new Error('The campaign ended before the next attempt could start.')
    run.startedAt = Date.now()
    addRun(run)
    sendToUi('runs:changed')
    if (run.handoff === 'provider-switch') emit(id, 'status', 'continuing the same task after switching providers')
    else if (resumeId) emit(id, 'status', 'resuming the previous session')
    else if (run.handoff) emit(id, 'status', 'continuing from a handoff note')
    launch(cfg, run, prompt, resumeId, tips, temporary?.cleanup)
    temporary = null
    return run
  } finally {
    temporary?.cleanup()
    starting = false
  }
}

function launch(cfg: Config, run: Run, prompt: string, resumeId: string | null, tips: string[] | null, cleanup?: () => void): void {
  const agent = adapterFor(cfg.agent)
  const transcript: string[] = []
  let failText = ''
  const emitEvent = (kind: RunEventKind, text: string, details?: RunEventDetails): void => {
    // Claude reports usage limits on stderr; Codex reports them as stream error events.
    if (kind === 'error' || kind === 'stderr') failText = (failText + '\n' + text).slice(-4000)
    if (kind === 'error') log.error('agent', text)
    else if (kind === 'stderr') log.debug('agent', text)
    if (kind === 'tool') run.didWork = true
    transcript.push(`[${new Date().toISOString().slice(11, 19)}] ${kind}: ${text}${details?.detail ? `\n${details.detail}` : ''}`)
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
  child.stdin.on('error', (err) => emitEvent('stderr', err.message))
  child.stdin.end(prompt)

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
    cleanup?.()
    saveTranscript(run, transcript)

    const { outcome, item } = parseResult(run.summary)
    const limitHit =
      run.rateLimit?.status === 'rejected' ||
      /usage[ _-]limit|rate[ _-]limit|limit reached|hit your limit|resets? (at )?\d|insufficient[_ ]quota|\b429\b/i.test(failText)
    if (limitHit && run.rateLimit?.status !== 'rejected') {
      run.rateLimit = {
        fiveHour: null, sevenDay: null, ...run.rateLimit, status: 'rejected',
        type: /(?:this|selected|specific) model|model-specific/i.test(failText) ? 'model' : null,
        resetsAt: parseReset(failText)
      }
    }
    let status: RunStatus = decideStatus({
      cancelled: getRun(run.id)?.status === 'cancelled',
      outcome,
      limitHit,
      reports: changed.length,
      commits: commitSubjects.length,
      exitCode: code
    })
    if (status === 'partial' && code !== 0 && outcome !== 'partial') status = 'error'
    let providerFailure: Run['providerFailure'] = null
    if (status === 'error') {
      if (/not logged in|please (?:run \/login|(?:log|sign) in)|invalid (?:api key|auth)|authentication[_ ]failed|\b401\s+unauthorized/i.test(failText)) {
        providerFailure = 'login'
      } else if (/could not launch|not recognized as an internal|command not found|: not found/i.test(failText)) {
        providerFailure = 'cli'
      } else if (/model.*(?:not (?:supported|available|found)|does not exist)|(?:invalid|unknown) (?:model|reasoning effort)|model_not_found/i.test(failText)) {
        providerFailure = 'entry'
      }
    }
    if (providerFailure === 'login' || providerFailure === 'cli') warnProvider(cfg, cfg.agent, providerFailure)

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
      didWork: run.didWork ?? false,
      providerFailure,
      commits: tips ? commitSubjects.length : null,
      commitSubjects,
      costUsd: run.costUsd,
      numTurns: run.numTurns,
      error: status === 'error' || status === 'limit' ? failText.trim().slice(-400) || null : null,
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
  limit: 'Usage limit reached',
  'no-progress': 'Run made no progress',
  error: 'Run errored',
  cancelled: 'Run cancelled'
}

function notify(status: RunStatus, label: string, item: string | null, reports: string[]): void {
  toast(TITLES[status] ?? 'Run finished', [label, item, reports.join(', ')].filter(Boolean).join(': '))
}
