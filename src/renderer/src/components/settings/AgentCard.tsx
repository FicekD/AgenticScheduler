import { RotateCw } from 'lucide-react'
import type { AgentKind } from '@shared/types'
import { AGENTS, field, label, type AgentCardProps } from './fields'
import ModelFields from './ModelFields'
import Section from './Section'

interface Props extends AgentCardProps {
  detecting: boolean
  detect: (force: boolean) => Promise<void>
}

export default function AgentCard({ draft, update, agents, detecting, detect }: Props): JSX.Element {
  const info = agents?.find((a) => a.kind === draft.agent) ?? null

  // Each agent has its own models and effort levels, carrying the old ones over is nonsense.
  const setAgent = (kind: AgentKind): void => {
    const next = agents?.find((a) => a.kind === kind)?.models[0]
    update({ agent: kind, model: next?.id ?? '', reasoningEffort: null })
  }

  const pathKey = draft.agent === 'claude' ? 'claudePath' : 'codexPath'

  return (
    <Section title="Agent" className="col-span-2">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className={label}>Agent</div>
          <select className={`${field} select-field mt-1`} value={draft.agent} onChange={(e) => setAgent(e.target.value as AgentKind)}>
            {AGENTS.map(([kind, name]) => (
              <option key={kind} value={kind}>
                {name}
              </option>
            ))}
          </select>
          <div className="mt-1 text-xs text-zinc-500">
            {detecting && 'Looking for the CLI…'}
            {!detecting && info?.available && `Found ${info.version}`}
            {!detecting && info && !info.available && <span className="text-amber-400">{info.note}</span>}
          </div>
        </div>
        <div>
          <div className={label}>CLI path</div>
          <div className="mt-1 flex gap-2">
            <input
              className={field}
              value={draft[pathKey]}
              onChange={(e) => update({ [pathKey]: e.target.value })}
              onBlur={() => void detect(true)}
              placeholder={draft.agent}
            />
            <button
              onClick={() => void detect(true)}
              title="Detect the CLI and its models again"
              className="flex shrink-0 items-center gap-2 rounded-lg border border-white/10 px-3 text-sm text-zinc-300 hover:bg-white/5"
            >
              <RotateCw size={15} className={detecting ? 'animate-spin' : undefined} />
            </button>
          </div>
        </div>
        <ModelFields
          info={info}
          kind={draft.agent}
          model={draft.model}
          effort={draft.reasoningEffort}
          onModel={(model) => update({ model })}
          onEffort={(reasoningEffort) => update({ reasoningEffort })}
        />
      </div>
    </Section>
  )
}
