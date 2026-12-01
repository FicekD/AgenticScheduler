import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { basename, dirname, join } from 'path'
import type { Config, ReportFile } from '../shared/types'
import { reportsPath } from './preflight'
import { errText, log } from './log'

// Keep a real, visible file in the target repository even before anyone has written a plan.
// This also gives agents and MCP clients a stable path to inspect.
export function ensurePlanFile(cfg: Config): string | null {
  if (!cfg.repoPath) return null
  const p = join(cfg.repoPath, cfg.planPath)
  if (!existsSync(p)) {
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, '', 'utf-8')
    log.info('plan', 'created empty plan', p)
  }
  return p
}

export function readPlan(cfg: Config): string {
  if (!cfg.repoPath) return ''
  try {
    const p = ensurePlanFile(cfg)
    return p ? readFileSync(p, 'utf-8') : ''
  } catch (err) {
    log.debug('plan', 'could not read or create the plan file', errText(err))
    return ''
  }
}

export function writePlan(cfg: Config, content: string): void {
  if (!cfg.repoPath) throw new Error('No repository set.')
  const p = ensurePlanFile(cfg)
  if (!p) throw new Error('No repository set.')
  writeFileSync(p, content, 'utf-8')
  log.info('plan', `saved plan (${content.length} chars)`, p)
}

export function listReports(cfg: Config): ReportFile[] {
  const dir = reportsPath(cfg)
  if (!cfg.repoPath || !existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .map((name) => {
      const full = join(dir, name)
      return { name, path: full, mtime: statSync(full).mtimeMs }
    })
    .sort((a, b) => b.mtime - a.mtime)
}

// By name only, so a caller can't read files outside the reports folder.
export function readReport(cfg: Config, name: string): string {
  const report = listReports(cfg).find((r) => r.name === basename(name))
  if (!report) throw new Error(`There is no report called "${name}".`)
  return readFileSync(report.path, 'utf-8')
}
