import { cx } from '../common'

export interface Choice<T extends string> {
  value: T
  title: string
  description: string
}

// Options that need a sentence each to be understood.
export default function Choices<T extends string>({
  choices,
  value,
  onChange
}: {
  choices: Choice<T>[]
  value: T
  onChange: (value: T) => void
}): JSX.Element {
  return (
    <div className="space-y-2">
      {choices.map((c) => (
        <label
          key={c.value}
          className={cx(
            'flex cursor-pointer gap-3 rounded-lg border px-3 py-2.5',
            value === c.value ? 'acc-border acc-soft-15' : 'border-white/8 hover:bg-white/[0.03]'
          )}
        >
          <input type="radio" checked={value === c.value} onChange={() => onChange(c.value)} className="mt-0.5 h-4 w-4 shrink-0 acc-check" />
          <span className="min-w-0">
            <span className="block text-sm text-white">{c.title}</span>
            <span className="block text-xs leading-relaxed text-zinc-400">{c.description}</span>
          </span>
        </label>
      ))}
    </div>
  )
}
