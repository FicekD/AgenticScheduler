import { useState } from 'react'
import { FolderOpen, Lock } from 'lucide-react'
import { useStore } from '../store'
import { cx } from './common'
import icon from '../assets/icon.png'

const MIN = 190
const MAX = 460

export interface Tab<T extends string> {
  id: T
  label: string
  icon: JSX.Element
}

function Repository(): JSX.Element {
  const { config, campaign, activeRunId, saveConfig } = useStore()
  const locked = !!activeRunId || !!campaign?.active
  const path = config?.repoPath ?? ''
  const name = path ? path.split(/[\\/]/).filter(Boolean).pop() : null

  const pick = async (): Promise<void> => {
    const next = await window.api.pickRepo()
    if (!next || !config) return
    try {
      await saveConfig({ ...config, repoPath: next })
    } catch (err) {
      alert(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    }
  }

  return (
    <button
      onClick={pick}
      disabled={locked}
      title={locked ? 'Stop continuous mode and let the run finish to change the repository' : path || 'Choose a repository'}
      className={cx(
        'group mx-3 mb-4 flex min-w-0 items-center gap-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2.5 text-left',
        locked ? 'cursor-not-allowed opacity-50' : 'hover:border-white/15 hover:bg-white/5'
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="text-xs text-zinc-500">Repository</div>
        <div className={cx('truncate text-sm font-medium', name ? 'text-white' : 'text-amber-300')}>{name ?? 'Choose a repository'}</div>
        {path && <div className="truncate text-xs text-zinc-500">{path}</div>}
      </div>
      {locked ? (
        <Lock size={15} className="shrink-0 text-zinc-500" />
      ) : (
        <FolderOpen size={16} className="shrink-0 text-zinc-500 group-hover:text-zinc-200" />
      )}
    </button>
  )
}

export default function Sidebar<T extends string>({ tabs, tab, onTab }: { tabs: Tab<T>[]; tab: T; onTab: (t: T) => void }): JSX.Element {
  const [width, setWidth] = useState(() => Number(localStorage.getItem('sidebarWidth')) || 240)

  const drag = (e: React.MouseEvent): void => {
    e.preventDefault()
    const startX = e.clientX
    const startW = width
    let last = startW
    const move = (ev: MouseEvent): void => {
      last = Math.min(MAX, Math.max(MIN, startW + ev.clientX - startX))
      setWidth(last)
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.style.cursor = ''
      localStorage.setItem('sidebarWidth', String(last))
    }
    document.body.style.cursor = 'col-resize'
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  return (
    <aside style={{ width }} className="relative flex shrink-0 flex-col border-r border-white/8 bg-black/20">
      <div className="flex items-center gap-2.5 px-4 py-5" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
        <img src={icon} alt="" className="h-9 w-9 shrink-0" draggable={false} />
        <div className="truncate text-sm font-semibold text-white">Agentic Scheduler</div>
      </div>

      <Repository />

      <nav className="flex-1 space-y-1 px-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => onTab(t.id)}
            className={cx(
              'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm',
              tab === t.id ? 'acc-soft text-white' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
            )}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>

      <div onMouseDown={drag} className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize hover:bg-white/10" />
    </aside>
  )
}
