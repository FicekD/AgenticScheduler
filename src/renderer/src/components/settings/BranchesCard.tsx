import type { BranchPolicy } from '@shared/types'
import { cx } from '../common'
import { field, hint, label, type CardProps } from './fields'
import Choices, { type Choice } from './Choices'
import Section from './Section'

const POLICIES: Choice<BranchPolicy>[] = [
  {
    value: 'item',
    title: 'A branch per item',
    description: 'Each item gets its own branch, so you can review and merge them one by one.'
  },
  {
    value: 'campaign',
    title: 'One shared branch',
    description: 'All items are committed one after another on the same branch.'
  }
]

export default function BranchesCard({ draft, update }: CardProps): JSX.Element {
  return (
    <Section title="Branches">
      <Choices choices={POLICIES} value={draft.branchPolicy} onChange={(branchPolicy) => update({ branchPolicy })} />
      <div className={cx('mt-4', draft.branchPolicy !== 'campaign' && 'invisible')}>
        <div className={label}>Shared branch</div>
        <input className={`${field} mt-1 font-mono`} value={draft.campaignBranch} onChange={(e) => update({ campaignBranch: e.target.value })} />
      </div>
      <div className={cx(hint, 'mt-auto pt-3')}>
        Filled into the prompt where it says <code className="text-zinc-400">{'{{BRANCH_RULES}}'}</code>.
      </div>
    </Section>
  )
}
