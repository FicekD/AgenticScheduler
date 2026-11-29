import { useState } from 'react'
import { Infinity as Loop, Square } from 'lucide-react'
import { useStore } from '../store'
import { Card, fmtTime } from './common'

function localInput(ts: number): string {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

export default function Continuous(): JSX.Element {
  const { campaign, refreshCampaign } = useStore()
  const [until, setUntil] = useState(() => localInput(Date.now() + 8 * 3_600_000))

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

  if (campaign?.active) {
    const next = campaign.nextAt ? `the next run starts ${fmtTime(campaign.nextAt)}` : 'a run is going'
    return (
      <Card className="flex items-center gap-3 px-4 py-3">
        <Loop size={16} className="acc-text" />
        <span className="text-sm text-zinc-300">
          Working back to back until {fmtTime(campaign.until)}, {next}. {campaign.runs} run(s) so far.
        </span>
        <button
          onClick={stop}
          className="ml-auto flex items-center gap-2 rounded-lg border border-white/10 px-3 py-1.5 text-sm text-zinc-300 hover:bg-white/5"
        >
          <Square size={14} /> Stop
        </button>
      </Card>
    )
  }

  return (
    <Card className="flex items-center gap-3 px-4 py-3">
      <Loop size={16} className="text-zinc-500" />
      <span className="text-sm text-zinc-400">Keep running back to back until</span>
      <input
        type="datetime-local"
        value={until}
        onChange={(e) => setUntil(e.target.value)}
        className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm text-white outline-none acc-focus"
      />
      {campaign?.stopReason && (
        <span className="truncate text-xs text-zinc-600">Last stopped because {campaign.stopReason}.</span>
      )}
      <button onClick={start} className="acc-solid ml-auto rounded-lg px-3 py-1.5 text-sm font-medium text-white">
        Start
      </button>
    </Card>
  )
}
