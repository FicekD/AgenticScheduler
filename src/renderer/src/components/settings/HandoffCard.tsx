import type { AgentKind, HandoffMode } from '@shared/types'
import { cx } from '../common'
import { AGENTS, field, hint, label, type AgentCardProps } from './fields'
import Choices, { type Choice } from './Choices'
import ModelFields from './ModelFields'
import Section from './Section'

const MODES: Choice<HandoffMode>[] = [
  {
    value: 'note',
    title: 'Handoff note',
    description:
      "Before the next run starts, a cheap model reads the end of the interrupted run's transcript, its commits and the working tree, and writes a short note. The next run starts with that note in its prompt."
  },
  {
    value: 'resume',
    title: 'Resume the session',
    description:
      'The next run continues the interrupted session itself, so it keeps the full conversation and everything it had read. It also keeps any wrong turn it had taken.'
  },
  {
    value: 'compact',
    title: 'Compact, then resume',
    description:
      'The interrupted session is first compacted, which replaces its conversation with a summary of it. The next run then continues that session, keeping the thread of the work without carrying all of its context.'
  }
]

export default function HandoffCard({ draft, update, agents }: AgentCardProps): JSX.Element {
  const writer = agents?.find((a) => a.kind === draft.handoffAgent) ?? null

  return (
    <Section title="Between runs" className="col-span-2">
      <p className={cx(hint, '-mt-2 mb-3')}>When a run hits the usage limit or leaves its item unfinished, the next run picks the work up this way.</p>
      <Choices choices={MODES} value={draft.handoff} onChange={(handoff) => update({ handoff })} />

      <div className={cx('mt-4 grid grid-cols-3 gap-4', draft.handoff !== 'note' && 'invisible')}>
        <div>
          <div className={label}>Note written by</div>
          <select
            className={`${field} select-field mt-1`}
            value={draft.handoffAgent}
            onChange={(e) => {
              const kind = e.target.value as AgentKind
              update({ handoffAgent: kind, handoffModel: kind === 'claude' ? 'haiku' : '', handoffEffort: null })
            }}
          >
            {AGENTS.map(([kind, name]) => (
              <option key={kind} value={kind}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <ModelFields
          info={writer}
          kind={draft.handoffAgent}
          model={draft.handoffModel}
          effort={draft.handoffEffort}
          onModel={(handoffModel) => update({ handoffModel })}
          onEffort={(handoffEffort) => update({ handoffEffort })}
          allowDefault
          labels={['Note model', 'Note reasoning effort']}
        />
      </div>
    </Section>
  )
}
