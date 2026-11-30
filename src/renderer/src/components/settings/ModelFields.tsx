import type { AgentInfo, AgentKind } from '@shared/types'
import { field, label } from './fields'

const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

interface Props {
  info: AgentInfo | null
  kind: AgentKind
  model: string
  effort: string | null
  onModel: (id: string) => void
  onEffort: (effort: string | null) => void
  disabled?: boolean
  allowDefault?: boolean // an empty model leaves the choice to the CLI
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
    onModel(id)
    const next = options.find((m) => m.id === id)?.efforts ?? customEfforts
    if (effort && !next.includes(effort)) onEffort(null)
  }

  return (
    <>
      <div>
        <div className={label}>{labels[0]}</div>
        {models.length === 0 && info?.available ? (
          <input
            className={`${field} mt-1`}
            value={model}
            disabled={disabled}
            onChange={(e) => onModel(e.target.value)}
            placeholder={allowDefault ? "the CLI's default" : 'model name'}
          />
        ) : (
          <select className={`${field} select-field mt-1`} value={model} disabled={disabled} onChange={(e) => pickModel(e.target.value)}>
            {allowDefault && <option value="">The CLI's default</option>}
            {options.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        )}
        {info?.note && info.available && <div className="mt-1 text-xs text-amber-400">{info.note}</div>}
      </div>
      <div>
        <div className={label}>{labels[1]}</div>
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
      </div>
    </>
  )
}
