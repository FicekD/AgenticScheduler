import { app } from 'electron'
import { createServer, IncomingMessage, Server, ServerResponse } from 'http'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomBytes, timingSafeEqual } from 'crypto'
import type { Config } from '../shared/types'
import { listRuns } from './store'
import { activeRunId, cancelRun, isBusy, runOrchestrator } from './runner'
import { nextRunFor } from './scheduler'
import { getCampaign, startCampaign, stopCampaign } from './campaign'
import { detectAgents } from './agents'
import { listLogs, errText, log } from './log'

export interface ApiDeps {
  getConfig: () => Config
  updateConfig: (patch: Partial<Config>) => Config
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

// The API can rewrite the prompt of an agent that runs with bypassed permissions, so even on
// loopback every request must carry this token. It also defeats requests forged by web pages.
export function tokenPath(): string {
  return join(app.getPath('userData'), 'api-token')
}

function loadToken(): string {
  const p = tokenPath()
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

async function readJson(req: IncomingMessage): Promise<any> {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > 1_000_000) throw new HttpError(413, 'Body too large.')
  }
  if (!body.trim()) return {}
  try {
    return JSON.parse(body)
  } catch {
    throw new HttpError(400, 'Body is not valid JSON.')
  }
}

function parseTime(v: unknown): number {
  const t = typeof v === 'number' ? v : Date.parse(String(v))
  if (!Number.isFinite(t)) throw new HttpError(400, `"${v}" is not a time. Use an ISO date or epoch milliseconds.`)
  return t
}

const CONFIG_KEYS: Array<keyof Config> = [
  'repoPath',
  'agent',
  'claudePath',
  'codexPath',
  'model',
  'reasoningEffort',
  'reportsDir',
  'planPath',
  'maxBudgetUsd',
  'slots',
  'promptTemplate'
]

function status(deps: ApiDeps): object {
  const runs = listRuns()
  const id = activeRunId()
  return {
    busy: isBusy(),
    activeRun: id ? (runs.find((r) => r.id === id) ?? null) : null,
    campaign: getCampaign(),
    usage: runs.find((r) => r.rateLimit)?.rateLimit ?? null,
    slots: deps.getConfig().slots.map((s) => ({ ...s, next: nextRunFor(s) }))
  }
}

async function route(req: IncomingMessage, deps: ApiDeps): Promise<unknown> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const path = url.pathname.replace(/\/+$/, '') || '/'
  const method = req.method ?? 'GET'
  const key = `${method} ${path}`

  if (key === 'GET /status') return status(deps)
  if (key === 'GET /config') return deps.getConfig()
  if (key === 'PATCH /config') {
    const body = await readJson(req)
    const unknown = Object.keys(body).filter((k) => !CONFIG_KEYS.includes(k as keyof Config))
    if (unknown.length) throw new HttpError(400, `Unknown or read-only config keys: ${unknown.join(', ')}`)
    return deps.updateConfig(body)
  }
  if (key === 'GET /agents') return detectAgents(deps.getConfig(), url.searchParams.has('refresh'))
  if (key === 'GET /runs') return listRuns().slice(0, Number(url.searchParams.get('limit') ?? 20))
  if (key === 'POST /runs') {
    const body = await readJson(req)
    if (isBusy()) throw new HttpError(409, 'A run is already active.')
    return runOrchestrator(deps.getConfig(), body.label || 'API', null)
  }
  const cancel = /^POST \/runs\/([^/]+)\/cancel$/.exec(key)
  if (cancel) {
    if (!cancelRun(cancel[1])) throw new HttpError(404, 'That run is not active.')
    return { ok: true }
  }
  if (key === 'GET /campaign') return getCampaign()
  if (key === 'PUT /campaign') {
    const body = await readJson(req)
    if (body.until == null) throw new HttpError(400, 'Give "until", the time after which no run starts.')
    return startCampaign(parseTime(body.until))
  }
  if (key === 'DELETE /campaign') return stopCampaign('stopped through the API')
  if (key === 'GET /logs') {
    const limit = Number(url.searchParams.get('limit') ?? 200)
    return listLogs().slice(-limit)
  }
  throw new HttpError(404, `No route for ${key}.`)
}

export function startApi(port: number, deps: ApiDeps): Server | null {
  if (!port) {
    log.info('api', 'local API turned off')
    return null
  }
  const token = loadToken()
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (code: number, data: unknown): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data ?? null, null, 2))
    }
    if (!authorized(req, token)) return send(401, { error: `Send "Authorization: Bearer <token>", the token is in ${tokenPath()}` })
    try {
      send(200, await route(req, deps))
    } catch (err) {
      const code = err instanceof HttpError ? err.status : 500
      if (code === 500) log.error('api', `${req.method} ${req.url} failed`, errText(err))
      send(code, { error: err instanceof Error ? err.message : String(err) })
    }
  })
  server.on('error', (err) => log.error('api', `could not listen on 127.0.0.1:${port}`, errText(err)))
  server.listen(port, '127.0.0.1', () => log.info('api', `listening on http://127.0.0.1:${port}`, `token in ${tokenPath()}`))
  return server
}
