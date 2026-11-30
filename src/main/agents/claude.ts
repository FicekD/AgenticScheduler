import type { AgentAdapter } from './types'

export const claude: AgentAdapter = {
  label: 'Claude Code',

  bin: (cfg) => cfg.claudePath || 'claude',

  args: (cfg, resumeId) => {
    const args = [
      '-p',
      '--model',
      cfg.model,
      '--permission-mode',
      'bypassPermissions',
      '--output-format',
      'stream-json',
      '--verbose'
    ]
    if (resumeId) args.push('--resume', resumeId)
    if (cfg.reasoningEffort) args.push('--effort', cfg.reasoningEffort)
    if (cfg.maxBudgetUsd && cfg.maxBudgetUsd > 0) {
      args.push('--max-budget-usd', String(cfg.maxBudgetUsd))
    }
    return args
  },

  createParser: (run, emit) => (line) => {
    let obj: any
    try {
      obj = JSON.parse(line)
    } catch {
      return
    }
    switch (obj.type) {
      case 'system':
        if (obj.subtype === 'init') {
          run.sessionId = obj.session_id ?? null
          emit('status', `session started (${obj.session_id ?? '?'})`)
        }
        break
      case 'assistant': {
        const content = obj.message?.content ?? []
        for (const block of content) {
          if (block.type === 'text' && block.text?.trim()) {
            emit('assistant', block.text.trim())
          } else if (block.type === 'tool_use') {
            const name = block.name ?? 'tool'
            const hint = block.input?.description || block.input?.command || block.input?.prompt
            emit('tool', hint ? `${name} — ${String(hint).slice(0, 120)}` : name)
          }
        }
        break
      }
      case 'rate_limit_event': {
        const info = obj.rate_limit_info ?? {}
        const windows = info.unifiedWindows ?? {}
        const resetsAt = typeof info.resetsAt === 'number' ? info.resetsAt * 1000 : null
        const windowReset = (key: string): number | null => {
          const t = windows[key]?.resetsAt ?? windows[key]?.resets_at
          if (typeof t === 'number') return t * 1000
          return info.rateLimitType === key ? resetsAt : (run.rateLimit?.[key === 'five_hour' ? 'fiveHourResetsAt' : 'sevenDayResetsAt'] ?? null)
        }
        run.rateLimit = {
          status: info.status ?? 'unknown',
          type: info.rateLimitType ?? null,
          resetsAt,
          fiveHour: windows.five_hour?.utilization ?? null,
          sevenDay: windows.seven_day?.utilization ?? null,
          fiveHourResetsAt: windowReset('five_hour'),
          sevenDayResetsAt: windowReset('seven_day')
        }
        if (info.status === 'rejected') emit('error', `usage limit reached (${info.rateLimitType ?? 'unknown window'})`)
        break
      }
      case 'result': {
        run.costUsd = typeof obj.total_cost_usd === 'number' ? obj.total_cost_usd : run.costUsd
        run.numTurns = typeof obj.num_turns === 'number' ? obj.num_turns : run.numTurns
        if (typeof obj.result === 'string') run.summary = obj.result.slice(-4000)
        if (obj.is_error && obj.result) emit('error', String(obj.result).slice(0, 1000))
        emit('result', obj.subtype ? `result: ${obj.subtype}` : 'result')
        break
      }
      default:
        break
    }
  }
}
