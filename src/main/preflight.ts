import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import type { Config, PreflightResult } from '../shared/types'
import { isGitRepo } from './git'
import { log } from './log'
import { killTree } from './proc'

const COMMAND_TIMEOUT = 2 * 60_000

let last: PreflightResult | null = null

export function lastPreflight(): PreflightResult | null {
  return last
}

export function reportsPath(cfg: Config): string {
  return join(cfg.repoPath || '', cfg.reportsDir)
}

function runCommand(command: string, cwd: string): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true })
    let output = ''
    const collect = (c: Buffer): void => {
      output = (output + c.toString()).slice(-4000)
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const timer = setTimeout(() => {
      output += `\n(timed out after ${COMMAND_TIMEOUT / 1000}s)`
      killTree(child)
    }, COMMAND_TIMEOUT)
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ code: null, output: err.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, output })
    })
  })
}

export async function runPreflight(cfg: Config): Promise<PreflightResult> {
  const reportsDir = reportsPath(cfg)
  const result = (failure: PreflightResult['failure'], message: string, output = ''): PreflightResult => {
    last = { ok: failure === null, at: Date.now(), failure, message, output: output.trim(), reportsDir }
    if (failure) log.warn('preflight', message, output.trim() || undefined)
    else log.debug('preflight', message)
    return last
  }

  if (!cfg.repoPath || !existsSync(cfg.repoPath)) {
    return result('setup', `The repository "${cfg.repoPath || '(not set)'}" does not exist.`)
  }
  if (!(await isGitRepo(cfg.repoPath))) {
    return result('setup', `${cfg.repoPath} is not a git repository.`)
  }
  if (!existsSync(reportsDir)) {
    return result('setup', `The reports folder ${reportsDir} does not exist. Create it or fix the path in Settings.`)
  }
  const command = cfg.preflightCommand.trim()
  if (!command) return result(null, 'setup is fine, no preflight command configured')

  const { code, output } = await runCommand(command, cfg.repoPath)
  if (code !== 0) return result('command', `The preflight command failed (exit ${code ?? '?'}).`, output)
  return result(null, 'setup is fine and the preflight command passed', output)
}
