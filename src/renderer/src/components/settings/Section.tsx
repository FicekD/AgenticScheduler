import { Card, cx } from '../common'

export default function Section({
  title,
  action,
  className,
  children
}: {
  title: string
  action?: React.ReactNode
  className?: string
  children: React.ReactNode
}): JSX.Element {
  return (
    <Card className={cx('flex min-w-0 flex-col p-5', className)}>
      <div className="mb-4 flex min-h-8 items-center justify-between gap-4">
        <h2 className="text-sm font-semibold text-white">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  )
}
