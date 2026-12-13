import type { HandoffMode, ProviderSettings } from '@shared/types'
import { AGENTS, type AgentCardProps } from './fields'
import Choices, { type Choice } from './Choices'
import ModelFields from './ModelFields'
import Section from './Section'

const MODES: Choice<HandoffMode>[] = [
  {
    value: 'note',
    title: 'Handoff note',
    description: 'A lightweight model summarizes the unfinished task for the next run.'
  },
  {
    value: 'resume',
    title: 'Resume the session',
    description: 'The next run continues the interrupted conversation.'
  },
  {
    value: 'compact',
    title: 'Compact, then resume',
    description: 'Summarize the conversation before resuming the session.'
  }
]

export default function HandoffCard({ draft, update, agents }: AgentCardProps): JSX.Element {
  return (
    <Section title="Handoff between runs" className="col-span-2">
      <p className="-mt-2 mb-3 text-xs text-zinc-400">Choose how a provider continues its own session. When providers switch, the incoming provider receives a temporary summary with links to the saved transcripts.</p>
      <Choices choices={MODES} value={draft.handoff} onChange={(handoff) => update({ handoff })} />
      {AGENTS.map(([agent, name]) => {
        const options = draft.providers[agent]
        const changeModel = (patch: Partial<ProviderSettings>): void =>
          update({ providers: { ...draft.providers, [agent]: { ...options, ...patch } } })
        return (
          <div key={agent} className="mt-4 grid grid-cols-2 gap-3 border-t border-white/8 pt-3">
            <h3 className="col-span-2 text-sm font-medium text-zinc-200">{name}</h3>
            <ModelFields
              kind={agent}
              info={agents?.find((info) => info.kind === agent) ?? null}
              model={options.handoffModel}
              effort={options.handoffEffort}
              onModel={(handoffModel, handoffEffort) => changeModel({ handoffModel, handoffEffort })}
              onEffort={(handoffEffort) => changeModel({ handoffEffort })}
              allowDefault
              defaultModelLabel="Automatic lightweight model"
              labels={['Handoff model', 'Handoff reasoning effort']}
            />
          </div>
        )
      })}
    </Section>
  )
}
