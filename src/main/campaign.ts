import { app, BrowserWindow, powerSaveBlocker } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Campaign, Config, Run } from '../shared/types'
import { isBusy, onRunFinished, runOrchestrator } from './runner'
import { errText, log } from './log'

// An agent that finds nothing left to do ends its final message with this line.
export const STOP_MARKER = 'SCHEDULER_STOP'

const NEXT_RUN_DELAY = 60_000
const FAILURE_DELAY = 5 * 60_000
const LIMIT_RETRY = 30 * 60_000 // when the agent hit a limit without saying when it resets
const RESET_MARGIN = 2 * 60_000
const QUICK_RUN = 5 * 60_000 // a run without a report that ends this fast counts as a failure
const MAX_FAILURES = 3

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
  BrowserWindow.getAllWindows()[0]?.webContents.send('campaign:changed')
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

export function stopCampaign(reason: string): Campaign | null {
  if (timer) clearTimeout(timer)
  timer = null
  holdAwake(false)
  if (!state) return null
  state = { ...state, active: false, nextAt: null, stopReason: reason }
  log.info('campaign', `stopped: ${reason}`, `${state.runs} run(s)`)
  persist()
  return state
}

function schedule(at: number): void {
  if (!state?.active) return
  if (at >= state.until) {
    stopCampaign(`the next run (${new Date(at).toLocaleString()}) would start after the deadline`)
    return
  }
  if (timer) clearTimeout(timer)
  state = { ...state, nextAt: at }
  persist()
  timer = setTimeout(fire, Math.max(0, at - Date.now()))
  log.info('campaign', `next run at ${new Date(at).toLocaleString()}`)
}

function fire(): void {
  timer = null
  if (!state?.active) return
  if (Date.now() >= state.until) {
    stopCampaign('deadline reached')
    return
  }
  // A run started by hand or by a slot is already going; its end schedules the next one.
  if (isBusy()) return
  try {
    const run = runOrchestrator(getConfig(), `Continuous #${state.runs + 1}`, null)
    if (!run) return
    state = { ...state, runs: state.runs + 1, nextAt: null }
    persist()
  } catch (err) {
    log.error('campaign', 'could not start a run', errText(err))
    stopCampaign(`could not start a run: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function afterRun(run: Run): void {
  if (!state?.active) return
  const now = Date.now()

  if (run.status === 'cancelled') {
    stopCampaign('a run was cancelled')
    return
  }
  if (run.summary?.includes(STOP_MARKER)) {
    stopCampaign('the agent reported that nothing workable is left')
    return
  }
  if (run.status === 'limit') {
    const reset = run.rateLimit?.resetsAt
    state = { ...state, failures: 0 }
    schedule(reset && reset > now ? reset + RESET_MARGIN : now + LIMIT_RETRY)
    return
  }

  const quick = !run.reportCreated && (run.endedAt ?? now) - run.startedAt < QUICK_RUN
  if (run.status === 'error' || quick) {
    const failures = state.failures + 1
    state = { ...state, failures }
    if (failures >= MAX_FAILURES) {
      stopCampaign(`${failures} runs in a row failed or gave up quickly`)
      return
    }
    schedule(now + FAILURE_DELAY)
    return
  }

  state = { ...state, failures: 0 }
  schedule(now + NEXT_RUN_DELAY)
}

export function startCampaign(until: number): Campaign {
  if (!(until > Date.now())) throw new Error('The deadline must be in the future.')
  if (timer) clearTimeout(timer)
  state = {
    active: true,
    startedAt: Date.now(),
    until,
    nextAt: null,
    failures: 0,
    runs: 0,
    stopReason: null
  }
  holdAwake(true)
  log.info('campaign', `started, runs continue until ${new Date(until).toLocaleString()}`)
  persist()
  if (!isBusy()) schedule(Date.now())
  return state!
}

export function initCampaign(config: () => Config): void {
  getConfig = config
  onRunFinished(afterRun)
  if (!existsSync(statePath())) return
  try {
    state = JSON.parse(readFileSync(statePath(), 'utf-8'))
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
