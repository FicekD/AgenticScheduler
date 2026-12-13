import type { Config, Run } from './types'

const SESSION_INTRO = `You are the orchestrator for a scheduled, unattended work session running on a rate-limited subscription.`
const WORK_STEP = `3. Work through the target point. Delegate independent work when the repository permits it and
   your provider supports it. Commit meaningful progress so it survives an interruption.`

export const PLAN_TEMPLATE = `${SESSION_INTRO}

## Context you are given
- Working directory: the target repository.
- Plan file: {{PLAN_PATH}}  (numbered points of work, top to bottom; gitignored)
- Reports directory: {{REPORTS_DIR}}  (gitignored; one file "point-N.md" per COMPLETED point)

## Your algorithm
1. Read {{PLAN_PATH}} and list {{REPORTS_DIR}}. The TARGET POINT is the first numbered
   point that has no matching report file in {{REPORTS_DIR}}.
2. Run \`git log --oneline -30\` and inspect the working tree to see how far a previous
   (possibly interrupted) session already got on the target point. Do NOT redo committed work.
${WORK_STEP}
4. Verify the point is genuinely complete (build/tests/whatever the point demands).
5. ONLY when the point is fully complete and verified, write {{REPORTS_DIR}}/point-<N>.md
   describing what changed, key decisions, the branch name, and what the next session should
   tackle. This path is under a gitignored directory, it is a LOCAL completion certificate,
   so you do not need to commit it. Never write it early.

## Branches
{{BRANCH_RULES}}

## Rules
- Permissions are bypassed; you will not be prompted. Be careful and deliberate.
- Do NOT open PRs or merge, the human reviews and merges branches manually.
- If you run low on budget or time, commit what you have and stop without the report. The next
  session resumes this same point from your commits.
- Keep the working tree clean between commits so a resume is unambiguous.

Begin now: determine the target point and proceed.`

export const TRACKER_TEMPLATE = `You are working unattended on this repository, launched by a scheduler while the owner is away.
Nobody can answer questions until they return, so decide on your own and leave clear notes. Each
session works one item from the project's tracker (an issue tracker, a Kanban board or a similar
tool described in the repository's instructions). The scheduler can continue an unfinished item
in another session or with another provider.

Follow the repository's own instructions (CLAUDE.md, AGENTS.md) for how to reach the tracker.

## Branches
{{BRANCH_RULES}}

Commit whenever you reach a meaningful step, so that an interruption by the usage limit loses
little. Each item should end with a commit whose message starts with the item's ID.

## Picking the item
1. Run \`git status\` and \`git log --oneline -15\`, and read the tracker. An item marked in
   progress, or uncommitted changes in the tree, means a previous session was interrupted. Resume
   that item from where it stopped and don't redo committed work.
2. Otherwise take the first item that is ready to work on, isn't blocked and isn't waiting for
   the owner. Mark it in progress with a short comment.

## Finishing
- When the item is done and verified: write \`{{REPORTS_DIR}}/<ID>.md\` describing what changed and
  what the owner should look at, mark the item for review with a short comment, and commit.
- When the item ends with the owner judging or choosing: finish everything you can, prepare what
  they need to judge, write the report, mark it for review and say exactly what to look at.
- When the item is blocked on the owner before you can do the work (a download, a GUI step, a
  purchase, a decision): commit any partial work, mark it as waiting with a comment that says
  exactly what is needed, and end the session.
- Stop any server or background process you started before you end.
- If the tracker can't be reached, commit your work, put the update you could not make at the
  end of the report, and don't claim that nothing is left.`

const BRANCH_RULES: Record<Config['branchPolicy'], (branch: string) => string> = {
  item: () =>
    `Work on a dedicated branch per item. If a branch from an interrupted session exists, check it
out and continue on it. Otherwise create one, named descriptively (e.g. \`agent/<item>-<slug>\`);
you decide the base, usually the default branch unless the item builds on another item's branch.
Never commit to the default branch, never push, merge or rebase.`,
  campaign: (branch) =>
    `All work goes on the shared branch \`${branch}\`. If you are on another branch, check it out,
creating it from the default branch if it does not exist yet. Never commit to any other branch,
never push, merge or rebase.`
}

export const RESULT_FOOTER = `## Result line
End your final message with exactly one line that tells the scheduler how this session went:

\`\`\`
SCHEDULER_RESULT: done <item>      the item is finished and its report is written
SCHEDULER_RESULT: blocked <item>   the item waits on the owner; the next session should pick another one
SCHEDULER_RESULT: partial <item>   work is committed but the item isn't finished; the next session resumes it
SCHEDULER_RESULT: stop             nothing workable is left
\`\`\`

The item is the plan point number or the item ID. Write the line as plain text, without the
explanation. Only send stop after you have read the plan or tracker successfully. If you could not
read it, use partial or blocked and say why.`

export function renderTemplate(cfg: Config): string {
  return cfg.promptTemplate
    .replaceAll('{{PLAN_PATH}}', cfg.planPath)
    .replaceAll('{{REPORTS_DIR}}', cfg.reportsDir)
    .replaceAll('{{BRANCH_RULES}}', BRANCH_RULES[cfg.branchPolicy](cfg.campaignBranch || 'agent/unattended'))
    .trim()
}

function providerReport(cfg: Config, attempts: readonly Run[]): string {
  const describe = ({ agent, model, reasoningEffort }: Pick<Run, 'agent' | 'model' | 'reasoningEffort'>): string => {
    const name = agent === 'codex' ? 'Codex' : 'Claude Code'
    return [name, model === '' ? 'CLI default model' : model, reasoningEffort ? `effort ${reasoningEffort}` : null].filter(Boolean).join(' / ')
  }
  const current = describe(cfg)
  const earlier = [...new Set(attempts.map(describe))]
  return `## Provider used
This session is running with ${current}.${earlier.length ? ` Earlier attempts on this item used ${earlier.join(', ')}.` : ''}
Name the provider and model in your final summary and in any item report you write.
If you finish an item another provider started, credit both and name the provider that finished it.
Keep the result line below in its prescribed format.`
}

export function renderPrompt(cfg: Config, handoffNote: string | null = null, attempts: readonly Run[] = []): string {
  const body = renderTemplate(cfg)
  const handoff = handoffNote
    ? `\n\n## Handoff from the previous session\nThe previous session was interrupted. These notes were written from its transcript, check them against the repository before you rely on them.\n\n${handoffNote.trim()}`
    : ''
  return `${body}${handoff}\n\n${providerReport(cfg, attempts)}\n\n${RESULT_FOOTER}\n`
}

export function resumePrompt(cfg: Config, reason: string, attempts: readonly Run[]): string {
  return `The scheduler is resuming this session after it ended (${reason}). Continue the same item
from where you stopped. Run \`git status\` and \`git log --oneline -10\` first, the working tree may
have changed since.

${providerReport(cfg, attempts)}

${RESULT_FOOTER}
`
}

export function migratePlanTemplate(template: string): string {
  return template
    .replace(`You are the ORCHESTRATOR for a scheduled, unattended work session running on a rate-limited
subscription. If possible, you delegate parallelizable work to weaker subagents.`, SESSION_INTRO)
    .replace(`3. Break the target point into independent tasks and spawn Sonnet subagents (Agent tool,
   model: sonnet) to work them in parallel. Each subagent MUST commit its own work so
   progress survives an interruption.`, WORK_STEP)
}
