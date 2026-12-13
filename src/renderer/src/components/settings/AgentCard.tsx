import { ArrowDown, ArrowUp, Plus, RotateCw, Trash2 } from 'lucide-react'
import type { AgentKind, ProviderEntry, UsageThresholds } from '@shared/types'
import { useStore } from '../../store'
import { AGENTS, field, label, type AgentCardProps } from './fields'
import ModelFields from './ModelFields'
import Section from './Section'

interface Props extends AgentCardProps {
  detecting: boolean
  detect: () => Promise<void>
}

const icon = 'rounded-md p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-30'

export default function AgentCard({ draft, update, agents, detecting, detect }: Props): JSX.Element {
  const health = useStore((state) => state.usage)
  const entries = draft.providerSequence

  const changeEntry = (index: number, patch: Partial<ProviderEntry>): void => {
    update({ providerSequence: entries.map((entry, i) => i === index ? { ...entry, ...patch } : entry) })
  }
  const newEntry = (agent: AgentKind): ProviderEntry => ({
    agent,
    model: agents?.find((info) => info.kind === agent)?.models[0]?.id ?? '',
    reasoningEffort: null
  })
  const move = (from: number, to: number): void => {
    const next = [...entries]
    const [entry] = next.splice(from, 1)
    next.splice(to, 0, entry)
    update({ providerSequence: next })
  }
  const setThreshold = (key: keyof UsageThresholds, value: string): void => {
    update({ usageThresholds: { ...draft.usageThresholds, [key]: value === '' ? null : Math.min(100, Math.max(0, Number(value))) } })
  }

  return (
    <Section title="Provider priority" className="col-span-2" action={
      <button
        type="button"
        onClick={() => update({ providerSequence: [...entries, newEntry(entries.at(-1)?.agent === 'claude' ? 'codex' : 'claude')] })}
        className="flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/5"
      >
        <Plus size={14} /> Add provider
      </button>
    }>
      <div className="space-y-3">
        {entries.map((entry, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] items-start gap-2 rounded-lg border border-white/8 p-3">
            <label className="min-w-0">
              <span className={`${label} block truncate leading-4`} title={index === 0 ? 'Preferred provider' : 'Fallback provider'}>
                {index === 0 ? 'Preferred' : 'Fallback'}
              </span>
              <select
                className={`${field} select-field mt-1`}
                value={entry.agent}
                onChange={(e) => changeEntry(index, newEntry(e.target.value as AgentKind))}
              >
                {AGENTS.map(([agent, name]) => <option key={agent} value={agent}>{name}</option>)}
              </select>
            </label>
            <ModelFields
              kind={entry.agent}
              info={agents?.find((info) => info.kind === entry.agent) ?? null}
              model={entry.model}
              effort={entry.reasoningEffort}
              onModel={(model, reasoningEffort) => changeEntry(index, { model, reasoningEffort })}
              onEffort={(reasoningEffort) => changeEntry(index, { reasoningEffort })}
              allowDefault
            />
            <div className="flex gap-0.5 pt-6">
              <button type="button" className={icon} title="Move up" aria-label="Move up" disabled={index === 0} onClick={() => move(index, index - 1)}><ArrowUp size={15} /></button>
              <button type="button" className={icon} title="Move down" aria-label="Move down" disabled={index === entries.length - 1} onClick={() => move(index, index + 1)}><ArrowDown size={15} /></button>
              <button type="button" className={icon} title="Remove provider" aria-label="Remove provider" disabled={entries.length === 1} onClick={() => update({ providerSequence: entries.filter((_, i) => i !== index) })}><Trash2 size={15} /></button>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-5 border-t border-white/8 pt-4">
        <h3 className="text-sm font-medium text-white">New-task usage caps</h3>
        <p className="mt-1 text-xs text-zinc-400">Both providers use these caps against their own usage.</p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          {([['fiveHour', 'Five-hour cap'], ['weekly', 'Weekly cap']] as const).map(([key, name]) => (
            <label key={key}>
              <span className={label}>{name}</span>
              <span className="relative mt-1 block">
                <input
                  type="number" min={0} max={100}
                  className={`${field} pr-7`}
                  value={draft.usageThresholds[key] ?? ''}
                  placeholder="Off"
                  onChange={(e) => setThreshold(key, e.target.value)}
                  title="Percent used before skipping new tasks. Clear the value to turn this cap off."
                />
                <span className="pointer-events-none absolute right-3 top-2 text-sm text-zinc-500">%</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-white">Provider setup</h3>
        <button type="button" onClick={() => void detect()} disabled={detecting} className="flex items-center gap-1.5 text-xs text-zinc-300 hover:text-white" title="Check sign-in and refresh models and usage">
          <RotateCw size={13} className={detecting ? 'animate-spin' : undefined} /> Verify providers
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
      {AGENTS.map(([agent, name]) => {
        const pathKey = agent === 'claude' ? 'claudePath' : 'codexPath'
        const status = health[agent]
        const info = agents?.find((entry) => entry.kind === agent)
        const warning = status?.available === false || status?.signedIn === false
        return (
          <div key={agent} className="min-w-0 rounded-lg border border-white/8 p-3">
            <div className="mb-1 text-sm text-zinc-200">
              {name}
            </div>
            <div className={warning || info?.available === false ? 'mb-2 text-xs text-amber-300' : 'mb-2 text-xs text-zinc-500'}>
              {warning ? status.warning : info?.available === false ? info.note : status?.signedIn ? 'Signed in' : 'Sign-in unverified'}
            </div>
            <label>
              <span className={label}>CLI path</span>
              <input className={`${field} mt-1`} value={draft[pathKey]} placeholder={agent} onChange={(e) => update({ [pathKey]: e.target.value })} />
            </label>
          </div>
        )
      })}
      </div>
    </Section>
  )
}
