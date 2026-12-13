import { create } from 'zustand'
import type { Campaign, Config, LogEntry, LogLevel, PreflightResult, Run, RunEvent, ReportFile, UsageSnapshot } from '@shared/types'

interface LogLine extends RunEvent {
  id: number
}

let nextLogId = 0

interface AppState {
  config: Config | null
  campaign: Campaign | null
  preflight: PreflightResult | null
  usage: UsageSnapshot | null
  reportsDir: string
  runs: Run[]
  reports: ReportFile[]
  log: LogLine[]
  appLogs: LogEntry[]
  logLevel: LogLevel // lowest severity shown in the Logs tab
  activeRunId: string | null
  refreshAll: () => Promise<void>
  refreshRuns: () => Promise<void>
  refreshReports: () => Promise<void>
  refreshCampaign: () => Promise<void>
  checkSetup: () => Promise<void>
  setUsage: (usage: UsageSnapshot | null) => void
  saveConfig: (cfg: Config) => Promise<void>
  runNow: () => Promise<string | null>
  pushLog: (ev: RunEvent) => void
  clearLog: () => void
  pushAppLog: (entry: LogEntry) => void
  clearAppLogs: () => Promise<void>
  setLogLevel: (level: LogLevel) => void
}

export const useStore = create<AppState>((set, get) => ({
  config: null,
  campaign: null,
  preflight: null,
  usage: null,
  reportsDir: '',
  runs: [],
  reports: [],
  log: [],
  appLogs: [],
  logLevel: 'info',
  activeRunId: null,

  refreshAll: async () => {
    const [config, campaign, pre, runs, reports, appLogs, usage] = await Promise.all([
      window.api.getConfig(),
      window.api.getCampaign(),
      window.api.lastPreflight(),
      window.api.listRuns(),
      window.api.listReports(),
      window.api.listLogs(),
      window.api.getUsage()
    ])
    const active = runs.find((r) => r.status === 'running')?.id ?? null
    set({ config, campaign, runs, reports, appLogs, usage, activeRunId: active, preflight: pre.result, reportsDir: pre.reportsDir })
  },

  refreshRuns: async () => {
    const [runs, pre] = await Promise.all([window.api.listRuns(), window.api.lastPreflight()])
    const active = runs.find((r) => r.status === 'running')?.id ?? null
    set({ runs, activeRunId: active, preflight: pre.result, reportsDir: pre.reportsDir })
    void get().refreshReports()
  },

  refreshReports: async () => {
    set({ reports: await window.api.listReports() })
  },

  refreshCampaign: async () => {
    const [campaign, pre] = await Promise.all([window.api.getCampaign(), window.api.lastPreflight()])
    set({ campaign, preflight: pre.result, reportsDir: pre.reportsDir })
  },

  setUsage: (usage) => set({ usage }),

  checkSetup: async () => {
    const preflight = await window.api.runPreflight()
    set({ preflight, reportsDir: preflight.reportsDir })
  },

  saveConfig: async (cfg) => {
    const saved = await window.api.saveConfig(cfg)
    set({ config: saved })
    void get().refreshRuns()
  },

  runNow: async () => {
    const res = await window.api.runNow('Manual')
    if (!res.ok) return res.error ?? 'Failed to start run'
    const runId = res.run?.id
    if (runId) set((s) => ({ log: s.log.filter((line) => line.runId === runId) }))
    void get().refreshRuns()
    return null
  },

  pushLog: (ev) => {
    if (ev.runId === 'scheduler' || ev.runId === get().activeRunId || get().activeRunId === null) {
      set((s) => {
        if (ev.kind === 'tool-result' && ev.toolId) {
          const index = s.log.findIndex(
            (line) => line.kind === 'tool' && line.runId === ev.runId && line.toolId === ev.toolId
          )
          if (index >= 0) {
            const log = s.log.slice()
            const call = log[index]
            log[index] = { ...call, detail: ev.detail || call.detail, toolResult: ev.toolResult }
            return { log }
          }
        }
        return { log: [...s.log.slice(-400), { ...ev, id: ++nextLogId }] }
      })
    }
  },

  clearLog: () => set({ log: [] }),

  pushAppLog: (entry) => set((s) => ({ appLogs: [...s.appLogs.slice(-1999), entry] })),

  clearAppLogs: async () => {
    await window.api.clearLogs()
    set({ appLogs: [] })
  },

  setLogLevel: (level) => set({ logLevel: level })
}))
