import type { AgentInfo, AgentKind, Config } from '@shared/types'

export const field =
  'w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none acc-focus'
export const label = 'text-xs font-medium uppercase tracking-wide text-zinc-500'
export const hint = 'mt-1 text-xs text-zinc-500'

export const AGENTS: Array<[AgentKind, string]> = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex']
]

export interface CardProps {
  draft: Config
  update: (patch: Partial<Config>) => void
}

export interface AgentCardProps extends CardProps {
  agents: AgentInfo[] | null
}
