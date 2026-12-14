import { useId, useState } from 'react'
import type { RunEvent } from '@shared/types'
import { cx } from './common'

const KIND_COLOR: Record<RunEvent['kind'], string> = {
  status: 'acc-text',
  assistant: 'text-zinc-200',
  tool: 'acc-text',
  'tool-result': 'acc-text',
  result: 'text-emerald-300',
  stderr: 'text-amber-300',
  error: 'text-rose-300'
}

export default function RunEventRow({ event }: { event: RunEvent }): JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const contentId = useId()
  const { ts, kind, text, detail, toolResult } = event
  const content = detail || text
  const expandable = (detail || !toolResult) && (content.length > 100 || content.includes('\n'))
  const result = toolResult && (toolResult.exitCode != null
    ? `Exit ${toolResult.exitCode}`
    : toolResult.failed ? 'Failed' : 'Completed')
  const codeBlock = Boolean(detail) || (expandable && kind === 'stderr')

  return (
    <div className="grid grid-cols-[8ch_minmax(0,1fr)] items-start gap-x-3 py-1">
      <div className="flex flex-col">
        <span className="text-zinc-500">{new Date(ts).toLocaleTimeString(undefined, { hour12: false })}</span>
        <span className={cx('text-[10px] uppercase', KIND_COLOR[kind])}>{kind === 'tool-result' ? 'tool' : kind}</span>
      </div>
      <div className="min-w-0">
        {(detail || result) && (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="min-w-0 whitespace-pre-wrap wrap-anywhere text-zinc-300">{text}</span>
            {result && <span className={toolResult?.failed ? 'text-rose-300' : 'text-emerald-300'}>{result}</span>}
          </div>
        )}
        {(detail || !result) && (
          <div
            id={contentId}
            className={cx(
              'whitespace-pre-wrap wrap-anywhere',
              codeBlock ? 'mt-1 rounded bg-black/30 px-2 py-1 text-zinc-400' : 'text-zinc-300'
            )}
          >
            <span className={cx(expandable && !expanded && 'line-clamp-3')}>
              {codeBlock ? <code>{content}</code> : content}
            </span>
          </div>
        )}
        {expandable && (
          <button
            type="button"
            className="mt-1 rounded text-zinc-400 underline underline-offset-2 hover:text-zinc-200"
            aria-controls={contentId}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Collapse' : 'Expand'}
          </button>
        )}
      </div>
    </div>
  )
}
