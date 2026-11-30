import { spawn } from 'child_process'

export function git(repo: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd: repo, windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf-8').on('data', (c: string) => (out += c))
    child.stderr.setEncoding('utf-8').on('data', (c: string) => (err += c))
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new Error(`git ${args[0]} failed: ${err.trim() || `exit ${code}`}`))
    )
    child.stdin.end(input ?? '')
  })
}

export async function isGitRepo(repo: string): Promise<boolean> {
  try {
    return (await git(repo, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true'
  } catch {
    return false
  }
}

// Tips of all local branches, so commits made on any branch during a run can be found afterwards,
// even when the agent switched or created branches.
export async function branchTips(repo: string): Promise<string[]> {
  const out = await git(repo, ['for-each-ref', 'refs/heads', '--format=%(objectname)'])
  return out.split('\n').map((s) => s.trim()).filter(Boolean)
}

export async function commitsSince(repo: string, tips: string[]): Promise<string[]> {
  const out = await git(repo, ['log', '--branches', '--format=%h %s', '--stdin'], tips.map((t) => `^${t}\n`).join(''))
  return out.split('\n').map((s) => s.trim()).filter(Boolean)
}

export async function workingState(repo: string): Promise<string> {
  const parts = await Promise.all([
    git(repo, ['branch', '--show-current']).catch(() => '?'),
    git(repo, ['status', '--short']).catch(() => ''),
    git(repo, ['diff', '--stat', 'HEAD']).catch(() => ''),
    git(repo, ['log', '--oneline', '-10']).catch(() => '')
  ])
  return [
    `Current branch: ${parts[0].trim() || '(detached)'}`,
    `git status --short:\n${parts[1].trim() || '(clean)'}`,
    `Uncommitted diff:\n${parts[2].trim() || '(none)'}`,
    `Last commits:\n${parts[3].trim()}`
  ].join('\n\n')
}
