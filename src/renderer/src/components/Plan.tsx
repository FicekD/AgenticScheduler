import { useState } from 'react'
import { cx } from './common'
import PlanEditor from './PlanEditor'
import PlannerChat from './PlannerChat'

type Mode = 'manual' | 'agentic'

const MODES: Array<[Mode, string]> = [
  ['manual', 'Manual'],
  ['agentic', 'Agentic']
]

export default function Plan(): JSX.Element {
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem('planMode') as Mode) || 'manual')

  const pick = (m: Mode): void => {
    localStorage.setItem('planMode', m)
    setMode(m)
  }

  return (
    <div className="flex h-full flex-col gap-4 p-6">
      <div>
        <h1 className="text-xl font-semibold text-white">Plan</h1>
        <div className="mt-3 inline-flex rounded-lg border border-white/10 p-0.5">
          {MODES.map(([m, name]) => (
            <button
              key={m}
              onClick={() => pick(m)}
              className={cx('rounded-md px-4 py-1.5 text-sm', mode === m ? 'acc-soft text-white' : 'text-zinc-400 hover:text-zinc-200')}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      {mode === 'manual' ? <PlanEditor /> : <PlannerChat />}
    </div>
  )
}
