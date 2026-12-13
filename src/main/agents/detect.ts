import { execFile } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import type { AgentInfo, AgentKind, AgentModel, Config } from '../../shared/types'
import { errText, log } from '../log'

const pexec = promisify(execFile)

// Where each CLI installs itself when it is not on PATH.
function fallbackPaths(kind: AgentKind): string[] {
  const local = process.env['LOCALAPPDATA']
  const roaming = process.env['APPDATA']
  const paths: string[] = []
  if (kind === 'claude') {
    paths.push(join(homedir(), '.local', 'bin', 'claude.exe'))
    if (roaming) paths.push(join(roaming, 'npm', 'claude.cmd'))
  } else {
    if (local) paths.push(join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'))
    if (roaming) paths.push(join(roaming, 'npm', 'codex.cmd'))
  }
  return paths
}

export function resolveBin(kind: AgentKind, cfg: Config): string {
  const explicit = (kind === 'claude' ? cfg.claudePath : cfg.codexPath)?.trim()
  if (explicit) return explicit
  return fallbackPaths(kind).find((p) => existsSync(p)) ?? kind
}

// spawn goes through a shell so .cmd/.ps1 shims resolve; a path with spaces must survive that.
export function shellQuote(bin: string): string {
  return bin.includes(' ') && !bin.startsWith('"') ? `"${bin}"` : bin
}

async function cli(bin: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await pexec(shellQuote(bin), args, {
      timeout: 15000,
      windowsHide: true,
      shell: true
    })
    return stdout
  } catch (err) {
    log.debug('agents', `"${bin} ${args.join(' ')}" failed`, errText(err))
    return null
  }
}

const CLAUDE_ALIASES: Array<[string, string]> = [
  ['opus', 'Opus (latest)'],
  ['sonnet', 'Sonnet (latest)'],
  ['haiku', 'Haiku (latest)']
]

// "claude-opus-5-5" -> "Opus 5.5", "claude-haiku-4-5-20251001" -> "Haiku 4.5"
function claudeLabel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-\d{8})?$/.exec(id)
  if (!m) return id
  return `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2].replace('-', '.')}`
}

function claudeVersion(id: string): number {
  const m = /-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id)
  return m ? Number(m[1]) * 100 + Number(m[2] ?? 0) : 0
}

// Claude Code has no "list models" command. The aliases always resolve to the newest model of
// their family; the CLI itself caches the account's extra entitlements (e.g. Fable) and the price
// list of every current model in ~/.claude.json, which is where newly released models show up.
function claudeModels(efforts: string[]): AgentModel[] {
  const model = (id: string, label: string, description: string | null = null): AgentModel => ({
    id,
    label,
    description,
    efforts,
    defaultEffort: null
  })
  const models = CLAUDE_ALIASES.map(([id, label]) => model(id, label))
  try {
    const cache = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf-8'))
    for (const extra of cache.additionalModelOptionsCache ?? []) {
      if (extra?.value && !models.some((m) => m.id === extra.value)) {
        models.push(model(extra.value, extra.label ?? extra.value, extra.description ?? null))
      }
    }
    const known = Object.keys(cache.additionalModelCostsCache ?? {})
      .filter((id) => id.startsWith('claude-') && !models.some((m) => m.id === id))
      .sort((a, b) => claudeVersion(b) - claudeVersion(a) || a.localeCompare(b))
    for (const id of known) models.push(model(id, claudeLabel(id)))
  } catch {
    /* no cache yet, the aliases are enough */
  }
  return models
}

async function detectClaude(cfg: Config): Promise<AgentInfo> {
  const bin = resolveBin('claude', cfg)
  const version = (await cli(bin, ['--version']))?.trim().split('\n')[0] ?? null
  if (!version) {
    return {
      kind: 'claude',
      label: 'Claude Code',
      available: false,
      version: null,
      models: [],
      note: `Could not run "${bin}". Install Claude Code or set the CLI path.`
    }
  }
  // "--effort <level>  Effort level for the current session\n   (low, medium, high, xhigh, max)"
  const help = await cli(bin, ['--help'])
  const match = help?.match(/--effort <level>[^(]*?\(([^)]+)\)/)
  const efforts = match ? match[1].split(',').map((s) => s.trim()).filter(Boolean) : []

  return {
    kind: 'claude',
    label: 'Claude Code',
    available: true,
    version,
    models: claudeModels(efforts),
    note: null
  }
}

// Codex caches the models its account may use, with each model's reasoning levels.
export function codexModels(): AgentModel[] {
  const home = process.env['CODEX_HOME'] || join(homedir(), '.codex')
  const cachePath = join(home, 'models_cache.json')
  if (!existsSync(cachePath)) return []
  try {
    const cache = JSON.parse(readFileSync(cachePath, 'utf-8'))
    return (cache.models ?? [])
      .filter((m: any) => m.slug && m.visibility !== 'hide')
      .sort((a: any, b: any) => (a.priority ?? 999) - (b.priority ?? 999))
      .map((m: any) => ({
        id: m.slug,
        label: m.display_name || m.slug,
        description: m.description ?? null,
        efforts: (m.supported_reasoning_levels ?? []).map((e: any) => e.effort).filter(Boolean),
        defaultEffort: m.default_reasoning_level ?? null
      }))
  } catch (err) {
    log.warn('agents', `could not read ${cachePath}`, errText(err))
    return []
  }
}

async function detectCodex(cfg: Config): Promise<AgentInfo> {
  const bin = resolveBin('codex', cfg)
  const version = (await cli(bin, ['--version']))?.trim().split('\n')[0] ?? null
  if (!version) {
    return {
      kind: 'codex',
      label: 'Codex',
      available: false,
      version: null,
      models: [],
      note: `Could not run "${bin}". Install the Codex CLI or set the CLI path.`
    }
  }
  const models = codexModels()
  return {
    kind: 'codex',
    label: 'Codex',
    available: true,
    version,
    models,
    note: models.length
      ? null
      : 'No model list cached yet: sign in and run codex once, then refresh.'
  }
}

let cache: { paths: string; agents: AgentInfo[] } | null = null

export async function detectAgents(cfg: Config, force = false): Promise<AgentInfo[]> {
  const paths = JSON.stringify([resolveBin('claude', cfg), resolveBin('codex', cfg)])
  if (cache?.paths === paths && !force) return cache.agents
  const agents = await Promise.all([detectClaude(cfg), detectCodex(cfg)])
  cache = { paths, agents }
  for (const info of agents) {
    if (info.available) {
      log.info(
        'agents',
        `${info.label} ${info.version}: ${info.models.length} model(s)`,
        info.models.map((m) => m.id).join(', ') || (info.note ?? '')
      )
    } else {
      log.warn('agents', `${info.label} not available`, info.note ?? undefined)
    }
  }
  return agents
}
