import { app, BrowserWindow, Tray, Menu, ipcMain, dialog, nativeImage, shell } from 'electron'
import { join } from 'path'
import { readdirSync, statSync, existsSync } from 'fs'
import type { Config, ConfigPatch, LogLevel } from '../shared/types'
import { loadConfig, mergeConfig, saveConfig } from './config'
import { listRuns, updateRun } from './store'
import { runOrchestrator, cancelRun, isBusy, onRunFinished, PreflightError } from './runner'
import { getCampaign, initCampaign, recheckCampaignProviders, setStopAfterTask, startCampaign, terminateCampaign } from './campaign'
import { lastPreflight, reportsPath, runPreflight } from './preflight'
import { startMcp, mcpInfo } from './mcp'
import { ensurePlanFile, listReports, readPlan, readReport, writePlan } from './plan'
import { approvePlan, cancelPlanner, getPlanner, loadPlanner, resetPlanner, sendToPlanner } from './planner'
import { applySchedule } from './scheduler'
import { loadWindowState, trackWindowState } from './windowState'
import { ensurePlanDirectoryIgnored } from './repo'
import { detectAgents } from './agents'
import { clearLogs, errText, listLogs, log, logFilePath } from './log'
import { ICON_PATH, notify } from './ui'
import { getUsage, refreshProvider, refreshUsage, startUsagePolling } from './usage'

let win: BrowserWindow | null = null
let tray: Tray | null = null
let config: Config = null as unknown as Config
let crashes: number[] = []


declare const __BUILD_TIME__: string

// Running the built app (out/) after editing the source would silently run old code.
function newestSource(dir: string): number {
  let newest = 0
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    newest = Math.max(newest, st.isDirectory() ? newestSource(full) : st.mtimeMs)
  }
  return newest
}

function checkBuild(): void {
  const built = Date.parse(__BUILD_TIME__)
  log.info('app', `Agentic Scheduler ${app.getVersion()}, built ${new Date(built).toLocaleString()}`, `Electron ${process.versions.electron}, logs at ${logFilePath()}`)
  const src = join(app.getAppPath(), 'src')
  if (app.isPackaged || process.env['ELECTRON_RENDERER_URL'] || !existsSync(src)) return
  const edited = newestSource(src)
  if (edited > built + 1000) {
    log.warn('app', `the source changed after this build (${new Date(edited).toLocaleString()}), run "npm run start" to rebuild`)
  }
}

function applyLoginItem(): void {
  // In development the login item has to start electron with the project folder, which then runs out/.
  const args = app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden']
  app.setLoginItemSettings({ openAtLogin: config.startAtLogin, path: process.execPath, args })
}

function showWindow(): void {
  if (win && !win.isDestroyed()) win.show()
  else createWindow(true)
}

function createWindow(visible: boolean): void {
  const state = loadWindowState()
  win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 900,
    minHeight: 560,
    show: false,
    frame: false,
    backgroundColor: '#0e1213',
    icon: ICON_PATH,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  if (state.isFullScreen) win.setFullScreen(true)
  else if (state.isMaximized) win.maximize()

  win.setOpacity(config.windowOpacity / 100)
  trackWindowState(win)
  if (visible) win.on('ready-to-show', () => win?.show())
  win.on('maximize', () => win?.webContents.send('window:maximized', true))
  win.on('unmaximize', () => win?.webContents.send('window:maximized', false))
  win.on('close', (e) => {
    // Keep running in the tray instead of quitting.
    if (!(app as any).isQuitting) {
      e.preventDefault()
      win?.hide()
    }
  })

  // The runner and campaign live in this process; a dead renderer only costs the window.
  win.webContents.on('render-process-gone', (_e, details) => {
    log.error('window', `renderer process gone: ${details.reason}`, String(details.exitCode))
    const now = Date.now()
    crashes = [...crashes.filter((t) => now - t < 60_000), now]
    const visible = !!win?.isVisible()
    win?.destroy()
    win = null
    if (crashes.length > 3) {
      log.error('window', 'the window crashed repeatedly, it stays closed until opened from the tray')
      return
    }
    createWindow(visible)
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url) =>
    log.error('window', `failed to load ${url}`, `${desc} (${code})`)
  )

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function createTray(): void {
  tray = new Tray(nativeImage.createFromPath(ICON_PATH))
  tray.setToolTip('Agentic Scheduler')
  const menu = Menu.buildFromTemplate([
    { label: 'Open', click: showWindow },
    {
      label: 'Run now',
      click: () => {
        if (isBusy()) return
        runOrchestrator(config, 'Manual (tray)', null, { manual: true }).catch((err) => {
          log.warn('app', 'the tray could not start a run', errText(err))
          notify('Could not start the task', err instanceof Error ? err.message : String(err))
        })
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        ;(app as any).isQuitting = true
        app.quit()
      }
    }
  ])
  tray.setContextMenu(menu)
  tray.on('double-click', showWindow)
}

const mcpDeps = {
  getConfig: (): Config => config,
  updateConfig: (patch: ConfigPatch): Config => applyConfig(mergeConfig(config, patch))
}

function applyConfig(next: Config): Config {
  if (next.repoPath !== config.repoPath && (isBusy() || getCampaign()?.active)) {
    throw new Error('The repository can only change while no run is going and continuous mode is stopped.')
  }
  const previous = config
  config = saveConfig(next)
  if (config.apiPort !== previous.apiPort) startMcp(config.apiPort, mcpDeps)
  if (config.claudePath !== previous.claudePath || config.codexPath !== previous.codexPath ||
      JSON.stringify(config.providerSequence) !== JSON.stringify(previous.providerSequence) ||
      JSON.stringify(config.usageThresholds) !== JSON.stringify(previous.usageThresholds) ||
      JSON.stringify(config.providers) !== JSON.stringify(previous.providers)) {
    void refreshUsage(config)
    recheckCampaignProviders()
  }
  ensurePlanFile(config)
  ensurePlanDirectoryIgnored(config)
  applySchedule(() => config)
  applyLoginItem()
  if (win && !win.isDestroyed()) {
    win.setOpacity(config.windowOpacity / 100)
    win.webContents.send('config:changed')
  }
  return config
}

function registerIpc(): void {
  ipcMain.handle('logs:list', () => listLogs())
  ipcMain.handle('logs:clear', () => {
    clearLogs()
    log.info('app', 'log view cleared')
  })
  ipcMain.handle('logs:reveal', () => shell.showItemInFolder(logFilePath()))
  ipcMain.on('logs:write', (_e, level: LogLevel, message: string, detail?: string) =>
    log.raw(level, 'renderer', message, detail)
  )

  ipcMain.on('window:minimize', () => win?.minimize())
  ipcMain.on('window:toggleMaximize', () => {
    if (!win) return
    win.isMaximized() ? win.unmaximize() : win.maximize()
  })
  ipcMain.on('window:close', () => win?.close())
  ipcMain.handle('window:isMaximized', () => win?.isMaximized() ?? false)

  ipcMain.handle('plan:read', () => readPlan(config))
  ipcMain.handle('plan:write', (_e, content: string) => {
    if (isBusy()) return { ok: false, error: 'The plan cannot be edited while a run is active.' }
    try {
      writePlan(config, content)
      return { ok: true }
    } catch (err: any) {
      log.error('plan', 'could not save the plan', errText(err))
      return { ok: false, error: err?.message ?? String(err) }
    }
  })

  ipcMain.handle('planner:get', () => getPlanner())
  ipcMain.handle('planner:send', (_e, text: string) => {
    if (isBusy()) throw new Error('Agentic chat is disabled while a run is active.')
    return sendToPlanner(config, text)
  })
  ipcMain.handle('planner:approve', (_e, plan: string) => {
    if (isBusy()) throw new Error('Agentic chat is disabled while a run is active.')
    return approvePlan(config, plan)
  })
  ipcMain.handle('planner:cancel', () => {
    if (isBusy()) throw new Error('Agentic chat is disabled while a run is active.')
    return cancelPlanner()
  })
  ipcMain.handle('planner:reset', () => {
    if (isBusy()) throw new Error('Agentic chat is disabled while a run is active.')
    return resetPlanner()
  })
  ipcMain.handle('mcp:info', () => mcpInfo())
  ipcMain.handle('usage:get', () => getUsage(config))
  ipcMain.handle('usage:refresh', async (_e, all?: boolean) => {
    const status = await refreshUsage(config, true, all)
    recheckCampaignProviders()
    return status
  })

  ipcMain.handle('agents:detect', (_e, force?: boolean) => detectAgents(config, force ?? false))
  ipcMain.handle('config:get', () => config)
  ipcMain.handle('config:save', (_e, next: Config) => applyConfig(next))
  ipcMain.handle('campaign:get', () => getCampaign())
  ipcMain.handle('campaign:start', (_e, until: number) => startCampaign(until))
  ipcMain.handle('campaign:stop', () => terminateCampaign('stopped from the app'))
  ipcMain.handle('campaign:stopAfterTask', (_e, on: boolean) => setStopAfterTask(on))
  ipcMain.handle('preflight:last', () => ({ result: lastPreflight(), reportsDir: reportsPath(config) }))
  ipcMain.handle('preflight:run', () => runPreflight(config))
  ipcMain.handle('config:pickRepo', async () => {
    const res = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
    if (res.canceled) return null
    log.info('config', `repository picked: ${res.filePaths[0]}`)
    return res.filePaths[0]
  })
  ipcMain.handle('runs:list', () => listRuns())
  ipcMain.handle('runs:runNow', async (_e, label?: string) => {
    if (isBusy()) return { ok: false, error: 'A run is already active.' }
    try {
      const run = await runOrchestrator(config, label || 'Manual', null, { manual: true })
      return { ok: true, run }
    } catch (err: any) {
      const error = err instanceof PreflightError ? `${err.message}
${err.result.output}`.trim() : (err?.message ?? String(err))
      return { ok: false, error }
    }
  })
  ipcMain.handle('runs:cancel', (_e, runId: string) => cancelRun(runId))
  ipcMain.handle('reports:list', () => listReports(config))
  ipcMain.handle('reports:read', (_e, path: string) => {
    try {
      return readReport(config, path)
    } catch (err: any) {
      log.warn('reports', `could not read ${path}`, errText(err))
      return `Failed to read report: ${err?.message ?? err}`
    }
  })
}

process.on('uncaughtException', (err) => log.error('app', 'uncaught exception', errText(err)))
process.on('unhandledRejection', (reason) => log.error('app', 'unhandled rejection', errText(reason)))

if (!app.requestSingleInstanceLock()) {
  // A second copy would run its own campaign against the same repository.
  app.quit()
} else {
  app.on('second-instance', showWindow)
  app.whenReady().then(start)
}

function start(): void {
  if (process.platform === 'win32' && app.isPackaged) {
    app.setAppUserModelId('com.agenticscheduler.app')
  }
  checkBuild()
  config = loadConfig()
  ensurePlanFile(config)
  ensurePlanDirectoryIgnored(config)
  // A run still marked as running belonged to a process that died with the previous app.
  for (const r of listRuns().filter((r) => r.status === 'running')) {
    updateRun(r.id, { status: 'incomplete', endedAt: Date.now(), error: 'the app closed during this run' })
  }
  registerIpc()
  createWindow(!process.argv.includes('--hidden'))
  createTray()
  applyLoginItem()
  initCampaign(() => config)
  applySchedule(() => config, true)
  loadPlanner()
  startUsagePolling(() => config)
  onRunFinished((run) => {
    if (run.agent && run.providerFailure !== 'cli' && run.providerFailure !== 'login') {
      void refreshProvider(config, run.agent, true)
    }
  })
  startMcp(config.apiPort, mcpDeps)
  void detectAgents(config)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(true)
  })
}

app.on('before-quit', () => log.info('app', 'quitting'))

app.on('window-all-closed', () => {
  // Stay alive in the tray; do not quit on window close.
})
