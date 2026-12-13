import { useState } from 'react'
import { RotateCw } from 'lucide-react'
import { useStore } from '../store'
import { cx, fmtTime } from './common'
import { AGENTS } from './settings/fields'

function Window({ title, used, resets, threshold }: {
  title: string
  used: number | null | undefined
  resets: number | null | undefined
  threshold: number | null
}): JSX.Element {
  const pct = used == null ? null : Math.round(used * 100)
  const color = pct == null ? 'text-zinc-500' : pct >= 100 ? 'text-red-400' :
    threshold != null && used! * 100 >= threshold ? 'text-amber-300' : 'text-white'
  return (
    <div>
      <div className="text-xs text-zinc-500">{title}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className={cx('text-sm font-semibold', color)}>{pct == null ? '—' : `${pct}% used`}</span>
        {resets && <span className="text-xs text-zinc-500">resets {fmtTime(resets)}</span>}
      </div>
      {pct != null && (
        <div className="mt-1.5 h-1 rounded-full bg-white/8">
          <div className="h-1 rounded-full acc-dot" style={{ width: `${Math.min(pct, 100)}%` }} />
        </div>
      )}
    </div>
  )
}

export default function CampaignStats(): JSX.Element {
  const { config, usage, preflight, reportsDir, checkSetup, setUsage } = useStore()
  const [checking, setChecking] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const active = new Set(config?.providerSequence.map((entry) => entry.agent))

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    try {
      setUsage(await window.api.refreshUsage())
    } finally {
      setRefreshing(false)
    }
  }

  const check = async (): Promise<void> => {
    setChecking(true)
    try {
      await checkSetup()
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="mt-3 grid grid-cols-3 gap-3">
      {AGENTS.filter(([agent]) => active.has(agent)).map(([agent, name]) => {
        const status = usage[agent]
        const windows = status?.usage
        return (
          <div key={agent} className="rounded-lg border border-white/8 bg-black/20 px-3 py-2">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
              {name}
              <button onClick={refresh} disabled={refreshing} title="Check provider usage now" className="ml-auto text-zinc-500 hover:text-zinc-200">
                <RotateCw size={13} className={refreshing ? 'animate-spin' : undefined} />
              </button>
            </div>
            {windows ? (
              <div className="mt-2 grid grid-cols-2 gap-3">
                <Window title="Five hours" used={windows.fiveHour} resets={windows.fiveHourResetsAt} threshold={config?.usageThresholds.fiveHour ?? null} />
                <Window title="Seven days" used={windows.sevenDay} resets={windows.sevenDayResetsAt} threshold={config?.usageThresholds.weekly ?? null} />
              </div>
            ) : (
              <div className={cx('mt-2 text-xs', status?.available === false || status?.signedIn === false ? 'text-amber-300' : 'text-zinc-500')}>
                {status?.warning ?? 'Usage pending'}
              </div>
            )}
          </div>
        )
      })}
      <div className="rounded-lg border border-white/8 bg-black/20 px-3 py-2">
        <div className="flex items-center text-xs text-zinc-500">
          Setup
          <button onClick={check} disabled={checking} title="Check the setup now" className="ml-auto hover:text-zinc-200">
            <RotateCw size={13} className={checking ? 'animate-spin' : undefined} />
          </button>
        </div>
        <div
          className={cx(
            'mt-1 text-sm',
            !preflight ? 'text-zinc-400' : preflight.ok ? 'text-emerald-300' : preflight.failure === 'setup' ? 'text-rose-300' : 'text-amber-300'
          )}
          title={preflight?.output || undefined}
        >
          {!preflight ? 'Pending' : preflight.ok ? `Ready, checked ${fmtTime(preflight.at)}` : preflight.message}
        </div>
        <div className="mt-0.5 truncate text-xs text-zinc-500" title={reportsDir}>
          Reports from {reportsDir || 'no repository'}
        </div>
      </div>
    </div>
  )
}
