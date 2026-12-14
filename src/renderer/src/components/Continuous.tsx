import { useState } from 'react'
import { Infinity as Loop, SkipForward, Square } from 'lucide-react'
import type { DailyWindow } from '@shared/types'
import { useStore } from '../store'
import { Card, fmtCountdown, fmtTime } from './common'
import CampaignStats from './CampaignStats'

const FOREVER = 365 * 86_400_000
const timeInput = 'rounded-lg border border-white/10 bg-black/30 px-2 py-0.5 text-sm text-white outline-none acc-focus'

function localInput(ts: number): string {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

function nextMorning(): number {
  const d = new Date()
  d.setHours(8, 0, 0, 0)
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1)
  return d.getTime()
}

const PRESETS: Array<[string, () => number]> = [
  ['Until 08:00', nextMorning],
  ['For 24 hours', () => Date.now() + 86_400_000],
  ['Until I stop it', () => Date.now() + FOREVER]
]

export function deadlineText(until: number): string {
  return until - Date.now() > FOREVER / 2 ? 'until you stop it' : `until ${fmtTime(until)}`
}

export default function Continuous(): JSX.Element {
  const { campaign, config, refreshCampaign, saveConfig } = useStore()
  // A campaign that was stopped early keeps its deadline on offer, so restarting after a fix is one click.
  const [until, setUntil] = useState(() =>
    localInput(campaign && campaign.until > Date.now() ? campaign.until : nextMorning())
  )

  const start = async (): Promise<void> => {
    try {
      await window.api.startCampaign(new Date(until).getTime())
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err))
    }
    void refreshCampaign()
  }

  const stop = async (): Promise<void> => {
    await window.api.stopCampaign()
    void refreshCampaign()
  }

  const toggleStopAfterTask = async (): Promise<void> => {
    await window.api.stopCampaignAfterTask(!campaign?.stopAfterTask)
    void refreshCampaign()
  }

  const daily = config?.daily
  const setDaily = (patch: Partial<DailyWindow>): void => {
    if (config && daily) void saveConfig({ ...config, daily: { ...daily, ...patch } })
  }
  const active = campaign?.active

  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <Loop size={18} className={active ? 'acc-text' : 'text-zinc-500'} />
        {active ? (
          <>
            <div className="min-w-0">
              <div className="text-base font-semibold text-white">Working back to back {deadlineText(campaign.until)}</div>
              <div className="text-sm text-zinc-400">
                {campaign.nextAt ? `${fmtCountdown(campaign.nextAt)} (${fmtTime(campaign.nextAt)})` : 'A run is going'}
                {`, ${campaign.runs}${campaign.maxRuns ? ` of ${campaign.maxRuns}` : ''} tasks closed`}
                {campaign.failures > 0 && `, ${campaign.failures} without progress in a row`}
                {campaign.preflightFailures > 0 && `, preflight failed ${campaign.preflightFailures} time(s)`}
                {campaign.stopAfterTask && ', stopping once this task is closed'}
              </div>
            </div>
            <button
              onClick={toggleStopAfterTask}
              title={campaign.stopAfterTask ? 'Keep working after this task' : 'Let the current task finish, then stop'}
              className={`ml-auto flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm hover:bg-white/5 ${campaign.stopAfterTask ? 'acc-text border-current' : 'border-white/10 text-zinc-300'}`}
            >
              <SkipForward size={14} /> {campaign.stopAfterTask ? 'Keep going' : 'Stop after task'}
            </button>
            <button
              onClick={stop}
              title="Stop now and end the run in progress"
              className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-1.5 text-sm text-rose-300 hover:bg-rose-500/10"
            >
              <Square size={14} /> Stop now
            </button>
          </>
        ) : (
          <>
            <span className="text-base font-semibold text-white">Work back to back until</span>
            <input
              type="datetime-local"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm text-white outline-none acc-focus"
            />
            {PRESETS.map(([label, at]) => (
              <button
                key={label}
                onClick={() => setUntil(localInput(at()))}
                className="rounded-lg border border-white/10 px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/5"
              >
                {label}
              </button>
            ))}
            <button onClick={start} className="acc-solid ml-auto rounded-lg px-4 py-1.5 text-sm font-medium text-white">
              Start
            </button>
          </>
        )}
      </div>

      {!active && campaign?.stopReason && (
        <div className="mt-2 text-sm text-zinc-500">The last campaign stopped because {campaign.stopReason}.</div>
      )}
      {active && campaign.waitingReason && (
        <div className="mt-2 text-xs text-amber-300">{campaign.waitingReason}</div>
      )}

      <CampaignStats />

      {daily && (
        <label className="mt-3 flex items-center gap-2 text-sm text-zinc-400">
          <input
            type="checkbox"
            checked={daily.enabled}
            onChange={(e) => setDaily({ enabled: e.target.checked })}
            className="h-4 w-4 acc-check"
          />
          Start on its own every day from
          <input type="time" value={daily.start} onChange={(e) => e.target.value && setDaily({ start: e.target.value })} className={timeInput} />
          to
          <input type="time" value={daily.end} onChange={(e) => e.target.value && setDaily({ end: e.target.value })} className={timeInput} />
        </label>
      )}
    </Card>
  )
}
