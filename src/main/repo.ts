import { readFileSync, writeFileSync, existsSync } from 'fs'
import { dirname, join } from 'path'
import type { Config } from '../shared/types'
import { errText, log } from './log'

// Keep the ignore rule beside the generated plan, rather than editing the target repository's
// root .gitignore. The directory remains visible in a file browser, but its contents stay
// untracked.
export function ensurePlanDirectoryIgnored(cfg: Config): void {
  if (!cfg.autoGitignorePlanDirectory || !cfg.repoPath || !existsSync(cfg.repoPath)) return
  const directory = dirname(cfg.planPath)
  if (!directory || directory === '.') return
  const gitignore = join(cfg.repoPath, directory, '.gitignore')

  let content = ''
  try {
    content = readFileSync(gitignore, 'utf-8')
  } catch {
    content = ''
  }

  const present = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .some((l) => l === '*')
  if (present) return

  const prefix = content && !content.endsWith('\n') ? '\n' : ''
  try {
    writeFileSync(gitignore, `${content}${prefix}*\n`)
    log.info('repo', 'added * to the plan directory .gitignore', gitignore)
  } catch (err) {
    log.warn('repo', `could not update ${gitignore}`, errText(err))
  }
}
