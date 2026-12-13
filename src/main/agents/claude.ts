import type { AgentAdapter } from './types'

export const claude: AgentAdapter = {
  label: 'Claude Code',

  bin: (cfg) => cfg.claudePath || 'claude',

  args: (cfg, resumeId) => {
    const args = [
      '-p',
      '--permission-mode',
      'bypassPermissions',
      '--output-format',
      'stream-json',
      '--verbose'
    ]
    if (cfg.model) args.push('--model', cfg.model)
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
            const { description, ...input } = block.input ?? {}
            const hint = description || input.skill || input.pattern || input.file_path || input.query
            const detail = typeof input.command === 'string'
              ? input.command
              : Object.keys(input).length ? JSON.stringify(input, null, 2) : undefined
            emit('tool', hint ? `${name} — ${hint}` : name, { toolId: block.id, detail })
          }
        }
        break
      }
      case 'user': {
        for (const block of obj.message?.content ?? []) {
          if (block.type !== 'tool_result' || !block.tool_use_id) continue
          emit('tool-result', 'Tool result', {
            toolId: block.tool_use_id,
            toolResult: { failed: block.is_error === true }
          })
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
        if (obj.is_error && obj.result) emit('error', String(obj.result))
        emit('result', obj.subtype ? `result: ${obj.subtype}` : 'result')
        break
      }
      default:
        break
    }
  }
}
