import { app } from 'electron'
import { spawn, ChildProcess } from 'child_process'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import type { ChatMessage, Config, PlannerState, Run } from '../shared/types'
import { renderTemplate } from '../shared/prompt'
import { adapterFor, resolveBin, shellQuote } from './agents'
import type { Emit } from './agents/types'
import { sendToUi } from './ui'
import { killTree } from './proc'
import { writePlan } from './plan'
import { errText, log } from './log'

const PROPOSAL = /<proposed_plan>([\s\S]*?)<\/proposed_plan>/gi

// Runs as a Claude Code PreToolUse hook while planning: reading is allowed, everything that could
// change the repository or the tracker is refused until the owner approves the plan.
const GUARD = `let d = ''
process.stdin.on('data', (c) => (d += c)).on('end', () => {
  const { tool_name: name = '', tool_input: input = {} } = JSON.parse(d || '{}')
  const READ = ['Read', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch', 'TodoWrite', 'Agent', 'Task', 'Skill']
  const tool = name.split('__').pop()
  const readMcp = name.startsWith('mcp__') && /(^|_)(get|list|search|read|query|find|fetch|show|view|describe|status)(_|$)/i.test(tool)
  const cmd = String(input.command || '')
  const readBash = name === 'Bash' && !/[>;&|\`$]/.test(cmd) &&
    /^\\s*(git\\s+(log|status|diff|show|branch|rev-parse|ls-files|blame|remote)\\b|ls|dir|cat|head|tail|rg|grep|find|wc|tree|pwd)\\b/.test(cmd)
  if (READ.includes(name) || readMcp || readBash) return
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
    permissionDecisionReason: 'Planning is read-only until the owner approves the plan. Put your proposal in <proposed_plan> tags instead.' } }))
})
`

let state: PlannerState = { sessionId: null, agent: null, repoPath: null, messages: [], proposal: null, phase: 'idle' }
let child: ChildProcess | null = null

function statePath(): string {
  return join(app.getPath('userData'), 'planner.json')
}

function persist(): void {
  try {
    writeFileSync(statePath(), JSON.stringify(state, null, 2))
  } catch (err) {
    log.error('planner', 'could not write planner.json', errText(err))
  }
  sendToUi('planner:changed', state)
}

function push(role: ChatMessage['role'], text: string): void {
  state = { ...state, messages: [...state.messages, { id: randomUUID(), role, text, ts: Date.now() }] }
  persist()
}

export function loadPlanner(): void {
  if (!existsSync(statePath())) return
  try {
    // A conversation that was mid-turn when the app closed can be continued, but not that turn.
    state = { ...JSON.parse(readFileSync(statePath(), 'utf-8')), phase: 'idle' }
  } catch (err) {
    log.warn('planner', 'planner.json is unreadable, starting a new conversation', errText(err))
  }
}

export function getPlanner(): PlannerState {
  return state
}

export function resetPlanner(): PlannerState {
  if (child) killTree(child)
  state = { sessionId: null, agent: null, repoPath: null, messages: [], proposal: null, phase: 'idle' }
  persist()
  return state
}

export function cancelPlanner(): void {
  if (child) killTree(child)
}

function guardSettings(): string {
  const dir = app.getPath('userData')
  const guard = join(dir, 'planner-guard.js')
  const settings = join(dir, 'planner-settings.json')
  writeFileSync(guard, GUARD)
  // The hook runs this app's own executable as Node (ELECTRON_RUN_AS_NODE), so Node need not be installed.
  const slash = (p: string): string => p.split('\\').join('/')
  const command = `"${slash(process.execPath)}" "${slash(guard)}"`
  writeFileSync(settings, JSON.stringify({ hooks: { PreToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command }] }] } }))
  return settings
}

function introPrompt(cfg: Config, request: string): string {
  return `You are helping the owner of this repository plan work for an unattended coding agent. A scheduler
will later run sessions of that agent back to back, each working on one item. Every session receives
the prompt below, so set the work up in the form that prompt expects: the plan file, or items on the
project's tracker.

<run_prompt>
${renderTemplate(cfg)}
</run_prompt>

How this conversation works:
- Talk with the owner until you understand what they want. Read the repository, the plan file and the
  tracker as much as you need. You can only read for now: changing files, committing or creating
  tracker items is blocked until the owner approves your plan.
- Keep each item small enough for one session, give it a clear check for when it is done, and order
  the items so each one builds on the ones before it.
- When you have a complete proposal, put it between <proposed_plan> and </proposed_plan>: exactly the
  items you would create, or for a plan file its full new content. The owner either approves it or
  asks for changes; after changes, propose again in full.
- Don't start implementing anything.

The owner's first message:

${request}`
}

function approvePrompt(cfg: Config, plan: string): string {
  return `The owner approved the plan below, and the scheduler has already saved it to ${cfg.planPath}. Set it
up now, exactly as approved, where the unattended sessions will look for it as the run prompt describes.
If they read the plan file, bring ${cfg.planPath} into the form the run prompt expects without changing
its content. If they read the project's tracker, create the items there and leave the plan file as it is.
Don't implement the items themselves and don't commit. When you are done, reply with a short summary
of what you created.

<approved_plan>
${plan.trim()}
</approved_plan>`
}

function turn(cfg: Config, prompt: string, readOnly: boolean): void {
  const agent = adapterFor(cfg.agent)
  const base = agent.args(cfg, state.sessionId)
  const args = !readOnly
    ? base
    : cfg.agent === 'claude'
      ? [...base, '--settings', `"${guardSettings()}"`]
      : base.flatMap((a) => (a === '--dangerously-bypass-approvals-and-sandbox' ? ['-c', 'sandbox_mode=read-only'] : [a]))

  const run = { sessionId: state.sessionId, summary: null, rateLimit: null } as unknown as Run
  let said = ''
  const onEvent: Emit = (kind, text, details) => {
    if (kind === 'assistant') {
      said += `\n${text}`
      const shown = text.replace(PROPOSAL, '').trim()
      if (shown) push('assistant', shown)
    } else if (kind === 'tool') {
      const preview = details?.detail?.replace(/\s+/g, ' ').slice(0, 120)
      push('tool', preview && !text.includes(' — ') ? `${text} — ${preview}` : text)
    } else if (kind === 'error') push('error', text)
  }
  const parse = agent.createParser(run, onEvent)

  log.info('planner', `${readOnly ? 'planning' : 'setting up the approved plan'} with ${agent.label} (${cfg.model})`, state.sessionId ?? 'new session')
  const proc = spawn(shellQuote(resolveBin(cfg.agent, cfg)), args, {
    cwd: cfg.repoPath,
    shell: true,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  })
  child = proc
  let buf = ''
  proc.stdout.setEncoding('utf-8').on('data', (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) parse(line)
    }
  })
  let stderr = ''
  proc.stderr.setEncoding('utf-8').on('data', (c: string) => (stderr = (stderr + c).slice(-2000)))

  const done = (code: number | null): void => {
    if (child !== proc) return
    child = null
    if (buf.trim()) parse(buf.trim())
    const proposals = [...said.matchAll(PROPOSAL)]
    const proposal = proposals.length ? proposals[proposals.length - 1][1].trim() : null
    if (code !== 0 && !said.trim()) push('error', stderr.trim().slice(-600) || `the agent stopped (exit ${code ?? '?'})`)
    state = {
      ...state,
      sessionId: run.sessionId ?? state.sessionId,
      proposal: readOnly ? proposal : null,
      phase: 'idle'
    }
    if (!readOnly && code === 0) push('status', 'The approved plan is set up.')
    persist()
  }
  proc.on('close', done)
  proc.on('error', (err) => {
    push('error', `could not start ${agent.label}: ${err.message}`)
    done(null)
  })
  proc.stdin.end(prompt)
}

export function sendToPlanner(cfg: Config, text: string): PlannerState {
  if (state.phase !== 'idle') throw new Error('The agent is still working on the last message.')
  if (!cfg.repoPath) throw new Error('Choose a repository in Settings first.')
  // A conversation belongs to one repository and one agent; anything else starts a new one.
  if (state.repoPath !== cfg.repoPath || (state.agent && state.agent !== cfg.agent)) resetPlanner()
  const first = !state.sessionId
  state = { ...state, repoPath: cfg.repoPath, agent: cfg.agent, phase: 'thinking' }
  push('user', text)
  turn(cfg, first ? introPrompt(cfg, text) : text, true)
  return state
}

export function approvePlan(cfg: Config, plan: string): PlannerState {
  if (state.phase !== 'idle') throw new Error('The agent is still working.')
  if (!state.sessionId) throw new Error('There is no conversation to continue.')
  if (!plan.trim()) throw new Error('The plan is empty.')
  writePlan(cfg, `${plan.trim()}\n`)
  state = { ...state, phase: 'applying', proposal: null }
  push('status', 'You approved the plan. The agent is setting it up.')
  turn(cfg, approvePrompt(cfg, plan), false)
  return state
}
