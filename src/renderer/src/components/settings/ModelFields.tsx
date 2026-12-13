import type { AgentInfo, AgentKind } from '@shared/types'
import { field, label } from './fields'

const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

interface Props {
  info: AgentInfo | null
  kind: AgentKind
  model: string
  effort: string | null
  onModel: (id: string, effort: string | null) => void
  onEffort: (effort: string | null) => void
  disabled?: boolean
  allowDefault?: boolean // an empty model leaves the choice to the CLI
  defaultModelLabel?: string
  labels?: [string, string]
}

// Model and reasoning effort, both offered from what the installed CLI reports.
export default function ModelFields({
  info,
  kind,
  model,
  effort,
  onModel,
  onEffort,
  disabled,
  allowDefault,
  defaultModelLabel = "The CLI's default",
  labels = ['Model', 'Reasoning effort']
}: Props): JSX.Element {
  const models = info?.models ?? []
  // A model the CLI no longer advertises (or a hand-edited config) must still show as selected.
  // Claude Code takes the same effort levels for every model, so a custom id inherits them.
  const customEfforts = kind === 'claude' ? (models[0]?.efforts ?? []) : []
  const known = models.some((m) => m.id === model) || (allowDefault && !model)
  const options = known
    ? models
    : [{ id: model, label: `${model} (custom)`, efforts: customEfforts, defaultEffort: null }, ...models]
  const selected = options.find((m) => m.id === model)
  const efforts = model ? (selected?.efforts ?? []) : customEfforts

  const pickModel = (id: string): void => {
    const next = options.find((m) => m.id === id)?.efforts ?? customEfforts
    onModel(id, effort && next.includes(effort) ? effort : null)
  }

  return (
    <>
      <label className="min-w-0">
        <span className={`${label} block truncate leading-4`} title={labels[0]}>{labels[0]}</span>
        {models.length === 0 ? (
          <input
            className={`${field} mt-1`}
            value={model}
            disabled={disabled}
            onChange={(e) => onModel(e.target.value, effort)}
            placeholder={allowDefault ? defaultModelLabel : 'model name'}
          />
        ) : (
          <select className={`${field} select-field mt-1`} value={model} disabled={disabled} onChange={(e) => pickModel(e.target.value)}>
            {allowDefault && <option value="">{defaultModelLabel}</option>}
            {options.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        )}
        {info?.note && info.available && <span className="mt-1 block text-xs text-amber-400">{info.note}</span>}
      </label>
      <label className="min-w-0">
        <span className={`${label} block truncate leading-4`} title={labels[1]}>{labels[1]}</span>
        <select
          className={`${field} select-field mt-1`}
          value={effort ?? ''}
          disabled={disabled || efforts.length === 0}
          onChange={(e) => onEffort(e.target.value || null)}
        >
          <option value="">{efforts.length === 0 ? 'Not offered by this model' : 'Default (the agent decides)'}</option>
          {efforts.map((e) => (
            <option key={e} value={e}>
              {title(e)}
              {e === selected?.defaultEffort ? ' (default)' : ''}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}
