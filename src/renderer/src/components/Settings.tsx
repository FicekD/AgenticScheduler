import { useCallback, useEffect, useState } from 'react'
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
  const { config, saveConfig, setUsage } = useStore()
  const [changes, setChanges] = useState<Partial<Config>>({})
  const [saved, setSaved] = useState(false)
  const [agents, setAgents] = useState<AgentInfo[] | null>(null)
  const [detecting, setDetecting] = useState(false)

  const detect = useCallback(async (force: boolean): Promise<void> => {
    setDetecting(true)
    try {
      setAgents(await window.api.detectAgents(force))
    } finally {
      setDetecting(false)
    }
  }, [])

  useEffect(() => void detect(false), [detect])

  const persist = useCallback(
    async (patch: Partial<Config>): Promise<void> => {
      const current = useStore.getState().config
      if (!current || Object.keys(patch).length === 0) return
      await saveConfig({ ...current, ...patch })
      setChanges((pending) => Object.fromEntries(
        Object.entries(pending).filter(([key, value]) => patch[key as keyof Config] !== value)
      ))
    },
    [saveConfig]
  )

  useEffect(() => {
    if (Object.keys(changes).length === 0) return
    const t = setTimeout(() => void persist(changes), 500)
    return () => clearTimeout(t)
  }, [changes, persist])

  if (!config) return <div className="p-6 text-zinc-500">Loading your settings…</div>
  const draft = { ...config, ...changes }

  const update = (patch: Partial<Config>): void => {
    setChanges((prev) => ({ ...prev, ...patch }))
    setSaved(false)
  }

  const save = async (): Promise<void> => {
    await persist(changes)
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
          <AgentCard draft={draft} update={update} agents={agents} detecting={detecting} detect={async () => {
            await persist(changes)
            await Promise.all([detect(true), window.api.refreshUsage(true).then(setUsage)])
          }} />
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
