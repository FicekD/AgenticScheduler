import { app, powerSaveBlocker } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Campaign, Config, Run } from '../shared/types'
import { isBusy, onRunFinished, PreflightError, runOrchestrator } from './runner'
import { runPreflight } from './preflight'
import { notify, sendToUi } from './ui'
import { errText, log } from './log'

const NEXT_RUN_DELAY = 60_000
const FAILURE_DELAY = 5 * 60_000
const LIMIT_RETRY = 30 * 60_000 // when the agent hit a limit without saying when it resets
const RESET_MARGIN = 2 * 60_000
const MAX_FAILURES = 3
const MAX_PREFLIGHT_FAILURES = 6 // half an hour of an unreachable tracker

let state: Campaign | null = null
let timer: NodeJS.Timeout | null = null
let blocker: number | null = null
let getConfig: () => Config = () => {
  throw new Error('campaign used before init')
}

function statePath(): string {
  return join(app.getPath('userData'), 'campaign.json')
}

function persist(): void {
  try {
    writeFileSync(statePath(), JSON.stringify(state, null, 2))
  } catch (err) {
    log.error('campaign', 'could not write campaign.json', errText(err))
  }
  sendToUi('campaign:changed')
}

// Keeps the machine awake while a campaign is active, so a night of work is not lost to sleep.
function holdAwake(on: boolean): void {
  if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
  if (!on && blocker !== null) {
    powerSaveBlocker.stop(blocker)
    blocker = null
  }
}

export function getCampaign(): Campaign | null {
  return state
}

// byUser: stopped from the app or the API, which needs no notification.
export function stopCampaign(reason: string, byUser = false): Campaign | null {
  if (timer) clearTimeout(timer)
  timer = null
  holdAwake(false)
  if (!state) return null
  const wasActive = state.active
  state = { ...state, active: false, nextAt: null, stopReason: reason }
  log.info('campaign', `stopped: ${reason}`, `${state.runs} run(s)`)
  persist()
  if (wasActive && !byUser) notify('Continuous mode stopped', `After ${state.runs} run(s): ${reason}`)
  return state
}

function schedule(at: number): void {
  if (!state?.active) return
  if (state.maxRuns && state.runs >= state.maxRuns) {
    stopCampaign(`it reached its limit of ${state.maxRuns} run(s)`)
    return
  }
  if (at >= state.until) {
    stopCampaign(`the next run (${new Date(at).toLocaleString()}) would start after the deadline`)
    return
  }
  if (timer) clearTimeout(timer)
  state = { ...state, nextAt: at }
  persist()
  timer = setTimeout(() => void fire(), Math.max(0, at - Date.now()))
  log.info('campaign', `next run at ${new Date(at).toLocaleString()}`)
}

// A failed preflight command postpones the run; enough of them in a row end the campaign.
function preflightFailed(message: string, output: string): void {
  if (!state) return
  const preflightFailures = state.preflightFailures + 1
  state = { ...state, preflightFailures }
  if (preflightFailures >= MAX_PREFLIGHT_FAILURES) {
    stopCampaign(`the preflight failed ${preflightFailures} times in a row: ${output.slice(-300) || message}`)
    return
  }
  schedule(Date.now() + FAILURE_DELAY)
}

async function fire(): Promise<void> {
  timer = null
  if (!state?.active) return
  if (Date.now() >= state.until) {
    stopCampaign('deadline reached')
    return
  }
  // A run started by hand or by a slot is already going; its end schedules the next one.
  if (isBusy()) return
  state = { ...state, nextAt: null }
  try {
    await runOrchestrator(getConfig(), `Continuous #${state.runs + 1}`, null)
    if (!state?.active) return
    state = { ...state, runs: state.runs + 1, preflightFailures: 0 }
    persist()
  } catch (err) {
    if (err instanceof PreflightError) {
      if (err.result.failure === 'setup') stopCampaign(err.result.message)
      else preflightFailed(err.result.message, err.result.output)
      return
    }
    log.error('campaign', 'could not start a run', errText(err))
    stopCampaign(`could not start a run: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function afterRun(run: Run): Promise<void> {
  if (!state?.active) return
  const now = Date.now()

  if (run.status === 'cancelled') {
    stopCampaign('a run was cancelled')
    return
  }
  // An agent that could not reach its tracker may wrongly conclude that nothing is left, so the
  // claim only ends the campaign when the preflight still passes.
  if (run.outcome === 'stop') {
    const check = await runPreflight(getConfig())
    if (!state?.active) return
    if (check.ok) {
      stopCampaign('the agent reported that nothing workable is left')
      return
    }
    log.warn('campaign', 'the agent reported nothing left, but the preflight fails, so the campaign goes on', check.message)
    preflightFailed(check.message, check.output)
    return
  }
  if (run.status === 'limit') {
    const reset = run.rateLimit?.resetsAt
    state = { ...state, failures: 0 }
    schedule(reset && reset > now ? reset + RESET_MARGIN : now + LIMIT_RETRY)
    return
  }
  if (run.status === 'error' || run.status === 'no-progress') {
    const failures = state.failures + 1
    state = { ...state, failures }
    if (failures >= MAX_FAILURES) {
      stopCampaign(`${failures} runs in a row errored or made no progress`)
      return
    }
    schedule(now + FAILURE_DELAY)
    return
  }

  state = { ...state, failures: 0 }
  schedule(now + NEXT_RUN_DELAY)
}

export function startCampaign(until: number, maxRuns: number | null = null): Campaign {
  if (!(until > Date.now())) throw new Error('The deadline must be in the future.')
  if (maxRuns !== null && !(maxRuns >= 1)) throw new Error('maxRuns must be at least 1.')
  if (timer) clearTimeout(timer)
  state = {
    active: true,
    startedAt: Date.now(),
    until,
    maxRuns,
    nextAt: null,
    failures: 0,
    preflightFailures: 0,
    runs: 0,
    stopReason: null
  }
  holdAwake(true)
  log.info('campaign', `started, runs continue until ${new Date(until).toLocaleString()}`, maxRuns ? `at most ${maxRuns} run(s)` : undefined)
  persist()
  if (!isBusy()) schedule(Date.now())
  return state!
}

// A slot that fires during an active campaign moves its deadline out instead of starting another.
export function startOrExtendCampaign(until: number): Campaign {
  if (!state?.active) return startCampaign(until)
  if (until > state.until) {
    state = { ...state, until }
    log.info('campaign', `deadline moved to ${new Date(until).toLocaleString()}`)
    persist()
  }
  return state
}

export function initCampaign(config: () => Config): void {
  getConfig = config
  onRunFinished((run) => void afterRun(run))
  if (!existsSync(statePath())) return
  try {
    state = { maxRuns: null, preflightFailures: 0, ...JSON.parse(readFileSync(statePath(), 'utf-8')) }
  } catch (err) {
    log.warn('campaign', 'campaign.json is unreadable, ignoring it', errText(err))
    return
  }
  if (!state?.active) return
  if (Date.now() >= state.until) {
    stopCampaign('deadline passed while the app was closed')
    return
  }
  holdAwake(true)
  log.info('campaign', 'resuming after a restart')
  schedule(Math.max(state.nextAt ?? 0, Date.now() + NEXT_RUN_DELAY))
}
