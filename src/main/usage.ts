import { execFile, spawn } from 'child_process'
import type { AgentKind, Config, ProviderHealth, ProviderHealthMap, UsageSnapshot } from '../shared/types'
import { resolveBin, shellQuote } from './agents'
import { readCodexUsage } from './agents/codexUsage'
import { killTree } from './proc'
import { sendToUi } from './ui'
import { errText, log } from './log'

const POLL = 5 * 60_000
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

let timer: NodeJS.Timeout | null = null
const health = new Map<string, ProviderHealth>()
const pending = new Map<string, Promise<ProviderHealth>>()

function keyFor(agent: AgentKind, cfg: Config): string {
  return `${agent}:${resolveBin(agent, cfg)}`
}

export function getUsage(cfg: Config): ProviderHealthMap {
  return { claude: health.get(keyFor('claude', cfg)), codex: health.get(keyFor('codex', cfg)) }
}

// "resets Dec 1, 1:40am (Europe/Prague)" or "resets 9pm": the next such moment in local time.
export function parseReset(text: string): number | null {
  const m = /(?:resets?(?: at)?|try again at)\s+(?:([a-z]{3})[a-z]*\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text)
  if (!m) return null
  const hour = (Number(m[3]) % 12) + (m[5].toLowerCase() === 'pm' ? 12 : 0)
  if (Number(m[3]) < 1 || Number(m[3]) > 12 || Number(m[4] ?? 0) > 59) return null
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

// In print mode /usage can return session costs instead of subscription windows.
function askClaude(cfg: Config): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(shellQuote(resolveBin('claude', cfg)), ['-p', '--output-format', 'json', '--no-session-persistence'], {
      shell: true,
      windowsHide: true
    })
    let out = ''
    child.stdout.setEncoding('utf-8').on('data', (c: string) => (out += c))
    const t = setTimeout(() => killTree(child), 15_000)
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
    child.stdin.on('error', reject)
    child.stdin.end('/usage')
  })
}

async function readClaudeUsage(cfg: Config): Promise<UsageSnapshot | null> {
  try {
    const output = await askClaude(cfg)
    if (/showing last-known usage/i.test(output)) return null
    const five = parseWindow(output, /current session/i)
    const all = parseWindow(output, /current week \(all models\)/i)
    const week = all.used != null ? all : parseWindow(output, /current week/i)
    if (five.used != null || week.used != null) {
      return {
        at: Date.now(),
        fiveHour: five.used,
        fiveHourResetsAt: five.resetsAt,
        sevenDay: week.used,
        sevenDayResetsAt: week.resetsAt
      }
    }
  } catch (err) {
    log.debug('usage', 'could not read Claude Code usage', errText(err))
  }
  return null
}

function checkLogin(agent: AgentKind, bin: string): Promise<Pick<ProviderHealth, 'available' | 'signedIn'>> {
  const args = agent === 'claude' ? ['auth', 'status'] : ['login', 'status']
  return new Promise((resolve) => {
    execFile(shellQuote(bin), args, { shell: true, windowsHide: true, timeout: 10_000 }, (err, stdout, stderr) => {
      const output = `${stdout}\n${stderr}`
      if (err?.code === 'ENOENT' || err?.code === 127 || /not recognized as an internal|command not found|: not found/i.test(output)) {
        resolve({ available: false, signedIn: null })
      } else if (agent === 'claude') {
        let loggedIn: boolean | null = null
        try {
          const parsed = JSON.parse(stdout)
          if (typeof parsed.loggedIn === 'boolean') loggedIn = parsed.loggedIn
        } catch { /* Older Claude versions may not support auth status. */ }
        resolve({ available: err?.killed ? null : true, signedIn: loggedIn })
      } else {
        const signedIn = /not logged in/i.test(output) ? false : !err ? true : null
        resolve({ available: err?.killed ? null : true, signedIn })
      }
    })
  })
}

export function refreshProvider(cfg: Config, agent: AgentKind, force = false): Promise<ProviderHealth> {
  const key = keyFor(agent, cfg)
  const current = health.get(key)
  const now = Date.now()
  const resetPassed = [current?.usage?.fiveHourResetsAt, current?.usage?.sevenDayResetsAt]
    .some((reset) => reset != null && reset <= now && reset > (current?.usage?.at ?? 0))
  if (pending.has(key)) return pending.get(key)!
  if (!force && current && now - current.checkedAt < POLL && !resetPassed) return Promise.resolve(current)
  const bin = resolveBin(agent, cfg)
  const request = checkLogin(agent, bin).then(async (login): Promise<ProviderHealth> => {
    const label = agent === 'claude' ? 'Claude Code' : 'Codex'
    let usage: UsageSnapshot | null = null
    if (login.available !== false) {
      if (agent === 'claude') usage = await readClaudeUsage(cfg)
      else if (login.signedIn !== false) usage = await readCodexUsage(bin)
    }
    const signedIn = usage ? true : login.signedIn
    const warning = login.available === false ? `${label} CLI unavailable` :
      signedIn === false ? `${label} CLI reports no sign-in` :
      usage ? null : 'Usage unavailable'
    const updated = health.get(key)
    if (updated && updated !== current) return updated
    const snapshot = { ...login, signedIn, checkedAt: Date.now(), warning, usage }
    health.set(key, snapshot)
    sendToUi('usage:changed')
    return snapshot
  }).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

export function warnProvider(cfg: Config, agent: AgentKind, failure: 'login' | 'cli'): void {
  const key = keyFor(agent, cfg)
  const label = agent === 'claude' ? 'Claude Code' : 'Codex'
  health.set(key, {
    checkedAt: Date.now(),
    available: failure === 'cli' ? false : true,
    signedIn: failure === 'login' ? false : null,
    usage: null,
    warning: failure === 'login' ? `${label} needs you to sign in again` : `${label} CLI unavailable`
  })
  sendToUi('usage:changed')
}

export async function refreshUsage(cfg: Config, force = false, all = false): Promise<ProviderHealthMap> {
  const agents = all ? ['claude', 'codex'] as const : [...new Set(cfg.providerSequence.map((entry) => entry.agent))]
  await Promise.all(agents.map((agent) => refreshProvider(cfg, agent, force)))
  return getUsage(cfg)
}

export function startUsagePolling(config: () => Config): void {
  if (timer) clearInterval(timer)
  void refreshUsage(config())
  timer = setInterval(() => void refreshUsage(config()), POLL)
}
