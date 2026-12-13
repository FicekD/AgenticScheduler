import { spawn } from 'child_process'
import { createInterface } from 'readline'
import type { UsageSnapshot } from '../../shared/types'
import { shellQuote } from './detect'
import { killTree } from '../proc'

interface Window {
  usedPercent: number
  windowDurationMins: number | null
  resetsAt: number | null
}

export function readCodexUsage(bin: string): Promise<UsageSnapshot | null> {
  return new Promise((resolve) => {
    const child = spawn(shellQuote(bin), ['app-server'], { shell: true, windowsHide: true })
    const lines = createInterface({ input: child.stdout })
    const timer = setTimeout(() => finish(null), 15_000)
    let finished = false

    function finish(usage: UsageSnapshot | null): void {
      if (finished) return
      finished = true
      clearTimeout(timer)
      lines.close()
      child.stdin.end()
      killTree(child)
      resolve(usage)
    }

    lines.on('line', (line) => {
      let reply: { id?: number; result?: { rateLimits?: { primary?: Window; secondary?: Window } }; error?: unknown }
      try {
        reply = JSON.parse(line)
      } catch {
        return
      }
      if (reply.id === 0) {
        if (reply.error) return finish(null)
        child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`)
        child.stdin.write(`${JSON.stringify({ id: 1, method: 'account/rateLimits/read' })}\n`)
      }
      if (reply.id !== 1) return
      const windows = reply.result?.rateLimits
      const limits = [windows?.primary, windows?.secondary]
      const five = limits.find((w) => w?.windowDurationMins === 300)
      const week = limits.find((w) => w?.windowDurationMins === 10_080)
      finish(five || week ? {
        at: Date.now(),
        fiveHour: typeof five?.usedPercent === 'number' ? five.usedPercent / 100 : null,
        fiveHourResetsAt: five?.resetsAt ? five.resetsAt * 1000 : null,
        sevenDay: typeof week?.usedPercent === 'number' ? week.usedPercent / 100 : null,
        sevenDayResetsAt: week?.resetsAt ? week.resetsAt * 1000 : null
      } : null)
    })
    child.stderr.resume()
    child.on('error', () => finish(null))
    child.on('close', () => finish(null))
    child.stdin.on('error', () => finish(null))
    child.stdin.write(`${JSON.stringify({ id: 0, method: 'initialize', params: {
      clientInfo: { name: 'agentic-scheduler', version: '1.0.0' }
    } })}\n`)
  })
}
