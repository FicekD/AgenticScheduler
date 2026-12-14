import { app } from 'electron'
import { createServer, IncomingMessage, Server, ServerResponse } from 'http'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomBytes, timingSafeEqual } from 'crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import type { Config, ConfigPatch, McpInfo } from '../shared/types'
import { listRuns } from './store'
import { activeRunId, cancelRun, isBusy, PreflightError, runOrchestrator } from './runner'
import { lastPreflight, reportsPath, runPreflight } from './preflight'
import { nextOccurrence } from './scheduler'
import { getCampaign, setStopAfterTask, startCampaign, terminateCampaign } from './campaign'
import { listReports, readPlan, readReport, writePlan } from './plan'
import { getUsage, refreshUsage } from './usage'
import { detectAgents } from './agents'
import { listLogs, errText, log } from './log'

export interface McpDeps {
  getConfig: () => Config
  updateConfig: (patch: ConfigPatch) => Config
}

let server: Server | null = null
let info: McpInfo = { port: 0, url: null, token: '', listening: false, error: null }

// The server can rewrite the prompt of an agent that runs with bypassed permissions, so even on
// loopback every request must carry this token. It also defeats requests forged by web pages.
function loadToken(): string {
  const p = join(app.getPath('userData'), 'api-token')
  if (existsSync(p)) {
    const t = readFileSync(p, 'utf-8').trim()
    if (t) return t
  }
  const t = randomBytes(24).toString('hex')
  writeFileSync(p, t)
  return t
}

function authorized(req: IncomingMessage, token: string): boolean {
  const given = Buffer.from(String(req.headers['authorization'] ?? '').replace(/^Bearer\s+/i, ''))
  const want = Buffer.from(token)
  return given.length === want.length && timingSafeEqual(given, want)
}

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 }

function parseDuration(v: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*([mhd])$/i.exec(v.trim())
  if (!m) throw new Error(`"${v}" is not a duration. Use something like "90m", "10h" or "2d".`)
  return Number(m[1]) * UNITS[m[2].toLowerCase()]
}

function parseTime(v: string): number {
  const t = /^\d+$/.test(v) ? Number(v) : Date.parse(v)
  if (!Number.isFinite(t)) throw new Error(`"${v}" is not a time. Use an ISO date or epoch milliseconds.`)
  return t
}

const json = (data: unknown): { content: Array<{ type: 'text'; text: string }> } => ({
  content: [{ type: 'text', text: JSON.stringify(data ?? null, null, 2) }]
})

const threshold = z.number().min(0).max(100).nullable().describe('Percent used. Null disables the threshold.')
const providerOptions = z.object({
  handoffModel: z.string(),
  handoffEffort: z.string().nullable()
}).strict().partial()

const configPatch = z
  .object({
    repoPath: z.string(),
    agent: z.enum(['claude', 'codex']),
    claudePath: z.string(),
    codexPath: z.string(),
    model: z.string(),
    reasoningEffort: z.string().nullable(),
    providerSequence: z.array(z.object({
      agent: z.enum(['claude', 'codex']),
      model: z.string(),
      reasoningEffort: z.string().nullable().default(null)
    }).strict()).min(1).describe('Ordered from most to least preferred. Replaces the whole sequence.'),
    providers: z.object({ claude: providerOptions, codex: providerOptions }).strict().partial(),
    usageThresholds: z.object({ fiveHour: threshold, weekly: threshold }).strict().partial()
      .describe('New-task usage caps applied equally to Claude Code and Codex.'),
    reportsDir: z.string().describe('relative to the repository'),
    planPath: z.string().describe('relative to the repository'),
    autoGitignorePlanDirectory: z.boolean().describe('write * to a .gitignore beside the plan file'),
    maxBudgetUsd: z.number().nullable(),
    daily: z
      .object({ enabled: z.boolean(), start: z.string(), end: z.string() })
      .describe('continuous mode starts on its own every day at start ("HH:MM") and runs until end'),
    promptTemplate: z.string(),
    branchPolicy: z.enum(['item', 'campaign']),
    campaignBranch: z.string(),
    preflightCommand: z.string(),
    handoff: z.enum(['note', 'resume', 'compact']),
    handoffAgent: z.enum(['claude', 'codex']),
    handoffModel: z.string(),
    handoffEffort: z.string().nullable()
  })
  .partial()
  .strict()

function buildServer(deps: McpDeps): McpServer {
  const mcp = new McpServer({ name: 'agentic-scheduler', version: app.getVersion() })
  const cfg = deps.getConfig
  const readOnly = { readOnlyHint: true }

  mcp.registerTool(
    'get_status',
    {
      description: 'The active run, continuous mode, the last reported usage windows, the last preflight result, the reports folder being watched and the daily window.',
      annotations: readOnly
    },
    async () => {
      const runs = listRuns()
      const id = activeRunId()
      const providers = getUsage(cfg())
      return json({
        busy: isBusy(),
        activeRun: id ? (runs.find((r) => r.id === id) ?? null) : null,
        campaign: getCampaign(),
        usage: providers[cfg().agent]?.usage ?? null,
        providers,
        reportsDir: reportsPath(cfg()),
        preflight: lastPreflight(),
        daily: { ...cfg().daily, nextStart: cfg().daily.enabled ? nextOccurrence(cfg().daily.start) : null }
      })
    }
  )

  mcp.registerTool('get_config', { description: 'The current settings.', annotations: readOnly }, async () => json(cfg()))

  mcp.registerTool(
    'update_config',
    { description: 'Change some settings. Only the given keys change.', inputSchema: { patch: configPatch } },
    async ({ patch }) => json(deps.updateConfig(patch))
  )

  mcp.registerTool(
    'list_agents',
    {
      description: 'Agent CLIs with their models, reasoning effort levels, login status and usage.',
      inputSchema: { refresh: z.boolean().optional().describe('detect again instead of using the cached result') },
      annotations: readOnly
    },
    async ({ refresh }) => {
      const config = cfg()
      const [agents, health] = await Promise.all([
        detectAgents(config, refresh ?? false),
        refreshUsage(config, refresh ?? false, true)
      ])
      return json(agents.map((agent) => ({ ...agent, health: health[agent.kind] ?? null })))
    }
  )

  mcp.registerTool(
    'list_runs',
    {
      description: 'Recent runs, newest first, with status, outcome, item, commits and changed reports.',
      inputSchema: { limit: z.number().int().positive().optional() },
      annotations: readOnly
    },
    async ({ limit }) => json(listRuns().slice(0, limit ?? 20))
  )

  mcp.registerTool(
    'start_run',
    { description: 'Start one task and return its first attempt. Follow it in list_runs by taskId. Provider switches and partial continuations can add attempts.', inputSchema: { label: z.string().optional() } },
    async ({ label }) => {
      if (isBusy()) throw new Error('A run is already active.')
      try {
        return json(await runOrchestrator(cfg(), label || 'MCP', null, { manual: true }))
      } catch (err) {
        if (err instanceof PreflightError) throw new Error(`${err.result.message} ${err.result.output}`.trim())
        throw err
      }
    }
  )

  mcp.registerTool(
    'cancel_run',
    { description: 'Cancel the active run.', inputSchema: { runId: z.string() } },
    async ({ runId }) => {
      if (!cancelRun(runId)) throw new Error('That run is not active.')
      return json({ ok: true })
    }
  )

  mcp.registerTool('get_campaign', { description: 'The state of continuous mode.', annotations: readOnly }, async () => json(getCampaign()))

  mcp.registerTool(
    'start_campaign',
    {
      description: 'Start continuous mode: runs go back to back until the deadline. Give either until or duration.',
      inputSchema: {
        until: z.string().optional().describe('ISO time or epoch milliseconds after which no run starts'),
        duration: z.string().optional().describe('how long from now, like "90m", "10h" or "2d"'),
        maxRuns: z.number().int().positive().optional().describe('Maximum completed or blocked tasks. Provider attempts share the same task.')
      }
    },
    async ({ until, duration, maxRuns }) => {
      if (!until && !duration) throw new Error('Give "until" or "duration".')
      const deadline = until ? parseTime(until) : Date.now() + parseDuration(duration!)
      return json(startCampaign(deadline, maxRuns ?? null))
    }
  )

  mcp.registerTool(
    'stop_campaign',
    {
      description: 'Stop continuous mode. By default this also cancels the run in progress. With afterTask, the campaign ends once the current or next task is closed; afterTask false withdraws that request.',
      inputSchema: { afterTask: z.boolean().optional() }
    },
    async ({ afterTask }) => json(afterTask === undefined ? terminateCampaign('stopped through MCP') : setStopAfterTask(afterTask))
  )

  mcp.registerTool(
    'run_preflight',
    { description: 'Check the setup and run the preflight command now, to test it before leaving the machine alone.' },
    async () => json(await runPreflight(cfg()))
  )

  mcp.registerTool('read_plan', { description: 'The content of the plan file.', annotations: readOnly }, async () => ({
    content: [{ type: 'text', text: readPlan(cfg()) || '(the plan file is empty or missing)' }]
  }))

  mcp.registerTool(
    'write_plan',
    { description: 'Replace the content of the plan file.', inputSchema: { content: z.string() } },
    async ({ content }) => {
      if (isBusy()) throw new Error('The plan cannot be edited while a run is active.')
      writePlan(cfg(), content)
      return json({ ok: true })
    }
  )

  mcp.registerTool('list_reports', { description: 'Reports written by finished runs, newest first.', annotations: readOnly }, async () =>
    json(listReports(cfg()).map(({ name, mtime }) => ({ name, modified: new Date(mtime).toISOString() })))
  )

  mcp.registerTool(
    'read_report',
    { description: 'The content of one report.', inputSchema: { name: z.string().describe('file name from list_reports') }, annotations: readOnly },
    async ({ name }) => ({ content: [{ type: 'text', text: readReport(cfg(), name) }] })
  )

  mcp.registerTool(
    'get_logs',
    { description: 'Recent app log entries.', inputSchema: { limit: z.number().int().positive().optional() }, annotations: readOnly },
    async ({ limit }) => json(listLogs().slice(-(limit ?? 200)))
  )

  return mcp
}

async function handle(req: IncomingMessage, res: ServerResponse, deps: McpDeps): Promise<void> {
  const fail = (code: number, message: string): void => {
    res.writeHead(code, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
  }
  if (!authorized(req, info.token)) return fail(401, 'Send "Authorization: Bearer <token>", the token is shown in Settings.')
  if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/mcp') return fail(404, 'The MCP endpoint is /mcp.')
  // Stateless: every request gets its own server and transport, there is nothing to stream back.
  if (req.method !== 'POST') return fail(405, 'Only POST is supported.')

  const mcp = buildServer(deps)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => {
    void transport.close()
    void mcp.close()
  })
  await mcp.connect(transport)
  await transport.handleRequest(req, res)
}

export function mcpInfo(): McpInfo {
  return info
}

export function startMcp(port: number, deps: McpDeps): void {
  server?.close()
  server = null
  info = { port, url: port ? `http://127.0.0.1:${port}/mcp` : null, token: loadToken(), listening: false, error: null }
  if (!port) {
    log.info('mcp', 'MCP server turned off')
    return
  }
  const srv = createServer((req, res) => {
    handle(req, res, deps).catch((err) => {
      log.error('mcp', `${req.method} ${req.url} failed`, errText(err))
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: String(err) }, id: null }))
      }
    })
  })
  srv.on('error', (err) => {
    info = { ...info, listening: false, error: err.message }
    log.error('mcp', `could not listen on 127.0.0.1:${port}`, errText(err))
  })
  srv.listen(port, '127.0.0.1', () => {
    info = { ...info, listening: true }
    log.info('mcp', `MCP server listening on ${info.url}`)
  })
  server = srv
}
