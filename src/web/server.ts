/**
 * Quota2API Standalone Web / Docker Server
 * Shares the exact same core backend (proxy, store, providers, accounts, checkin, health, IPC handlers)
 * and built renderer SPA (out/renderer) as the Electron desktop app.
 */

// Polyfill Array.prototype.toReversed for Node 18 compatibility (@koa/router v15 uses it)
if (!(Array.prototype as any).toReversed) {
  Object.defineProperty(Array.prototype, 'toReversed', {
    value: function <T>(this: T[]): T[] {
      return [...this].reverse()
    },
    configurable: true,
    writable: true,
  })
}

// Mark runtime as web before loading core modules
process.env.QUOTA2API_RUNTIME = 'web'

import crypto from 'crypto'
import fs from 'fs'
import http, { type IncomingMessage, type ServerResponse } from 'http'
import path from 'path'
import mime from 'mime-types'
import pkg from '../../package.json'
import { createWebRpcTransport, type WebRpcServerTransport } from '../main/ipc/bus'
import { registerCoreHandlers } from '../main/ipc/handlers'
import { proxyServer } from '../main/proxy/server'
import { storeManager } from '../main/store/store'
import { AccountManager } from '../main/store/accounts'
import { SlidingWindowRateLimiter } from '../main/utils/rateLimiter'
import { checkinManager } from '../main/checkin'
import { accountHealthManager } from '../main/health/AccountHealthManager'
import { IpcChannels } from '../shared/ipcChannels'
import { oauthManager } from '../main/oauth/manager'
import { getTokenExtractionConfig } from '../main/oauth/tokenExtractionConfig'
import { detectProviderTypeFromHost, extractCredentialsForProvider } from '../main/oauth/curlParser'
import type { ProviderType } from '../main/oauth/types'

const SESSION_COOKIE_NAME = 'quota2api_web_session'
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days
const MAX_RPC_BODY_BYTES = 10 * 1024 * 1024 // 10 MB

export interface WebServerOptions {
  port?: number
  host?: string
  staticDir?: string
  webPassword?: string
  initialApiKey?: string
  autoStartProxy?: boolean
  startBackgroundSchedulers?: boolean
}

export interface RunningWebServer {
  server: http.Server
  port: number
  host: string
  transport: WebRpcServerTransport
  close: () => Promise<void>
}

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  if (!header) return result
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=')
    if (idx === -1) continue
    const key = pair.slice(0, idx).trim()
    const val = pair.slice(idx + 1).trim()
    if (key) {
      try {
        result[key] = decodeURIComponent(val)
      } catch {
        result[key] = val
      }
    }
  }
  return result
}

function createSessionToken(secret: string, expiresAt: number): string {
  const payload = `${expiresAt}.${crypto.randomBytes(16).toString('hex')}`
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex')
  return `${payload}.${sig}`
}

function verifySessionToken(token: string | undefined, secret: string): boolean {
  if (!token) return false
  const parts = token.split('.')
  if (parts.length !== 3) return false
  const [expStr, nonce, sig] = parts
  const expiresAt = Number(expStr)
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) {
    return false
  }
  const expectedSig = crypto.createHmac('sha256', secret).update(`${expStr}.${nonce}`).digest('hex')
  return timingSafeEquals(sig, expectedSig)
}

function readJsonBody(req: IncomingMessage, maxBytes = MAX_RPC_BODY_BYTES): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > maxBytes) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, status: number, payload: unknown, extraHeaders: Record<string, string | string[]> = {}): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(body)
}

function resolveStaticDir(explicitDir?: string): string {
  const candidates = [
    explicitDir,
    process.env.QUOTA2API_STATIC_DIR,
    path.resolve(process.cwd(), 'out/renderer'),
    path.resolve(__dirname, '../renderer'),
    path.resolve(__dirname, '../../out/renderer'),
  ].filter((v): v is string => Boolean(v && v.trim()))

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate
    }
  }
  return candidates[0] || path.resolve(process.cwd(), 'out/renderer')
}

function isProxyApiPath(pathname: string): boolean {
  return (
    pathname.startsWith('/v1/') ||
    pathname === '/v1' ||
    pathname.startsWith('/v0/management') ||
    pathname === '/health' ||
    pathname === '/api/health' ||
    pathname === '/stats'
  )
}

function isWebApiPath(pathname: string): boolean {
  return pathname.startsWith('/api/web/')
}

function serveStaticFile(staticDir: string, pathname: string, res: ServerResponse): boolean {
  const resolvedRoot = path.resolve(staticDir)
  let cleanPath: string
  try {
    cleanPath = decodeURIComponent(pathname.split('?')[0])
  } catch {
    return false
  }
  const relPath = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '')
  let targetPath = path.resolve(resolvedRoot, relPath)

  // Prevent directory traversal outside staticDir
  if (!targetPath.startsWith(resolvedRoot + path.sep) && targetPath !== resolvedRoot) {
    return false
  }

  if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
    // SPA fallback for client routes without file extensions
    if (!path.extname(relPath)) {
      targetPath = path.join(resolvedRoot, 'index.html')
      if (!fs.existsSync(targetPath)) {
        return false
      }
    } else {
      return false
    }
  }

  const contentType = mime.lookup(targetPath) || 'application/octet-stream'
  const isHtml = targetPath.endsWith('.html')
  res.writeHead(200, {
    'Content-Type': typeof contentType === 'string' && contentType.startsWith('text/')
      ? `${contentType}; charset=utf-8`
      : contentType,
    'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=31536000, immutable',
  })
  fs.createReadStream(targetPath).pipe(res)
  return true
}

interface WebOAuthSession {
  sessionId: string
  callbackToken: string
  providerId: string
  providerType: ProviderType
  createdAt: number
  expiresAt: number
}

const OAUTH_SESSION_TTL_MS = 15 * 60 * 1000 // 15 minutes
const MAX_OAUTH_SESSIONS = 50

function resolveRequestOrigin(req: IncomingMessage, fallbackPort: number): string {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
  const proto = forwardedProto === 'https' ? 'https' : 'http'
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim()
  const host = forwardedHost || req.headers.host || `127.0.0.1:${fallbackPort}`
  return `${proto}://${host}`
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '')
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1'
}

function isSecureRequest(req: IncomingMessage): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
  if (forwardedProto === 'https') return true
  return Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted)
}

function getClientIp(req: IncomingMessage): string {
  return req.socket?.remoteAddress || 'unknown'
}

function isAllowedCallbackOrigin(origin: string, req: IncomingMessage, port: number): boolean {
  if (!origin) return false
  if (
    origin.startsWith('chrome-extension://') ||
    origin.startsWith('moz-extension://') ||
    origin.startsWith('safari-web-extension://')
  ) {
    return true
  }
  const sameOrigin = resolveRequestOrigin(req, port)
  if (origin === sameOrigin) return true

  const configured = (process.env.QUOTA2API_CORS_ORIGINS || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
  return configured.includes(origin)
}

function buildCorsHeaders(req: IncomingMessage, port: number): Record<string, string> {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : ''
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Quota2API-Token',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
  if (origin && isAllowedCallbackOrigin(origin, req, port)) {
    headers['Access-Control-Allow-Origin'] = origin
  }
  return headers
}

function resolveOrGenerateWebPassword(host: string, explicitPassword?: string): {
  password: string
  generated: boolean
  passwordFilePath?: string
} {
  let filePassword = ''
  const passwordFileEnv = process.env.QUOTA2API_WEB_PASSWORD_FILE?.trim()
  if (!explicitPassword && passwordFileEnv) {
    try {
      if (fs.existsSync(passwordFileEnv)) {
        filePassword = fs.readFileSync(passwordFileEnv, 'utf8').trim()
      }
    } catch (err) {
      console.warn('[Quota2API Web] Failed to read QUOTA2API_WEB_PASSWORD_FILE:', err instanceof Error ? err.message : String(err))
    }
  }
  const provided = (explicitPassword ?? (filePassword || process.env.QUOTA2API_WEB_PASSWORD) ?? '').trim()
  if (provided) {
    return { password: provided, generated: false }
  }
  if (isLoopbackHost(host)) {
    return { password: '', generated: false }
  }

  const dataDir =
    process.env.QUOTA2API_DATA_DIR?.trim() ||
    path.join(process.env.HOME || process.env.USERPROFILE || process.cwd(), '.quota2api')
  const passwordFilePath = path.join(dataDir, '.web-password')

  try {
    if (fs.existsSync(passwordFilePath)) {
      const existing = fs.readFileSync(passwordFilePath, 'utf8').trim()
      if (existing) {
        return { password: existing, generated: false, passwordFilePath }
      }
    }
  } catch {
    // fall through to generate a new password
  }

  const generated = crypto.randomBytes(24).toString('base64url')
  try {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(passwordFilePath, `${generated}
`, { encoding: 'utf8', mode: 0o600 })
    try {
      fs.chmodSync(passwordFilePath, 0o600)
    } catch {
      // ignore chmod errors on unsupported filesystems
    }
  } catch (err) {
    console.warn('[Quota2API Web] Could not persist auto-generated password file:', err instanceof Error ? err.message : String(err))
  }
  return { password: generated, generated: true, passwordFilePath }
}

function seedInitialApiKey(explicitApiKey?: string): void {
  let fileKey = ''
  const keyFileEnv = process.env.QUOTA2API_API_KEY_FILE?.trim()
  let fromKeyFile = false
  if (!explicitApiKey && keyFileEnv) {
    try {
      if (fs.existsSync(keyFileEnv)) {
        fileKey = fs.readFileSync(keyFileEnv, 'utf8').trim()
        fromKeyFile = Boolean(fileKey)
      }
    } catch (err) {
      console.warn('[Quota2API Web] Failed to read QUOTA2API_API_KEY_FILE:', err instanceof Error ? err.message : String(err))
    }
  }

  const initialKey = (explicitApiKey ?? (fileKey || process.env.QUOTA2API_API_KEY) ?? '').trim()
  if (!initialKey) {
    return
  }

  const config = storeManager.getConfig()
  const existingKeys = config.apiKeys || []
  const alreadyExists = existingKeys.some(
    (entry) => typeof entry.key === 'string' && timingSafeEquals(entry.key, initialKey)
  )

  if (!alreadyExists) {
    storeManager.updateConfig({
      enableApiKey: true,
      apiKeys: [
        ...existingKeys,
        {
          id: `initial-api-key-${crypto.randomBytes(6).toString('hex')}`,
          name: 'Initial API Key',
          key: initialKey,
          enabled: true,
          createdAt: Date.now(),
          usageCount: 0,
        },
      ],
    })
    console.log('[Quota2API Web] Seeded initial API Key and ensured API Key authentication is enabled.')
  }

  // Remove one-time seed file after persisting to encrypted storage
  if (fromKeyFile && keyFileEnv) {
    try {
      fs.unlinkSync(keyFileEnv)
    } catch {
      // ignore cleanup errors
    }
  }
}

function resolveExtensionZipPath(): string | null {
  const candidates = [
    process.env.QUOTA2API_EXTENSION_ZIP,
    path.resolve(process.cwd(), 'out/extension/quota2api-browser-extension.zip'),
    path.resolve(__dirname, '../extension/quota2api-browser-extension.zip'),
    path.resolve(__dirname, '../../out/extension/quota2api-browser-extension.zip'),
  ].filter((v): v is string => Boolean(v && v.trim()))

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate
    }
  }
  return null
}

export async function startWebServer(options: WebServerOptions = {}): Promise<RunningWebServer> {
  const envPort = Number(process.env.QUOTA2API_PORT || process.env.PORT || 8080)
  const port = options.port ?? (Number.isFinite(envPort) && envPort >= 0 ? envPort : 8080)
  const host = options.host || process.env.QUOTA2API_HOST || process.env.HOST || '127.0.0.1'
  const staticDir = resolveStaticDir(options.staticDir)
  const resolvedAuth = resolveOrGenerateWebPassword(host, options.webPassword)
  const webPassword = resolvedAuth.password
  if (resolvedAuth.generated) {
    console.warn(
      `[Quota2API Web] Listening on non-loopback address (${host}) without QUOTA2API_WEB_PASSWORD. ` +
      `Auto-generated one-time initial password (saved to ${resolvedAuth.passwordFilePath || '.web-password'} with mode 0600): ${webPassword}`
    )
  }
  const autoStartProxy =
    options.autoStartProxy ??
    (process.env.QUOTA2API_PROXY_AUTO_START !== 'false' && process.env.QUOTA2API_PROXY_AUTO_START !== '0')
  const startBackgroundSchedulers = options.startBackgroundSchedulers ?? true

  // Ephemeral or deterministic signing key for Web UI session cookies
  const sessionSigningSecret = crypto
    .createHash('sha256')
    .update(`${webPassword}:${process.env.QUOTA2API_SESSION_SECRET || crypto.randomBytes(32).toString('hex')}`)
    .digest('hex')

  // Configure ProxyServer in single-port Web-hosted mode before core handler init
  proxyServer.enableWebHostedMode(port, host)

  const transport = createWebRpcTransport(pkg.version || '1.7.0-beta.2')
  await registerCoreHandlers(transport, {
    autoStartProxy,
    defaultProxyPort: port,
    defaultProxyHost: host,
  })

  seedInitialApiKey(options.initialApiKey)

  if (startBackgroundSchedulers) {
    checkinManager.start()
    accountHealthManager.start()
  }

  const proxyHandler = proxyServer.getRequestCallback()
  const MAX_SSE_CLIENTS = 100
  const MAX_SSE_CLIENT_BACKLOG_BYTES = 256 * 1024
  const sseClients = new Set<ServerResponse>()
  const oauthCallbackSessions = new Map<string, WebOAuthSession>()

  const pruneExpiredOAuthSessions = () => {
    const now = Date.now()
    for (const [id, session] of oauthCallbackSessions.entries()) {
      if (session.expiresAt <= now) {
        oauthCallbackSessions.delete(id)
      }
    }
  }

  const unsubscribeBroadcast = transport.subscribe((channel, args) => {
    if (sseClients.size === 0) return
    const frame = `data: ${JSON.stringify({ channel, args })}\n\n`
    for (const client of sseClients) {
      if (client.writableEnded || client.destroyed || client.writableLength > MAX_SSE_CLIENT_BACKLOG_BYTES) {
        sseClients.delete(client)
        try {
          client.end()
        } catch {
          // ignore cleanup errors
        }
        continue
      }
      try {
        client.write(frame)
      } catch {
        sseClients.delete(client)
      }
    }
  })

  const heartbeatTimer = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': keepalive\n\n')
      } catch {
        sseClients.delete(client)
      }
    }
  }, 25000)
  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref()
  }

  const loginRateLimiter = new SlidingWindowRateLimiter({ maxAttempts: 10, windowMs: 15 * 60 * 1000 })

  const hasExplicitPasswordToken = (req: IncomingMessage): boolean => {
    if (!webPassword) return false
    const authHeader = req.headers.authorization || ''
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim()
      if (timingSafeEquals(token, webPassword)) {
        return true
      }
    }
    const customToken = typeof req.headers['x-quota2api-token'] === 'string'
      ? req.headers['x-quota2api-token'].trim()
      : ''
    if (customToken && timingSafeEquals(customToken, webPassword)) {
      return true
    }
    return false
  }

  const isRequestAuthenticated = (req: IncomingMessage): boolean => {
    if (!webPassword) return isLoopbackHost(host)

    const authHeader = req.headers.authorization || ''
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim()
      if (timingSafeEquals(token, webPassword)) {
        return true
      }
    }

    const customToken = typeof req.headers['x-quota2api-token'] === 'string'
      ? req.headers['x-quota2api-token'].trim()
      : ''
    if (customToken && timingSafeEquals(customToken, webPassword)) {
      return true
    }

    const cookies = parseCookies(req.headers.cookie)
    return verifySessionToken(cookies[SESSION_COOKIE_NAME], sessionSigningSecret)
  }

  const server = http.createServer(async (req, res) => {
    const rawUrl = req.url || '/'
    let pathname = '/'
    try {
      pathname = new URL(rawUrl, `http://${req.headers.host || 'localhost'}`).pathname
    } catch {
      pathname = rawUrl.split('?')[0] || '/'
    }

    // 1. Web UI Auth, RPC & SSE endpoints (/api/web/*)
    if (isWebApiPath(pathname)) {
      if (req.method === 'GET' && pathname === '/api/web/auth/status') {
        sendJson(res, 200, {
          authRequired: Boolean(webPassword),
          authenticated: isRequestAuthenticated(req),
          version: pkg.version || '1.7.0-beta.2',
          extensionAvailable: Boolean(resolveExtensionZipPath()),
        })
        return
      }

      // Browser Extension / External OAuth Callback endpoint (CORS-enabled, supports one-time session token or Web password)
      if (pathname === '/api/web/oauth/callback') {
        const corsHeaders = buildCorsHeaders(req, port)
        if (req.method === 'OPTIONS') {
          res.writeHead(204, corsHeaders)
          res.end()
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'Method not allowed' }, corsHeaders)
          return
        }

        try {
          pruneExpiredOAuthSessions()
          const parsedUrl = new URL(rawUrl, `http://${req.headers.host || 'localhost'}`)
          const body = await readJsonBody(req, 2 * 1024 * 1024)

          const sessionId = String(body?.sessionId || parsedUrl.searchParams.get('session') || '').trim()
          const authHeader = req.headers.authorization || ''
          const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
          const headerToken = typeof req.headers['x-quota2api-token'] === 'string'
            ? req.headers['x-quota2api-token'].trim()
            : ''
          const providedToken = String(
            body?.token || parsedUrl.searchParams.get('token') || bearerToken || headerToken || ''
          ).trim()

          const activeSession = sessionId ? oauthCallbackSessions.get(sessionId) : undefined
          const hasValidSessionToken = Boolean(
            activeSession &&
            providedToken &&
            timingSafeEquals(providedToken, activeSession.callbackToken)
          )

          if (!hasValidSessionToken && !hasExplicitPasswordToken(req)) {
            sendJson(res, 401, { ok: false, error: 'Invalid or expired callback token' }, corsHeaders)
            return
          }

          const rawProviderType = String(
            body?.providerType ||
              activeSession?.providerType ||
              detectProviderTypeFromHost(body?.url) ||
              ''
          ).trim() as ProviderType

          if (!rawProviderType) {
            sendJson(
              res,
              400,
              { ok: false, error: 'Missing providerType and could not detect provider from URL' },
              corsHeaders
            )
            return
          }

          const providerId = String(body?.providerId || activeSession?.providerId || rawProviderType).trim()

          const extracted = extractCredentialsForProvider(rawProviderType, {
            url: typeof body?.url === 'string' ? body.url : undefined,
            headers: body?.headers && typeof body.headers === 'object' ? body.headers : undefined,
            cookies: body?.cookies && typeof body.cookies === 'object' ? body.cookies : undefined,
            rawCookieHeader: typeof body?.rawCookieHeader === 'string' ? body.rawCookieHeader : undefined,
            localStorage: body?.localStorage && typeof body.localStorage === 'object' ? body.localStorage : undefined,
            credentials: body?.credentials && typeof body.credentials === 'object' ? body.credentials : undefined,
          })

          if (!extracted.success) {
            sendJson(
              res,
              400,
              {
                ok: false,
                error: extracted.error || 'Failed to extract provider credentials',
                detectedFields: extracted.detectedFields,
                missingFields: extracted.missingFields,
              },
              corsHeaders
            )
            return
          }

          let validation: {
            valid: boolean
            error?: string
            accountInfo?: { userId?: string; email?: string; name?: string }
          } | null = null

          if (body?.skipValidation !== true) {
            try {
              const resVal = await oauthManager.validateToken(providerId, rawProviderType, extracted.credentials)
              validation = {
                valid: Boolean(resVal?.valid),
                error: resVal?.error,
                accountInfo: resVal?.accountInfo,
              }
            } catch (valErr) {
              validation = {
                valid: false,
                error: valErr instanceof Error ? valErr.message : String(valErr),
              }
            }
          }

          let savedAccountId: string | undefined
          if (body?.autoSave === true) {
            const accountName =
              (typeof body?.accountName === 'string' && body.accountName.trim()) ||
              validation?.accountInfo?.name ||
              validation?.accountInfo?.email ||
              `${rawProviderType}-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`

            const createdAccount = AccountManager.create({
              providerId,
              name: accountName,
              email: validation?.accountInfo?.email,
              credentials: extracted.credentials,
            })
            savedAccountId = createdAccount.id
          }

          if (activeSession) {
            oauthCallbackSessions.delete(activeSession.sessionId)
          }

          transport.broadcast(IpcChannels.OAUTH_CALLBACK, {
            success: true,
            providerId,
            providerType: rawProviderType,
            sessionId: activeSession?.sessionId || sessionId || undefined,
            credentials: extracted.credentials,
            accountInfo: validation?.accountInfo,
          })

          sendJson(
            res,
            200,
            {
              ok: true,
              providerId,
              providerType: rawProviderType,
              sessionId: activeSession?.sessionId || sessionId || undefined,
              detectedFields: extracted.detectedFields,
              validation,
              savedAccountId,
            },
            corsHeaders
          )
        } catch (error) {
          sendJson(
            res,
            400,
            { ok: false, error: error instanceof Error ? error.message : String(error) },
            corsHeaders
          )
        }
        return
      }

      if (req.method === 'POST' && pathname === '/api/web/auth/login') {
        try {
          const clientIp = getClientIp(req)
          const limitCheck = loginRateLimiter.check(clientIp)
          if (!limitCheck.allowed) {
            sendJson(
              res,
              429,
              { ok: false, error: 'Too many login attempts. Please try again later.' },
              { 'Retry-After': String(limitCheck.retryAfterSeconds) }
            )
            return
          }
          const body = await readJsonBody(req, 16 * 1024)
          const provided = typeof body?.password === 'string' ? body.password : ''
          if (!webPassword) {
            sendJson(res, 200, { ok: true, authRequired: false })
            return
          }
          if (!provided || !timingSafeEquals(provided, webPassword)) {
            const afterFail = loginRateLimiter.recordFailure(clientIp)
            if (!afterFail.allowed) {
              sendJson(
                res,
                429,
                { ok: false, error: 'Too many login attempts. Please try again later.' },
                { 'Retry-After': String(afterFail.retryAfterSeconds) }
              )
              return
            }
            sendJson(res, 401, { ok: false, error: 'Invalid password' })
            return
          }
          loginRateLimiter.reset(clientIp)
          const expiresAt = Date.now() + SESSION_TTL_MS
          const token = createSessionToken(sessionSigningSecret, expiresAt)
          const secureFlag = isSecureRequest(req) ? '; Secure' : ''
          const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
          sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie })
        } catch (error) {
          sendJson(res, 400, {
            ok: false,
            error: error instanceof Error ? error.message : 'Invalid request',
          })
        }
        return
      }

      if (req.method === 'POST' && pathname === '/api/web/auth/logout') {
        const secureFlag = isSecureRequest(req) ? '; Secure' : ''
        const clearCookie = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=0`
        sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie })
        return
      }

      if (!isRequestAuthenticated(req)) {
        sendJson(res, 401, { ok: false, error: 'Authentication required' })
        return
      }

      if (req.method === 'POST' && pathname === '/api/web/rpc') {
        try {
          const body = await readJsonBody(req)
          const channel = typeof body?.channel === 'string' ? body.channel : ''
          const args = Array.isArray(body?.args) ? body.args : []
          if (!channel) {
            sendJson(res, 400, { ok: false, error: 'Missing RPC channel' })
            return
          }
          const result = await transport.invoke(channel, args)
          sendJson(res, 200, { ok: true, result })
        } catch (error) {
          sendJson(res, 500, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          })
        }
        return
      }

      if (req.method === 'GET' && pathname === '/api/web/events') {
        if (sseClients.size >= MAX_SSE_CLIENTS) {
          sendJson(res, 503, { ok: false, error: 'Too many active event stream connections' })
          return
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        })
        res.write(': connected\n\n')
        sseClients.add(res)
        req.on('close', () => {
          sseClients.delete(res)
        })
        return
      }

      if (req.method === 'POST' && pathname === '/api/web/oauth/session') {
        try {
          pruneExpiredOAuthSessions()
          const body = await readJsonBody(req, 16 * 1024)
          const providerType = String(body?.providerType || body?.providerId || '').trim() as ProviderType
          const providerId = String(body?.providerId || providerType).trim()
          if (!providerType) {
            sendJson(res, 400, { ok: false, error: 'Missing providerType' })
            return
          }

          // Cap active sessions to prevent unbounded memory growth
          if (oauthCallbackSessions.size >= MAX_OAUTH_SESSIONS) {
            const oldestKey = oauthCallbackSessions.keys().next().value
            if (oldestKey) oauthCallbackSessions.delete(oldestKey)
          }

          const sessionId = crypto.randomBytes(12).toString('hex')
          const callbackToken = crypto.randomBytes(24).toString('hex')
          const now = Date.now()
          const expiresAt = now + OAUTH_SESSION_TTL_MS

          oauthCallbackSessions.set(sessionId, {
            sessionId,
            callbackToken,
            providerId,
            providerType,
            createdAt: now,
            expiresAt,
          })

          let origin = resolveRequestOrigin(req, port)
          if (typeof body?.publicBaseUrl === 'string' && body.publicBaseUrl.trim()) {
            try {
              const parsed = new URL(body.publicBaseUrl.trim())
              if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                origin = parsed.origin
              }
            } catch {
              // ignore invalid override
            }
          }

          const callbackUrl = `${origin}/api/web/oauth/callback?session=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(callbackToken)}`
          const extractionConfig = getTokenExtractionConfig(providerType)

          sendJson(res, 200, {
            ok: true,
            sessionId,
            callbackToken,
            callbackUrl,
            providerId,
            providerType,
            loginUrl: extractionConfig?.loginUrl || '',
            expiresAt,
            extensionAvailable: Boolean(resolveExtensionZipPath()),
          })
        } catch (error) {
          sendJson(res, 400, {
            ok: false,
            error: error instanceof Error ? error.message : 'Invalid request',
          })
        }
        return
      }

      if (req.method === 'GET' && pathname === '/api/web/extension.zip') {
        const zipPath = resolveExtensionZipPath()
        if (!zipPath) {
          sendJson(res, 404, { ok: false, error: 'Browser extension archive is not bundled in this build' })
          return
        }
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="Quota2API-Browser-Extension.zip"',
          'Cache-Control': 'no-cache',
        })
        fs.createReadStream(zipPath).pipe(res)
        return
      }

      sendJson(res, 404, { ok: false, error: `Unknown web API endpoint: ${pathname}` })
      return
    }

    // 2. Proxy, Health, Stats & Management API routes -> existing Koa ProxyServer
    if (isProxyApiPath(pathname)) {
      proxyHandler(req, res)
      return
    }

    // 3. Static SPA assets (built from the shared src/renderer codebase)
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (serveStaticFile(staticDir, pathname, res)) {
        return
      }
    }

    // 4. Fallback to ProxyServer (e.g., GET / when staticDir is not built or JSON clients)
    proxyHandler(req, res)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })

  const address = server.address()
  const actualPort = typeof address === 'object' && address ? address.port : port

  // Sync actual bound port (helpful when port=0 in tests)
  if (actualPort !== port) {
    proxyServer.enableWebHostedMode(actualPort, host)
  }

  const close = async (): Promise<void> => {
    clearInterval(heartbeatTimer)
    unsubscribeBroadcast()
    for (const client of sseClients) {
      try {
        client.end()
      } catch {
        // ignore
      }
    }
    sseClients.clear()

    if (startBackgroundSchedulers) {
      checkinManager.stop()
      accountHealthManager.stop()
    }
    if (proxyServer.isRunning()) {
      await proxyServer.stop().catch(() => {})
    }
    storeManager.flushPendingWrites()

    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }

  return {
    server,
    port: actualPort,
    host,
    transport,
    close,
  }
}

export async function runCli(): Promise<void> {
  process.on('uncaughtException', (error) => {
    console.error('[WebServer] Fatal Uncaught Exception:', error)
    try {
      storeManager.flushPendingWrites()
    } catch {
      // ignore flush error during crash
    }
    process.exit(1)
  })
  process.on('unhandledRejection', (reason) => {
    console.error('[WebServer] Unhandled Rejection:', reason)
  })

  const running = await startWebServer()
  const hasPassword = Boolean(process.env.QUOTA2API_WEB_PASSWORD?.trim() || process.env.QUOTA2API_WEB_PASSWORD_FILE?.trim())
  console.log(`[Quota2API Web] Server listening on http://${running.host}:${running.port}`)
  console.log(`[Quota2API Web] OpenAI API endpoint: http://${running.host}:${running.port}/v1`)
  console.log(`[Quota2API Web] Health endpoint: http://${running.host}:${running.port}/api/health`)
  if (!hasPassword) {
    console.warn(
      '[Quota2API Web] Warning: QUOTA2API_WEB_PASSWORD is not set. Set QUOTA2API_WEB_PASSWORD when exposing the Web UI outside localhost.'
    )
  }

  const shutdown = async (signal: string) => {
    console.log(`[Quota2API Web] Received ${signal}, shutting down gracefully...`)
    await running.close()
    process.exit(0)
  }

  process.once('SIGINT', () => void shutdown('SIGINT'))
  process.once('SIGTERM', () => void shutdown('SIGTERM'))
}
