import { app } from 'electron'
import { spawn } from 'child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { randomUUID } from 'crypto'
import type { Config, Run } from '../shared/types'
import { listRuns } from './store'
import { resolveBin, shellQuote } from './agents'
import { workingState } from './git'
import { killTree } from './proc'
import { errText, log } from './log'

const KEEP_TRANSCRIPTS = 40
const TRANSCRIPT_TAIL = 60_000
const WRITER_TIMEOUT = 5 * 60_000

function transcriptDir(): string {
  const dir = join(app.getPath('userData'), 'transcripts')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function saveTranscript(runId: string, lines: string[]): void {
  const dir = transcriptDir()
  try {
    writeFileSync(join(dir, `${runId}.log`), lines.join('\n').slice(-200_000))
    const files = readdirSync(dir)
      .map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
    for (const f of files.slice(KEEP_TRANSCRIPTS)) unlinkSync(join(dir, f.name))
  } catch (err) {
    log.warn('handoff', 'could not save the run transcript', errText(err))
  }
}

export type HandoffPlan = { mode: 'resume' | 'compact' | 'note'; previous: Run } | null

// Only a run that left its item unfinished is worth picking up: one that hit the usage limit or
// ended with work committed but not done. Anything else lets the next run start cold.
export function planHandoff(cfg: Config): HandoffPlan {
  const previous = listRuns().find((r) => r.status !== 'running')
  if (!previous || (previous.status !== 'limit' && previous.status !== 'partial')) return null
  if (previous.repoPath && previous.repoPath !== cfg.repoPath) return null
  if (cfg.handoff === 'note') return { mode: 'note', previous }
  // A session can only be continued by the agent that started it; otherwise a note still helps.
  const sameAgent = (previous.agent ?? 'claude') === cfg.agent
  return previous.sessionId && sameAgent ? { mode: cfg.handoff, previous } : { mode: 'note', previous }
}

function runCli(cfg: Config, kind: Config['agent'], args: string[], input: string): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(shellQuote(resolveBin(kind, cfg)), args, { cwd: cfg.repoPath, shell: true, windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf-8').on('data', (c: string) => (out += c))
    child.stderr.setEncoding('utf-8').on('data', (c: string) => (err = (err + c).slice(-2000)))
    const timer = setTimeout(() => killTree(child), WRITER_TIMEOUT)
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, out, err })
    })
    child.stdin.end(input)
  })
}

// Replaces the interrupted session's conversation with a summary, so the run that resumes it keeps
// the thread of the work without carrying all of its context. Claude Code takes /compact in print
// mode. Codex exec has no such command, but a resume with a tiny auto-compact limit compacts during
// its one short turn.
export async function compactSession(cfg: Config, sessionId: string): Promise<void> {
  const model = cfg.model ? (cfg.agent === 'codex' ? ['-m', cfg.model] : ['--model', cfg.model]) : []
  const args =
    cfg.agent === 'codex'
      ? ['exec', 'resume', '--json', '--skip-git-repo-check', '-c', 'model_auto_compact_token_limit=1000', ...model, sessionId, '-']
      : ['-p', '--resume', sessionId, '--output-format', 'json', ...model]
  const input = cfg.agent === 'codex' ? 'The scheduler is compacting this session before it continues. Reply with OK only.' : '/compact'
  const { code, out, err } = await runCli(cfg, cfg.agent, args, input)
  if (code !== 0) throw new Error(`exit ${code ?? '?'}: ${(err || out).trim().slice(-600)}`)
  log.info('handoff', `session ${sessionId} compacted`)
}

function writerArgs(cfg: Config, outFile: string): string[] {
  if (cfg.handoffAgent === 'codex') {
    const args = ['exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-o', `"${outFile}"`]
    if (cfg.handoffModel) args.push('-m', cfg.handoffModel)
    if (cfg.handoffEffort) args.push('-c', `model_reasoning_effort=${cfg.handoffEffort}`)
    return [...args, '-']
  }
  const args = ['-p', '--output-format', 'text', '--no-session-persistence', '--tools', '""']
  if (cfg.handoffModel) args.push('--model', cfg.handoffModel)
  if (cfg.handoffEffort) args.push('--effort', cfg.handoffEffort)
  return args
}

async function callWriter(cfg: Config, prompt: string): Promise<string> {
  const outFile = join(tmpdir(), `agentic-handoff-${randomUUID()}.md`)
  const { code, out, err } = await runCli(cfg, cfg.handoffAgent, writerArgs(cfg, outFile), prompt)
  let text = out
  if (cfg.handoffAgent === 'codex' && existsSync(outFile)) {
    text = readFileSync(outFile, 'utf-8')
    unlinkSync(outFile)
  }
  if (code === 0 && text.trim()) return text.trim()
  throw new Error(`exit ${code ?? '?'}: ${(err || out).trim().slice(-600)}`)
}

export async function writeHandoffNote(cfg: Config, previous: Run): Promise<string> {
  let transcript = ''
  try {
    transcript = readFileSync(join(transcriptDir(), `${previous.id}.log`), 'utf-8').slice(-TRANSCRIPT_TAIL)
  } catch {
    transcript = '(no transcript was kept for this run)'
  }
  const repo = await workingState(cfg.repoPath)
  const facts = [
    `Run: ${previous.label}, ended as ${previous.status}${previous.item ? `, item ${previous.item}` : ''}`,
    `Commits made during the run:\n${previous.commitSubjects.join('\n') || '(none)'}`,
    `The run's final message:\n${previous.summary?.trim() || '(none)'}`,
    repo
  ].join('\n\n')

  const prompt = `You write a handoff note for the next session of an unattended coding agent. The previous
session was interrupted before it finished its item. Below are the facts the scheduler collected and
the tail of the session's transcript.

Write a short Markdown note, under 400 words, for the agent that continues the work: which item it was
working on, what is already done and committed, what was in progress when it stopped, what remains,
and any decision or trap the next session should know about. Only state what the material supports.
Reply with the note and nothing else.

# Facts

${facts}

# Transcript tail

${transcript}`

  let note: string
  try {
    note = await callWriter(cfg, prompt)
    log.info('handoff', `handoff note written by ${cfg.handoffAgent} (${cfg.handoffModel || 'default model'})`, note)
  } catch (err) {
    log.warn('handoff', 'the handoff writer failed, passing on the raw facts instead', errText(err))
    note = facts
  }
  try {
    const dir = join(cfg.repoPath, '.agentic-scheduler')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'handoff.md'), note)
  } catch (err) {
    log.debug('handoff', 'could not keep a copy of the note', errText(err))
  }
  return note
}
