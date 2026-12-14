import type {
  AgentInfo,
  Campaign,
  Config,
  LogEntry,
  LogLevel,
  McpInfo,
  PlannerState,
  PreflightResult,
  ReportFile,
  ProviderHealthMap,
  Run,
  RunEvent
} from './types'

// The contract between the preload bridge and the renderer. Preload implements it, the renderer
// sees it as window.api. It lives in shared so neither side has to import the other's source.
export interface Api {
  detectAgents(force?: boolean): Promise<AgentInfo[]>

  getConfig(): Promise<Config>
  saveConfig(cfg: Config): Promise<Config>
  pickRepo(): Promise<string | null>
  setUiScale(percent: number): void

  listRuns(): Promise<Run[]>
  runNow(label?: string): Promise<{ ok: boolean; run?: Run; error?: string }>
  cancelRun(runId: string): Promise<boolean>

  getCampaign(): Promise<Campaign | null>
  startCampaign(until: number): Promise<Campaign>
  stopCampaign(): Promise<Campaign | null>
  stopCampaignAfterTask(on: boolean): Promise<Campaign | null>
  onCampaignChanged(cb: () => void): () => void
  onConfigChanged(cb: () => void): () => void

  lastPreflight(): Promise<{ result: PreflightResult | null; reportsDir: string }>
  runPreflight(): Promise<PreflightResult>
  mcpInfo(): Promise<McpInfo>
  getUsage(): Promise<ProviderHealthMap>
  refreshUsage(all?: boolean): Promise<ProviderHealthMap>
  onUsageChanged(cb: () => void): () => void

  getPlanner(): Promise<PlannerState>
  sendToPlanner(text: string): Promise<PlannerState>
  approvePlan(plan: string): Promise<PlannerState>
  cancelPlanner(): Promise<void>
  resetPlanner(): Promise<PlannerState>
  onPlannerChanged(cb: (state: PlannerState) => void): () => void

  listReports(): Promise<ReportFile[]>
  readReport(path: string): Promise<string>
  readPlan(): Promise<string>
  writePlan(content: string): Promise<{ ok: boolean; error?: string }>

  minimize(): void
  toggleMaximize(): void
  closeWindow(): void
  isMaximized(): Promise<boolean>
  onMaximizeChange(cb: (max: boolean) => void): () => void

  onRunEvent(cb: (ev: RunEvent) => void): () => void
  onRunsChanged(cb: () => void): () => void

  listLogs(): Promise<LogEntry[]>
  clearLogs(): Promise<void>
  revealLogFile(): Promise<void>
  writeLog(level: LogLevel, message: string, detail?: string): void
  onLogEntry(cb: (entry: LogEntry) => void): () => void
}
