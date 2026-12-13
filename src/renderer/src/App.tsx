import { useEffect, useState } from 'react'
import {
  LayoutDashboard,
  FileText,
  Settings as SettingsIcon,
  ListChecks,
  ScrollText
} from 'lucide-react'
import { useStore } from './store'
import TitleBar from './components/TitleBar'
import Sidebar, { type Tab as SidebarTab } from './components/Sidebar'
import { applyTheme } from './components/ThemePicker'
import Dashboard from './components/Dashboard'
import Plan from './components/Plan'
import Reports from './components/Reports'
import Settings from './components/Settings'
import Logs from './components/Logs'

type Tab = 'dashboard' | 'plan' | 'reports' | 'settings' | 'logs'

const TABS: SidebarTab<Tab>[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={18} /> },
  { id: 'plan', label: 'Plan', icon: <ListChecks size={18} /> },
  { id: 'reports', label: 'Reports', icon: <FileText size={18} /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon size={18} /> },
  { id: 'logs', label: 'Logs', icon: <ScrollText size={18} /> }
]

export default function App(): JSX.Element {
  const [tab, setTab] = useState<Tab>('dashboard')
  const { refreshAll, refreshRuns, refreshCampaign, pushLog, pushAppLog, setUsage, config } = useStore()

  useEffect(() => {
    void refreshAll()
    const offEvent = window.api.onRunEvent(pushLog)
    const offChanged = window.api.onRunsChanged(() => void refreshRuns())
    const offLog = window.api.onLogEntry(pushAppLog)
    const offCampaign = window.api.onCampaignChanged(() => void refreshCampaign())
    const offConfig = window.api.onConfigChanged(() => void refreshAll())
    const offUsage = window.api.onUsageChanged(() => void window.api.getUsage().then(setUsage))
    const tick = setInterval(() => void refreshRuns(), 30_000)

    // A crash in the UI is exactly what the Logs tab exists for.
    const onError = (e: ErrorEvent): void =>
      window.api.writeLog('error', e.message, `${e.filename}:${e.lineno}`)
    const onRejection = (e: PromiseRejectionEvent): void =>
      window.api.writeLog('error', 'unhandled rejection in the UI', String(e.reason))
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)

    return () => {
      offEvent()
      offChanged()
      offLog()
      offCampaign()
      offConfig()
      offUsage()
      clearInterval(tick)
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [refreshAll, refreshRuns, refreshCampaign, pushLog, pushAppLog, setUsage])

  useEffect(() => {
    if (config?.uiScale) window.api.setUiScale(config.uiScale)
  }, [config?.uiScale])

  useEffect(() => {
    if (config?.theme) applyTheme(config.theme)
  }, [config?.theme])

  return (
    <div className="flex h-screen w-screen overflow-hidden">
      <Sidebar<Tab> tabs={TABS} tab={tab} onTab={setTab} />

      <main className="flex min-w-0 flex-1 flex-col">
        <TitleBar />
        <div className="min-h-0 flex-1">
          {tab === 'dashboard' && <Dashboard />}
          {tab === 'plan' && <Plan />}
          {tab === 'reports' && <Reports />}
          {tab === 'settings' && <Settings />}
          {tab === 'logs' && <Logs />}
        </div>
      </main>
    </div>
  )
}
