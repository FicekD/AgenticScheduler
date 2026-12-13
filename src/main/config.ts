import { app } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import type { AgentKind, Config, ConfigPatch, ProviderSettings, UsageThresholds } from '../shared/types'
import { migratePlanTemplate, PLAN_TEMPLATE } from '../shared/prompt'
import { errText, log } from './log'

const CONFIG_VERSION = 6
const DEFAULT_THRESHOLDS: UsageThresholds = { fiveHour: 90, weekly: 95 }

function providerSettings(agent: AgentKind, saved?: ProviderSettings): ProviderSettings {
  return {
    handoffModel: saved?.handoffModel ?? (agent === 'claude' ? 'haiku' : ''),
    handoffEffort: saved?.handoffEffort ?? null
  }
}

function configPath(): string {
  const dir = app.getPath('userData')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return join(dir, 'config.json')
}

function defaults(): Config {
  return {
    configVersion: CONFIG_VERSION,
    repoPath: '',
    agent: 'claude',
    claudePath: 'claude',
    codexPath: 'codex',
    model: 'opus',
    reasoningEffort: null,
    providerSequence: [{ agent: 'claude', model: 'opus', reasoningEffort: null }],
    providers: { claude: providerSettings('claude'), codex: providerSettings('codex') },
    usageThresholds: DEFAULT_THRESHOLDS,
    reportsDir: '.agentic-scheduler/reports',
    planPath: '.agentic-scheduler/PLAN.md',
    autoGitignorePlanDirectory: true,
    maxBudgetUsd: null,
    daily: { enabled: false, start: '22:00', end: '08:00' },
    promptTemplate: PLAN_TEMPLATE,
    branchPolicy: 'item',
    campaignBranch: 'agent/unattended',
    preflightCommand: '',
    handoff: 'note',
    handoffAgent: 'claude',
    handoffModel: 'haiku',
    handoffEffort: null,
    startAtLogin: false,
    windowOpacity: 95,
    uiScale: 100,
    theme: 'teal',
    apiPort: 7317
  }
}

// Configs from before the scheduler kept its files in .agentic-scheduler/ pointed at root-level
// PLAN.md and reports/. Move them only when the old path is gone and the new one is there, so a
// path the user picked on purpose survives.
function migrateV1(cfg: Config): void {
  const moved = (oldRel: string, newRel: string): boolean =>
    !!cfg.repoPath && !existsSync(join(cfg.repoPath, oldRel)) && existsSync(join(cfg.repoPath, newRel))
  if (cfg.planPath === 'PLAN.md' && moved('PLAN.md', '.agentic-scheduler/PLAN.md')) {
    cfg.planPath = '.agentic-scheduler/PLAN.md'
    log.info('config', 'plan path moved to .agentic-scheduler/PLAN.md')
  }
  if (cfg.reportsDir === 'reports' && moved('reports', '.agentic-scheduler/reports')) {
    cfg.reportsDir = '.agentic-scheduler/reports'
    log.info('config', 'reports folder moved to .agentic-scheduler/reports')
  }
}

// Version 2 kept a list of start times, each starting a campaign of some hours. The first enabled
// one becomes the daily window.
function migrateSlots(cfg: Config, slots: Array<{ time: string; hours?: number; enabled: boolean }> | undefined): void {
  const slot = slots?.find((s) => s.enabled)
  if (!slot) return
  const [h, m] = slot.time.split(':').map(Number)
  const end = (h + (slot.hours ?? 10)) % 24
  cfg.daily = { enabled: true, start: slot.time, end: `${String(end).padStart(2, '0')}:${String(m).padStart(2, '0')}` }
  log.info('config', `start time ${slot.time} became the daily window ${cfg.daily.start} to ${cfg.daily.end}`)
}

function normalize(cfg: Config): Config {
  const { slots: _old, ...rest } = cfg as Config & { slots?: unknown }
  // "none" (start fresh) was dropped.
  if (!['note', 'resume', 'compact'].includes(rest.handoff)) rest.handoff = 'note'
  const legacyEntry = { agent: rest.agent, model: rest.model, reasoningEffort: rest.reasoningEffort }
  const entries = Array.isArray(rest.providerSequence) ? rest.providerSequence.filter((entry) =>
    (entry?.agent === 'claude' || entry?.agent === 'codex') && typeof entry.model === 'string') : []
  rest.providerSequence = entries.length ? entries.map(({ agent, model, reasoningEffort }) =>
    ({ agent, model, reasoningEffort: reasoningEffort ?? null })) : [legacyEntry]
  Object.assign(rest, rest.providerSequence[0])
  rest.providers = {
    claude: providerSettings('claude', rest.providers?.claude),
    codex: providerSettings('codex', rest.providers?.codex)
  }
  rest.usageThresholds = { ...DEFAULT_THRESHOLDS, ...rest.usageThresholds }
  const writer = rest.providers[rest.handoffAgent] ?? rest.providers[rest.agent]
  rest.handoffModel = writer.handoffModel
  rest.handoffEffort = writer.handoffEffort
  return rest
}

export function loadConfig(): Config {
  const p = configPath()
  if (!existsSync(p)) {
    const d = defaults()
    writeFileSync(p, JSON.stringify(d, null, 2))
    log.info('config', 'no config found, wrote defaults', p)
    return d
  }
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf-8'))
    const merged: Config = { ...defaults(), ...parsed }
    if (!parsed.usageThresholds) {
      const preferred = parsed.providerSequence?.[0]?.agent ?? merged.agent
      const thresholds = parsed.providers?.[preferred]
      if (thresholds) {
        merged.usageThresholds = {
          fiveHour: thresholds.fiveHourThreshold === undefined ? DEFAULT_THRESHOLDS.fiveHour : thresholds.fiveHourThreshold,
          weekly: thresholds.weeklyThreshold === undefined ? DEFAULT_THRESHOLDS.weekly : thresholds.weeklyThreshold
        }
      }
    }
    if (!parsed.providerSequence) {
      merged.providerSequence = [{ agent: merged.agent, model: merged.model, reasoningEffort: merged.reasoningEffort }]
      merged.providers[merged.handoffAgent] = {
        ...providerSettings(merged.handoffAgent),
        handoffModel: merged.handoffModel,
        handoffEffort: merged.handoffEffort
      }
    }
    const cfg = normalize(merged)
    if ((parsed.configVersion ?? 1) < CONFIG_VERSION) {
      if (!parsed.configVersion) migrateV1(cfg)
      if ((parsed.configVersion ?? 1) < 3) migrateSlots(cfg, parsed.slots)
      if ((parsed.configVersion ?? 1) < 6) cfg.promptTemplate = migratePlanTemplate(cfg.promptTemplate)
      cfg.configVersion = CONFIG_VERSION
      writeFileSync(p, JSON.stringify(cfg, null, 2))
      log.info('config', `config migrated to version ${CONFIG_VERSION}`, p)
    }
    log.info('config', `loaded config: ${cfg.agent} / ${cfg.model}`, `${p}, reports in ${cfg.reportsDir}`)
    return cfg
  } catch (err) {
    log.error('config', 'config is unreadable, falling back to defaults', errText(err))
    return defaults()
  }
}

export function saveConfig(cfg: Config): Config {
  const merged = normalize({ ...defaults(), ...cfg, configVersion: CONFIG_VERSION })
  try {
    writeFileSync(configPath(), JSON.stringify(merged, null, 2))
    log.debug('config', `saved config: ${merged.agent} / ${merged.model}`)
  } catch (err) {
    log.error('config', 'could not write config', errText(err))
  }
  return merged
}

export function mergeConfig(cfg: Config, patch: ConfigPatch): Config {
  const { providers: options, usageThresholds, ...changes } = patch
  const next = { ...cfg, ...changes, usageThresholds: { ...cfg.usageThresholds, ...usageThresholds }, providers: {
    claude: { ...cfg.providers.claude, ...options?.claude },
    codex: { ...cfg.providers.codex, ...options?.codex }
  } }
  if (!patch.providerSequence && ('agent' in patch || 'model' in patch || 'reasoningEffort' in patch)) {
    next.providerSequence = [{ agent: next.agent, model: next.model, reasoningEffort: next.reasoningEffort }, ...cfg.providerSequence.slice(1)]
  }
  if ('handoffModel' in patch) next.providers[next.handoffAgent].handoffModel = next.handoffModel
  if ('handoffEffort' in patch) next.providers[next.handoffAgent].handoffEffort = next.handoffEffort
  return next
}
