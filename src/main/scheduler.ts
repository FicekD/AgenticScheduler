import cron, { ScheduledTask } from 'node-cron'
import type { Config } from '../shared/types'
import { getCampaign, startOrExtendCampaign } from './campaign'
import { errText, log } from './log'

let job: ScheduledTask | null = null

function parseTime(time: string): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h > 23 || min > 59 ? null : [h, min]
}

// The next moment the clock shows time, today or tomorrow.
export function nextOccurrence(time: string): number | null {
  const hm = parseTime(time)
  if (!hm) return null
  const next = new Date()
  next.setHours(hm[0], hm[1], 0, 0)
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1)
  return next.getTime()
}

function startWindow(cfg: Config, why: string): void {
  const until = nextOccurrence(cfg.daily.end)
  if (!until) return
  log.info('scheduler', `daily window ${cfg.daily.start} to ${cfg.daily.end}: ${why}`)
  try {
    startOrExtendCampaign(until)
  } catch (err) {
    log.error('scheduler', 'the daily window could not start continuous mode', errText(err))
  }
}

// catchUp: on app start, a window that is already open starts right away. Later config changes
// don't do that, so a campaign the user just stopped stays stopped.
export function applySchedule(getConfig: () => Config, catchUp = false): void {
  job?.stop()
  job = null
  const cfg = getConfig()
  if (!cfg.daily.enabled) return
  const start = parseTime(cfg.daily.start)
  if (!start || !parseTime(cfg.daily.end)) {
    log.warn('scheduler', `the daily window "${cfg.daily.start}" to "${cfg.daily.end}" is not usable`)
    return
  }
  job = cron.schedule(`${start[1]} ${start[0]} * * *`, () => {
    if (getConfig().daily.enabled) startWindow(getConfig(), 'opened')
  })
  log.info('scheduler', `continuous mode starts every day at ${cfg.daily.start} and runs until ${cfg.daily.end}`)

  const inside = nextOccurrence(cfg.daily.end)! < nextOccurrence(cfg.daily.start)!
  if (catchUp && inside && !getCampaign()?.active) startWindow(cfg, 'already open at startup')
}
