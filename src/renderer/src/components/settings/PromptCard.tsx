import { PLAN_TEMPLATE, TRACKER_TEMPLATE, renderPrompt } from '@shared/prompt'
import Markdown from '../Markdown'
import { field, type CardProps } from './fields'
import Section from './Section'

const TEMPLATES: Array<[string, string, string]> = [
  ['plan', 'Plan file', PLAN_TEMPLATE],
  ['tracker', 'External tracker', TRACKER_TEMPLATE]
]

export default function PromptCard({ draft, update }: CardProps): JSX.Element {
  const current = TEMPLATES.find(([, , text]) => text === draft.promptTemplate)?.[0] ?? 'custom'

  const load = (key: string): void => {
    const template = TEMPLATES.find(([k]) => k === key)
    if (!template) return
    if (current === 'custom' && !confirm(`Replace your edited prompt with the ${template[1]} template?`)) return
    update({ promptTemplate: template[2] })
  }

  return (
    <Section
      title="Orchestrator prompt"
      className="col-span-3 h-[680px]"
      action={
        <select className={`${field} select-field w-56`} value={current} onChange={(e) => load(e.target.value)}>
          {current === 'custom' && <option value="custom">Your own prompt</option>}
          {TEMPLATES.map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      }
    >
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-4">
        <div className="flex min-h-0 flex-col">
          <textarea
            className={`${field} min-h-0 flex-1 resize-none font-mono text-xs leading-relaxed`}
            value={draft.promptTemplate}
            onChange={(e) => update({ promptTemplate: e.target.value })}
            spellCheck={false}
          />
          <p className="mt-2 shrink-0 text-xs text-zinc-500">
            <code className="text-zinc-400">{'{{PLAN_PATH}}'}</code>, <code className="text-zinc-400">{'{{REPORTS_DIR}}'}</code> and{' '}
            <code className="text-zinc-400">{'{{BRANCH_RULES}}'}</code> are filled in at launch.
          </p>
        </div>
        <div className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-white/10 bg-black/30 p-3">
            <Markdown>{renderPrompt({ ...draft, ...draft.providerSequence[0] })}</Markdown>
          </div>
          <p className="mt-2 shrink-0 text-xs text-zinc-500">Preview for the preferred provider. Each run adds the provider in use and the result line.</p>
        </div>
      </div>
    </Section>
  )
}
