import { contextBridge, ipcRenderer, webFrame } from 'electron'
import type { Api } from '../shared/api'
import type {
  AgentInfo,
  Campaign,
  Config,
  LogEntry,
  LogLevel,
  McpInfo,
  PlannerState,
  PreflightResult,
  Run,
  RunEvent,
  ReportFile,
  ProviderHealthMap
} from '../shared/types'

const api: Api = {
  detectAgents: (force?: boolean): Promise<AgentInfo[]> =>
    ipcRenderer.invoke('agents:detect', force),
  getConfig: (): Promise<Config> => ipcRenderer.invoke('config:get'),
  saveConfig: (cfg: Config): Promise<Config> => ipcRenderer.invoke('config:save', cfg),
  pickRepo: (): Promise<string | null> => ipcRenderer.invoke('config:pickRepo'),
  listRuns: (): Promise<Run[]> => ipcRenderer.invoke('runs:list'),
  runNow: (label?: string): Promise<{ ok: boolean; run?: Run; error?: string }> =>
    ipcRenderer.invoke('runs:runNow', label),
  cancelRun: (runId: string): Promise<boolean> => ipcRenderer.invoke('runs:cancel', runId),
  getCampaign: (): Promise<Campaign | null> => ipcRenderer.invoke('campaign:get'),
  startCampaign: (until: number): Promise<Campaign> => ipcRenderer.invoke('campaign:start', until),
  stopCampaign: (): Promise<Campaign | null> => ipcRenderer.invoke('campaign:stop'),
  stopCampaignAfterTask: (on: boolean): Promise<Campaign | null> => ipcRenderer.invoke('campaign:stopAfterTask', on),
  onCampaignChanged: (cb: () => void): (() => void) => {
    const h = (): void => cb()
    ipcRenderer.on('campaign:changed', h)
    return () => ipcRenderer.removeListener('campaign:changed', h)
  },
  onConfigChanged: (cb: () => void): (() => void) => {
    const h = (): void => cb()
    ipcRenderer.on('config:changed', h)
    return () => ipcRenderer.removeListener('config:changed', h)
  },
  lastPreflight: (): Promise<{ result: PreflightResult | null; reportsDir: string }> =>
    ipcRenderer.invoke('preflight:last'),
  runPreflight: (): Promise<PreflightResult> => ipcRenderer.invoke('preflight:run'),
  mcpInfo: (): Promise<McpInfo> => ipcRenderer.invoke('mcp:info'),
  getUsage: (): Promise<ProviderHealthMap> => ipcRenderer.invoke('usage:get'),
  refreshUsage: (all?: boolean): Promise<ProviderHealthMap> => ipcRenderer.invoke('usage:refresh', all),
  onUsageChanged: (cb: () => void): (() => void) => {
    const h = (): void => cb()
    ipcRenderer.on('usage:changed', h)
    return () => ipcRenderer.removeListener('usage:changed', h)
  },
  getPlanner: (): Promise<PlannerState> => ipcRenderer.invoke('planner:get'),
  sendToPlanner: (text: string): Promise<PlannerState> => ipcRenderer.invoke('planner:send', text),
  approvePlan: (plan: string): Promise<PlannerState> => ipcRenderer.invoke('planner:approve', plan),
  cancelPlanner: (): Promise<void> => ipcRenderer.invoke('planner:cancel'),
  resetPlanner: (): Promise<PlannerState> => ipcRenderer.invoke('planner:reset'),
  onPlannerChanged: (cb: (state: PlannerState) => void): (() => void) => {
    const h = (_e: unknown, state: PlannerState): void => cb(state)
    ipcRenderer.on('planner:changed', h)
    return () => ipcRenderer.removeListener('planner:changed', h)
  },
  listReports: (): Promise<ReportFile[]> => ipcRenderer.invoke('reports:list'),
  readReport: (path: string): Promise<string> => ipcRenderer.invoke('reports:read', path),
  setUiScale: (percent: number): void => webFrame.setZoomFactor(percent / 100),

  readPlan: (): Promise<string> => ipcRenderer.invoke('plan:read'),
  writePlan: (content: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('plan:write', content),

  minimize: (): void => ipcRenderer.send('window:minimize'),
  toggleMaximize: (): void => ipcRenderer.send('window:toggleMaximize'),
  closeWindow: (): void => ipcRenderer.send('window:close'),
  isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized'),
  onMaximizeChange: (cb: (max: boolean) => void): (() => void) => {
    const h = (_e: unknown, max: boolean): void => cb(max)
    ipcRenderer.on('window:maximized', h)
    return () => ipcRenderer.removeListener('window:maximized', h)
  },
  onRunEvent: (cb: (ev: RunEvent) => void): (() => void) => {
    const h = (_e: unknown, ev: RunEvent): void => cb(ev)
    ipcRenderer.on('run:event', h)
    return () => ipcRenderer.removeListener('run:event', h)
  },
  onRunsChanged: (cb: () => void): (() => void) => {
    const h = (): void => cb()
    ipcRenderer.on('runs:changed', h)
    return () => ipcRenderer.removeListener('runs:changed', h)
  },

  listLogs: (): Promise<LogEntry[]> => ipcRenderer.invoke('logs:list'),
  clearLogs: (): Promise<void> => ipcRenderer.invoke('logs:clear'),
  revealLogFile: (): Promise<void> => ipcRenderer.invoke('logs:reveal'),
  writeLog: (level: LogLevel, message: string, detail?: string): void =>
    ipcRenderer.send('logs:write', level, message, detail),
  onLogEntry: (cb: (entry: LogEntry) => void): (() => void) => {
    const h = (_e: unknown, entry: LogEntry): void => cb(entry)
    ipcRenderer.on('log:entry', h)
    return () => ipcRenderer.removeListener('log:entry', h)
  }
}

contextBridge.exposeInMainWorld('api', api)
