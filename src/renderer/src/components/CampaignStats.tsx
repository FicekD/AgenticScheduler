import { useState } from 'react'
import { RotateCw } from 'lucide-react'
import { useStore } from '../store'
import { cx, fmtTime } from './common'

function Window({
  title,
  used,
  resets,
  action
}: {
  title: string
  used: number | null
  resets: number | null | undefined
  action?: React.ReactNode
}): JSX.Element {
  const pct = used == null ? null : Math.round(used * 100)
  const color = pct == null || pct < 90 ? 'text-white' : pct < 100 ? 'text-amber-300' : 'text-red-400'
  return (
    <div className="rounded-lg border border-white/8 bg-black/20 px-3 py-2">
      <div className="flex items-center gap-2 text-xs text-zinc-500">
        {title}
        {action}
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className={cx('text-lg font-semibold', color)}>
          {pct == null ? 'unknown' : `${pct}% used`}
        </span>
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
  const { runs, usage: live, preflight, reportsDir, checkSetup, setUsage } = useStore()
  const [checking, setChecking] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  // Until Claude Code has been asked, the last figures a run reported are better than nothing.
  const reported = runs.find((r) => r.rateLimit)
  const rl = reported?.rateLimit
  const usage = live ?? (rl && reported
    ? {
        at: reported.endedAt ?? reported.startedAt,
        fiveHour: rl.fiveHour,
        fiveHourResetsAt: rl.fiveHourResetsAt ?? (rl.type === 'five_hour' ? rl.resetsAt : null),
        sevenDay: rl.sevenDay,
        sevenDayResetsAt: rl.sevenDayResetsAt ?? (rl.type === 'seven_day' ? rl.resetsAt : null)
      }
    : null)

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
      <Window
        title="Five-hour window"
        used={usage?.fiveHour ?? null}
        resets={usage?.fiveHourResetsAt}
        action={
          <>
            {usage && <span className="ml-auto">checked {new Date(usage.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>}
            <button onClick={refresh} disabled={refreshing} title="Check the usage now" className={cx(!usage && 'ml-auto', 'hover:text-zinc-200')}>
              <RotateCw size={13} className={refreshing ? 'animate-spin' : undefined} />
            </button>
          </>
        }
      />
      <Window title="Seven-day window" used={usage?.sevenDay ?? null} resets={usage?.sevenDayResetsAt} />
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
          {!preflight ? 'Not checked yet' : preflight.ok ? `Ready, checked ${fmtTime(preflight.at)}` : preflight.message}
        </div>
        <div className="mt-0.5 truncate text-xs text-zinc-500" title={reportsDir}>
          Reports from {reportsDir || 'no repository'}
        </div>
      </div>
    </div>
  )
}
