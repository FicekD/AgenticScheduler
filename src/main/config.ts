import { app } from 'electron'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import type { Config } from '../shared/types'
import { PLAN_TEMPLATE } from '../shared/prompt'
import { errText, log } from './log'

const CONFIG_VERSION = 4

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
    const merged: Config = normalize({ ...defaults(), ...parsed })
    if ((parsed.configVersion ?? 1) < CONFIG_VERSION) {
      if (!parsed.configVersion) migrateV1(merged)
      if ((parsed.configVersion ?? 1) < 3) migrateSlots(merged, parsed.slots)
      merged.configVersion = CONFIG_VERSION
      writeFileSync(p, JSON.stringify(merged, null, 2))
      log.info('config', `config migrated to version ${CONFIG_VERSION}`, p)
    }
    log.info('config', `loaded config: ${merged.agent} / ${merged.model}`, `${p}, reports in ${merged.reportsDir}`)
    return merged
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
