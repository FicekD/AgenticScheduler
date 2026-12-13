import type { AgentAdapter } from './types'

// `codex exec --json` streams JSONL: thread.started, turn.*, and item.started/updated/completed
// carrying a typed item (agent_message, command_execution, file_change, mcp_tool_call, ...).
function describe(item: any): { text: string; detail?: string } | null {
  switch (item.type) {
    case 'command_execution':
      return { text: 'Command', detail: item.command }
    case 'file_change': {
      const paths = (item.changes ?? []).map((c: any) => c.path).filter(Boolean)
      return { text: 'Edit files', detail: paths.join('\n') }
    }
    case 'mcp_tool_call':
      return {
        text: `${item.server ?? 'mcp'}.${item.tool ?? 'tool'}`,
        detail: item.arguments == null ? undefined : JSON.stringify(item.arguments, null, 2)
      }
    case 'web_search':
      return { text: 'Web search', detail: item.query }
    default:
      return null
  }
}

export const codex: AgentAdapter = {
  label: 'Codex',

  bin: (cfg) => cfg.codexPath || 'codex',

  args: (cfg, resumeId) => {
    const args = [
      'exec',
      ...(resumeId ? ['resume'] : []),
      '--json',
      '--dangerously-bypass-approvals-and-sandbox',
      '--skip-git-repo-check'
    ]
    if (cfg.model) args.push('-m', cfg.model)
    // Unquoted values fail TOML parsing and fall back to a raw string literal, which is what we want
    // here and keeps the shell command line free of nested quotes.
    if (cfg.reasoningEffort) args.push('-c', `model_reasoning_effort=${cfg.reasoningEffort}`)
    if (resumeId) args.push(resumeId)
    args.push('-') // read the prompt from stdin
    return args
  },

  createParser: (run, emit) => {
    const announced = new Set<string>()

    return (line) => {
      let obj: any
      try {
        obj = JSON.parse(line)
      } catch {
        return
      }
      switch (obj.type) {
        case 'thread.started':
          run.sessionId = obj.thread_id ?? null
          emit('status', `session started (${obj.thread_id ?? '?'})`)
          break
        case 'item.started':
        case 'item.updated':
        case 'item.completed': {
          const item = obj.item ?? {}
          if (item.type === 'agent_message') {
            if (obj.type === 'item.completed' && item.text?.trim()) {
              run.summary = item.text.trim().slice(-4000)
              emit('assistant', item.text.trim())
            }
            break
          }
          if (item.type === 'error') {
            emit('error', item.message ?? 'agent error')
            break
          }
          // Tools stream start → completed; announce each item once, as soon as it appears.
          const tool = describe(item)
          if (!tool) break
          if (!announced.has(item.id)) {
            announced.add(item.id)
            emit('tool', tool.text, { toolId: item.id, detail: tool.detail })
          }
          if (obj.type === 'item.completed') {
            announced.delete(item.id)
            const exitCode = typeof item.exit_code === 'number' ? item.exit_code : undefined
            emit('tool-result', tool.text, {
              toolId: item.id,
              toolResult: { failed: item.status === 'failed' || (exitCode != null && exitCode !== 0), exitCode },
              detail: tool.detail
            })
          }
          break
        }
        case 'turn.completed': {
          run.numTurns = (run.numTurns ?? 0) + 1
          const out = obj.usage?.output_tokens
          emit('result', out != null ? `turn complete (${out} output tokens)` : 'turn complete')
          break
        }
        case 'turn.failed':
          emit('error', obj.error?.message ?? 'turn failed')
          break
        case 'error':
          emit('error', obj.message ?? 'error')
          break
        default:
          break
      }
    }
  }
}
