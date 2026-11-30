import { spawn } from 'child_process'
import type { Config, UsageSnapshot } from '../shared/types'
import { resolveBin, shellQuote } from './agents'
import { killTree } from './proc'
import { sendToUi } from './ui'
import { errText, log } from './log'

const POLL = 5 * 60_000
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

let snapshot: UsageSnapshot | null = null
let timer: NodeJS.Timeout | null = null
let pending: Promise<UsageSnapshot | null> | null = null

export function getUsage(): UsageSnapshot | null {
  return snapshot
}

// "resets Dec 1, 1:40am (Europe/Prague)" or "resets 9pm": the next such moment in local time.
function parseReset(text: string): number | null {
  const m = /resets\s+(?:([a-z]{3})[a-z]*\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text)
  if (!m) return null
  const hour = (Number(m[3]) % 12) + (m[5].toLowerCase() === 'pm' ? 12 : 0)
  const now = new Date()
  const d = new Date(now)
  if (m[1]) {
    const month = MONTHS.indexOf(m[1].toLowerCase())
    if (month < 0) return null
    d.setMonth(month, Number(m[2]))
  }
  d.setHours(hour, Number(m[4] ?? 0), 0, 0)
  if (d.getTime() < now.getTime() - 60_000) {
    if (m[1]) d.setFullYear(d.getFullYear() + 1)
    else d.setDate(d.getDate() + 1)
  }
  return d.getTime()
}

function parseWindow(text: string, label: RegExp): { used: number | null; resetsAt: number | null } {
  const line = text.split('\n').find((l) => label.test(l))
  const pct = line && /(\d+(?:\.\d+)?)%\s*used/i.exec(line)
  return { used: pct ? Number(pct[1]) / 100 : null, resetsAt: line ? parseReset(line) : null }
}

// Claude Code answers /usage locally from the account's usage endpoint, without a model call.
function askClaude(cfg: Config): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(shellQuote(resolveBin('claude', cfg)), ['-p', '--output-format', 'json', '--no-session-persistence'], {
      shell: true,
      windowsHide: true
    })
    let out = ''
    child.stdout.setEncoding('utf-8').on('data', (c: string) => (out += c))
    const t = setTimeout(() => killTree(child), 60_000)
    child.on('error', (e) => {
      clearTimeout(t)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(t)
      try {
        const result = JSON.parse(out).result
        if (code === 0 && typeof result === 'string') resolve(result)
        else reject(new Error(`exit ${code ?? '?'}: ${out.slice(-300)}`))
      } catch {
        reject(new Error(`unexpected /usage output: ${out.slice(-300)}`))
      }
    })
    child.stdin.end('/usage')
  })
}

export function refreshUsage(cfg: Config): Promise<UsageSnapshot | null> {
  pending ??= askClaude(cfg)
    .then((text) => {
      const five = parseWindow(text, /current session/i)
      const allModels = parseWindow(text, /current week \(all models\)/i)
      const week = allModels.used != null ? allModels : parseWindow(text, /current week/i)
      if (five.used == null && week.used == null) throw new Error(`no usage figures in: ${text.slice(0, 300)}`)
      snapshot = {
        at: Date.now(),
        fiveHour: five.used,
        fiveHourResetsAt: five.resetsAt,
        sevenDay: week.used,
        sevenDayResetsAt: week.resetsAt
      }
      log.debug('usage', `session ${five.used ?? '?'}, week ${week.used ?? '?'}`)
      sendToUi('usage:changed', snapshot)
      return snapshot
    })
    .catch((err) => {
      log.warn('usage', 'could not read the usage from Claude Code', errText(err))
      return snapshot
    })
    .finally(() => {
      pending = null
    })
  return pending
}

export function startUsagePolling(config: () => Config): void {
  if (timer) clearInterval(timer)
  void refreshUsage(config())
  timer = setInterval(() => void refreshUsage(config()), POLL)
}
