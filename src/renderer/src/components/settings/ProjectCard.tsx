import { field, hint, label, type CardProps } from './fields'
import Section from './Section'

export default function ProjectCard({ draft, update }: CardProps): JSX.Element {
  return (
    <Section title="Project">
      <div className="space-y-4">
        <div>
          <div className={label}>Plan file</div>
          <input className={`${field} mt-1`} value={draft.planPath} onChange={(e) => update({ planPath: e.target.value })} />
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-zinc-400">
            <input
              type="checkbox"
              checked={draft.autoGitignorePlanDirectory}
              onChange={(e) => update({ autoGitignorePlanDirectory: e.target.checked })}
              className="h-3.5 w-3.5 acc-check"
            />
            Ignore this directory's contents in Git
          </label>
          <div className={hint}>Writes <code>*</code> to <code>&lt;plan directory&gt;/.gitignore</code>.</div>
        </div>
        <div>
          <div className={label}>Reports folder</div>
          <input className={`${field} mt-1`} value={draft.reportsDir} onChange={(e) => update({ reportsDir: e.target.value })} />
        </div>
        <div>
          <div className={label}>Preflight command</div>
          <input
            className={`${field} mt-1 font-mono`}
            value={draft.preflightCommand}
            onChange={(e) => update({ preflightCommand: e.target.value })}
            placeholder="optional"
          />
          <div className={hint}>Runs in the repository before every run. If it fails, the run waits five minutes and tries again.</div>
        </div>
      </div>
    </Section>
  )
}
