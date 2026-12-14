export type RunStatus =
  | 'running'
  | 'completed'
  | 'blocked'
  | 'partial'
  | 'limit'
  | 'no-progress'
  | 'error'
  | 'cancelled'
  | 'incomplete' // the app closed while the run was going; older runs also used it for "no report"

// Continuous mode starts on its own every day at start and runs until end ("HH:MM" local).
export interface DailyWindow {
  enabled: boolean
  start: string
  end: string
}

export type AgentKind = 'claude' | 'codex'

export interface ProviderEntry {
  agent: AgentKind
  model: string
  reasoningEffort: string | null
}

export interface ProviderSettings {
  handoffModel: string
  handoffEffort: string | null
}

export interface UsageThresholds {
  fiveHour: number | null // percent used; null disables the threshold
  weekly: number | null
}

export interface ProviderHealth {
  checkedAt: number
  available: boolean | null
  signedIn: boolean | null
  warning: string | null
  usage: UsageSnapshot | null
}

export type ProviderHealthMap = Partial<Record<AgentKind, ProviderHealth>>

// note: a cheap model writes a handoff note from the interrupted run, the next prompt carries it.
// resume: continue the interrupted session. compact: compact that session first, then continue it.
export type HandoffMode = 'note' | 'resume' | 'compact'

export type BranchPolicy = 'item' | 'campaign'

export interface AgentModel {
  id: string // value passed to --model / -m
  label: string
  description: string | null
  efforts: string[] // reasoning levels this model accepts; empty = not selectable
  defaultEffort: string | null
}

export interface AgentInfo {
  kind: AgentKind
  label: string
  available: boolean
  version: string | null
  models: AgentModel[]
  note: string | null // why the model list is empty / how to fix it
}

export interface Config extends ProviderEntry {
  configVersion: number
  repoPath: string
  claudePath: string
  codexPath: string
  providerSequence: ProviderEntry[]
  providers: Record<AgentKind, ProviderSettings>
  usageThresholds: UsageThresholds
  reportsDir: string // relative to repo
  planPath: string // relative to repo
  autoGitignorePlanDirectory: boolean // write * to <plan directory>/.gitignore
  maxBudgetUsd: number | null // Claude Code only
  daily: DailyWindow
  promptTemplate: string
  branchPolicy: BranchPolicy
  campaignBranch: string
  preflightCommand: string // run in the repo before every run, non-zero exit postpones it
  handoff: HandoffMode
  handoffAgent: AgentKind
  handoffModel: string // empty = the CLI's default
  handoffEffort: string | null
  startAtLogin: boolean
  windowOpacity: number // percent, 50..100
  uiScale: number // 75 | 100 | 125
  theme: string // accent theme key: teal | red | amber | violet | slate | green
  apiPort: number // local HTTP API on 127.0.0.1, 0 turns it off
}

export type ConfigPatch = Omit<Partial<Config>, 'providers' | 'usageThresholds'> & {
  providers?: Partial<Record<AgentKind, Partial<ProviderSettings>>>
  usageThresholds?: Partial<UsageThresholds>
}

// What Claude Code last reported about the subscription's usage windows.
export interface RateLimit {
  status: string // allowed | allowed_warning | rejected
  type: string | null // five_hour | seven_day | ...
  resetsAt: number | null // epoch ms, for the window named in type
  fiveHour: number | null // utilization 0..1
  sevenDay: number | null
  fiveHourResetsAt?: number | null
  sevenDayResetsAt?: number | null
}

// The subscription's usage as Claude Code reports it on /usage.
export interface UsageSnapshot {
  at: number
  fiveHour: number | null // utilization 0..1
  fiveHourResetsAt: number | null
  sevenDay: number | null
  sevenDayResetsAt: number | null
}

export interface PreflightResult {
  ok: boolean
  at: number
  // setup: the repository or reports directory is missing, nothing will work until someone fixes it.
  // command: the configured preflight command failed, which may pass again later.
  failure: 'setup' | 'command' | null
  message: string
  output: string
  reportsDir: string // absolute path the runner watches
}

// Back-to-back runs until a deadline, pausing over usage limits.
export interface Campaign {
  active: boolean
  startedAt: number
  until: number // epoch ms, no run starts after this
  maxRuns: number | null
  nextAt: number | null // when the next run is due
  waitingReason?: string | null
  failures: number // consecutive runs that errored or made no progress
  preflightFailures: number // consecutive failed preflight commands
  runs: number
  stopAfterTask: boolean // ends the campaign once the current or next task is closed
  stopReason: string | null
}

export type ResultKind = 'done' | 'blocked' | 'partial' | 'stop'

export interface Run {
  id: string
  slotId: string | null
  label: string
  repoPath?: string
  agent?: AgentKind
  model?: string
  reasoningEffort?: string | null
  providerPath?: string
  taskId?: string
  manual?: boolean
  didWork?: boolean
  providerFailure?: 'login' | 'cli' | 'entry' | null
  startedAt: number
  endedAt: number | null
  status: RunStatus
  exitCode: number | null
  sessionId: string | null
  reportCreated: boolean
  newReports: string[]
  changedReports: string[] // new or rewritten during the run
  outcome: ResultKind | null // from the SCHEDULER_RESULT line
  item: string | null
  commits: number | null
  commitSubjects: string[]
  handoff: 'resumed' | 'compacted' | 'note' | 'provider-switch' | null
  costUsd: number | null
  numTurns: number | null
  error: string | null
  summary?: string | null // the agent's final message
  rateLimit?: RateLimit | null
}

export type RunEventKind =
  | 'status'
  | 'assistant'
  | 'tool'
  | 'tool-result'
  | 'result'
  | 'stderr'
  | 'error'

export interface RunEventDetails {
  detail?: string
  toolId?: string
  toolResult?: { failed: boolean; exitCode?: number }
}

export interface RunEvent extends RunEventDetails {
  runId: string
  ts: number
  kind: RunEventKind
  text: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'tool' | 'error' | 'status'
  text: string
  ts: number
}

// The planning chat. The agent can only read until the owner approves its proposal.
export interface PlannerState {
  sessionId: string | null
  agent: AgentKind | null
  repoPath: string | null
  messages: ChatMessage[]
  proposal: string | null // the latest plan waiting for approval
  phase: 'idle' | 'thinking' | 'applying'
}

export interface McpInfo {
  port: number
  url: string | null
  token: string
  listening: boolean
  error: string | null
}

export interface ReportFile {
  name: string
  path: string
  mtime: number
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export const LOG_LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error']

export interface LogEntry {
  ts: number
  level: LogLevel
  scope: string // which part of the app spoke: runner, scheduler, config, …
  message: string
  detail?: string
}
