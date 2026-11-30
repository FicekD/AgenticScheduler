import { field, label, type CardProps } from './fields'
import Section from './Section'

export default function AppearanceCard({ draft, update }: CardProps): JSX.Element {
  return (
    <Section title="Appearance">
      <div className="space-y-4">
        <div>
          <div className={label}>UI scale</div>
          <select
            className={`${field} select-field mt-1`}
            value={draft.uiScale}
            onChange={(e) => {
              const v = Number(e.target.value)
              update({ uiScale: v })
              window.api.setUiScale(v)
            }}
          >
            <option value={75}>75%</option>
            <option value={100}>100%</option>
            <option value={125}>125%</option>
          </select>
        </div>
        <div>
          <div className="flex items-center justify-between">
            <span className={label}>Window opacity</span>
            <span className="text-xs text-zinc-400">{draft.windowOpacity}%</span>
          </div>
          <input
            type="range"
            min={50}
            max={100}
            step={5}
            value={draft.windowOpacity}
            onChange={(e) => update({ windowOpacity: Number(e.target.value) })}
            className="mt-2 w-full acc-check"
          />
        </div>
      </div>
    </Section>
  )
}
