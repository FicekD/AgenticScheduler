import { useCallback, useEffect, useRef, useState } from 'react'
import { Save } from 'lucide-react'
import type { AgentInfo, Config } from '@shared/types'
import { useStore } from '../store'
import ThemePicker from './ThemePicker'
import AgentCard from './settings/AgentCard'
import ProjectCard from './settings/ProjectCard'
import HandoffCard from './settings/HandoffCard'
import BranchesCard from './settings/BranchesCard'
import PromptCard from './settings/PromptCard'
import McpCard from './settings/McpCard'
import AppearanceCard from './settings/AppearanceCard'

export default function Settings(): JSX.Element {
  const { config, saveConfig } = useStore()
  const [draft, setDraft] = useState<Config | null>(config)
  const [saved, setSaved] = useState(false)
  const [agents, setAgents] = useState<AgentInfo[] | null>(null)
  const [detecting, setDetecting] = useState(false)

  useEffect(() => setDraft((prev) => prev ?? config), [config])

  const detect = useCallback(async (force: boolean): Promise<void> => {
    setDetecting(true)
    try {
      setAgents(await window.api.detectAgents(force))
    } finally {
      setDetecting(false)
    }
  }, [])

  useEffect(() => void detect(false), [detect])

  // The repository and the daily window are changed elsewhere, so a save from here keeps their
  // current values instead of the ones this draft started with.
  const persist = useCallback(
    (d: Config): Promise<void> => {
      const current = useStore.getState().config
      return saveConfig(current ? { ...d, repoPath: current.repoPath, daily: current.daily } : d)
    },
    [saveConfig]
  )

  // Persist every change automatically so settings survive between runs.
  const firstPass = useRef(true)
  useEffect(() => {
    if (!draft) return
    if (firstPass.current) {
      firstPass.current = false
      return
    }
    const t = setTimeout(() => void persist(draft), 500)
    return () => clearTimeout(t)
  }, [draft])

  if (!draft) return <div className="p-6 text-zinc-500">Loading your settings…</div>

  const update = (patch: Partial<Config>): void => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev))
    setSaved(false)
  }

  const save = async (): Promise<void> => {
    await persist(draft)
    setSaved(true)
    setTimeout(() => setSaved(false), 1800)
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="relative z-30 flex shrink-0 items-center justify-between px-6 pb-4 pt-6">
        <div>
          <h1 className="text-xl font-semibold text-white">Settings</h1>
          <p className="text-sm text-zinc-400">The agent, how runs hand over to each other and how they are briefed</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5">
            <input
              type="checkbox"
              checked={draft.startAtLogin}
              onChange={(e) => update({ startAtLogin: e.target.checked })}
              className="h-4 w-4 acc-check"
            />
            Start at login
          </label>
          <ThemePicker value={draft.theme} onChange={(k) => update({ theme: k })} />
          <button onClick={save} className="flex items-center gap-2 rounded-lg acc-solid px-4 py-2 text-sm font-medium text-white">
            <Save size={16} /> {saved ? 'Saved' : 'Save'}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-6 pb-6">
        <div className="grid grid-cols-3 gap-4">
          <AgentCard draft={draft} update={update} agents={agents} detecting={detecting} detect={detect} />
          <ProjectCard draft={draft} update={update} />
          <HandoffCard draft={draft} update={update} agents={agents} />
          <BranchesCard draft={draft} update={update} />
          <PromptCard draft={draft} update={update} />
          <McpCard draft={draft} update={update} />
          <AppearanceCard draft={draft} update={update} />
        </div>
      </div>
    </div>
  )
}
