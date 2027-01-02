/**
 * Proxy Service Module - Proxy Server Core
 * Implements proxy server based on Koa
 */

import Koa, { type Context, type Next } from 'koa'
import Router from '@koa/router'
import bodyParser from 'koa-bodyparser'
import { Server as HttpServer } from 'http'
import { timingSafeEqual } from 'crypto'
import pkg from '../../../package.json'
import routes from './routes'
import managementRoutes from './routes/management'
import { proxyStatusManager } from './status'
import { storeManager } from '../store/store'
import { sessionManager } from './sessionManager'
import { accountHealthManager, buildApiHealthResponse } from '../health/AccountHealthManager'
import {
  isQwenAiWebTransportAvailable,
  validateQwenAiWebTransportConfig,
} from './adapters/qwen-ai-web-transport'

const SLOW_REQUEST_THRESHOLD_MS = 30000
const API_KEY_USAGE_FLUSH_INTERVAL_MS = 5000

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) {
    return false
  }
  return timingSafeEqual(bufA, bufB)
}

/**
 * Proxy Server Class
 */
export class ProxyServer {
  private app: Koa
  private router: Router
  private server: HttpServer | null = null
  private port: number = 8080
  private host: string = '127.0.0.1'
  private webHosted: boolean = false
  private webProxyActive: boolean = false
  private pendingKeyUsage: Map<string, { count: number; lastUsedAt: number }> = new Map()
  private keyUsageFlushTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    this.app = new Koa()
    this.router = new Router()

    this.setupMiddleware()
    this.setupRoutes()
    this.setupErrorHandler()
  }

  /**
   * Setup middleware
   */
  private resolveAllowedOrigin(ctx: Context): string | null {
    const origin = ctx.get('Origin').trim()
    const isManagement = ctx.path.startsWith('/v0/management')
    const configured = (process.env.QUOTA2API_CORS_ORIGINS || '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean)

    if (isManagement) {
      if (!origin) return null
      if (configured.includes(origin)) return origin
      try {
        const parsed = new URL(origin)
        const host = parsed.hostname.toLowerCase()
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
          return origin
        }
      } catch {
        // invalid origin
      }
      return null
    }

    if (configured.length > 0) {
      return origin && configured.includes(origin) ? origin : null
    }
    return '*'
  }

  private setupMiddleware(): void {
    this.app.use(async (ctx, next) => {
      const allowedOrigin = this.resolveAllowedOrigin(ctx)
      if (allowedOrigin) {
        ctx.set('Access-Control-Allow-Origin', allowedOrigin)
        if (allowedOrigin !== '*') {
          ctx.set('Vary', 'Origin')
        }
      }
      ctx.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
      ctx.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-API-Key, X-Management-Secret, X-Web-Search, X-Reasoning-Effort, X-Deep-Research')
      ctx.set('Access-Control-Max-Age', '86400')

      if (ctx.method === 'OPTIONS') {
        ctx.status = 204
        return
      }

      await next()
    })

    this.app.use(bodyParser({
      jsonLimit: '10mb',
      formLimit: '10mb',
      textLimit: '10mb',
    }))

    // In Web-hosted mode, block /v1/* proxy endpoints when proxy is paused/stopped
    this.app.use(async (ctx, next) => {
      if (this.webHosted && !this.webProxyActive && (ctx.path.startsWith('/v1/') || ctx.path === '/v1')) {
        ctx.status = 503
        ctx.body = {
          error: {
            message: 'Proxy server is currently stopped',
            type: 'service_unavailable',
            code: 'proxy_stopped',
          },
        }
        return
      }
      await next()
    })

    // API Key validation middleware
    this.app.use(async (ctx, next) => {
      // Skip paths that don't require authentication
      const publicPaths = ['/', '/health', '/api/health']
      if (publicPaths.includes(ctx.path)) {
        await next()
        return
      }

      // Skip management API paths - they have their own authentication
      if (ctx.path.startsWith('/v0/management')) {
        await next()
        return
      }

      const config = storeManager.getConfig()
      
      if (config.enableApiKey) {
        const authHeader = ctx.get('Authorization') || ''
        const providedKey = authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : (ctx.get('X-API-Key') || '').trim()

        if (!providedKey) {
          ctx.status = 401
          ctx.body = {
            error: {
              message: 'API key is required',
              type: 'invalid_request_error',
              code: 'missing_api_key',
            },
          }
          return
        }

        const apiKeys = config.apiKeys || []
        const validKey = apiKeys.find(
          k => k.enabled && typeof k.key === 'string' && timingSafeStringEqual(k.key, providedKey)
        )

        if (!validKey) {
          ctx.status = 401
          ctx.body = {
            error: {
              message: 'Invalid API key',
              type: 'invalid_request_error',
              code: 'invalid_api_key',
            },
          }
          return
        }

        this.recordApiKeyUsage(validKey.id)
      }
      
      await next()
    })

    this.app.use(async (ctx, next) => {
      const startTime = Date.now()

      await next()

      const latency = Date.now() - startTime
      const shouldRecordAccessLog =
        !ctx.path.startsWith('/v1/models') &&
        (ctx.status >= 400 || latency >= SLOW_REQUEST_THRESHOLD_MS)

      if (shouldRecordAccessLog) {
        storeManager.addLog('warn', `${ctx.method} ${ctx.path} ${ctx.status} ${latency}ms`, {
          data: {
            method: ctx.method,
            path: ctx.path,
            status: ctx.status,
            latency,
            clientIP: ctx.ip,
            slowRequest: latency >= SLOW_REQUEST_THRESHOLD_MS,
          },
        })
      }
    })
  }

  /**
   * Setup routes
   */
  private setupRoutes(): void {
    // Register OpenAI API routes
    for (const route of routes) {
      this.router.use(route.routes())
      this.router.use(route.allowedMethods())
    }

    this.router.get('/', async (ctx) => {
      ctx.body = {
        name: 'Quota2API Proxy',
        version: pkg.version || '1.4.0',
        description: 'OpenAI API compatible proxy service',
        endpoints: [
          'POST /v1/chat/completions',
          'GET /v1/models',
          'GET /v1/models/:model',
          'POST /v1/completions',
          'GET /api/health',
        ],
      }
    })

    this.router.get('/health', async (ctx) => {
      const status = proxyStatusManager.getRunningStatus()
      const statistics = proxyStatusManager.getStatistics()

      ctx.body = {
        status: status.isRunning ? 'running' : 'stopped',
        uptime: status.uptime,
        statistics: {
          totalRequests: statistics.totalRequests,
          successRequests: statistics.successRequests,
          failedRequests: statistics.failedRequests,
          activeConnections: statistics.activeConnections,
        },
      }
    })

    this.router.get('/api/health', async (ctx) => {
      const shouldRefresh = ctx.query.refresh === 'true' || ctx.query.refresh === '1'
      const report = shouldRefresh
        ? await accountHealthManager.checkAllAccounts({ triggerWebhook: false })
        : accountHealthManager.buildHealthReport()
      const { statusCode, body } = buildApiHealthResponse(report)
      ctx.status = statusCode
      ctx.set('Content-Type', 'application/json')
      ctx.body = body
    })

    this.router.get('/stats', async (ctx) => {
      const statistics = proxyStatusManager.getStatistics()
      ctx.body = statistics
    })

    // Management API enable check middleware
    // This must be registered before management routes
    const managementEnableCheck = async (ctx: Context, next: Next) => {
      if (!ctx.path.startsWith('/v0/management')) {
        await next()
        return
      }

      try {
        const config = storeManager.getConfig()
        if (!config.managementApi?.enableManagementApi) {
          ctx.status = 404
          ctx.body = {
            success: false,
            error: {
              code: 'management_api_disabled',
              message: 'Management API is not enabled',
            },
          }
          return
        }
        await next()
      } catch {
        ctx.status = 503
        ctx.body = {
          success: false,
          error: {
            code: 'service_unavailable',
            message: 'Service is initializing',
          },
        }
      }
    }

    this.app.use(managementEnableCheck)

    // Register all management routes (they already have /v0/management prefix)
    for (const route of managementRoutes) {
      this.app.use(route.routes())
      this.app.use(route.allowedMethods())
    }

    this.app.use(this.router.routes())
    this.app.use(this.router.allowedMethods())

    this.app.use(async (ctx) => {
      ctx.status = 404
      ctx.body = {
        error: {
          message: `Route not found: ${ctx.method} ${ctx.path}`,
          type: 'not_found_error',
        },
      }
    })
  }

  /**
   * Setup error handler
   */
  private setupErrorHandler(): void {
    this.app.on('error', (err, ctx) => {
      const status = err.status || 500
      const message = err.message || 'Internal Server Error'

      storeManager.addLog('error', `Server error: ${message}`, {
        data: {
          status,
          path: ctx.path,
          method: ctx.method,
          stack: err.stack,
        },
      })
    })
  }

  /**
   * Start server
   */
  /**
   * Attach ProxyServer to an external Web HTTP server (Docker / Web mode).
   * Allows toggling proxy availability without shutting down the Web UI HTTP listener.
   */
  enableWebHostedMode(port: number, host: string): void {
    this.webHosted = true
    this.port = port
    this.host = host
    proxyStatusManager.setPort(port)
    proxyStatusManager.setHost(host)
  }

  /**
   * Expose the underlying Koa request handler for Web-hosted single-port routing.
   */
  getRequestCallback() {
    return this.app.callback()
  }

  async start(port?: number, host?: string): Promise<boolean> {
    // Configuration error beats a runtime TypeError: 'web' transport needs the desktop build.
    const transportError = validateQwenAiWebTransportConfig(storeManager.getProviders(), isQwenAiWebTransportAvailable())
    if (transportError) {
      storeManager.addLog('error', `Proxy not started: ${transportError}`)
      return false
    }

    if (this.webHosted) {
      if (this.webProxyActive) {
        return false
      }
      this.port = port || this.port || proxyStatusManager.getPort()
      this.host = host || this.host || proxyStatusManager.getHost()
      sessionManager.initialize()
      this.webProxyActive = true
      proxyStatusManager.start()
      proxyStatusManager.setPort(this.port)
      proxyStatusManager.setHost(this.host)
      storeManager.addLog('info', `Proxy server started in Web mode on ${this.host}:${this.port}`)
      return true
    }

    if (this.server) {
      return false
    }

    this.port = port || proxyStatusManager.getPort()
    this.host = host || proxyStatusManager.getHost()
    
    sessionManager.initialize()

    return new Promise((resolve) => {
      try {
        this.server = this.app.listen(this.port, this.host, () => {
          proxyStatusManager.start()
          proxyStatusManager.setPort(this.port)
          proxyStatusManager.setHost(this.host)

          storeManager.addLog('info', `Proxy server started successfully, listening on ${this.host}:${this.port}`)

          resolve(true)
        })

        this.server.on('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'EADDRINUSE') {
            storeManager.addLog('error', `Port ${this.port} is already in use`)
          } else {
            storeManager.addLog('error', `Server error: ${err.message}`)
          }
          this.server = null
          resolve(false)
        })

        this.server.on('close', () => {
          this.server = null
        })
      } catch (error) {
        storeManager.addLog('error', `Failed to start server: ${error instanceof Error ? error.message : 'Unknown error'}`)
        resolve(false)
      }
    })
  }

  /**
   * Buffer API key usage updates to avoid synchronous disk writes on every request
   */
  private recordApiKeyUsage(keyId: string): void {
    const existing = this.pendingKeyUsage.get(keyId)
    this.pendingKeyUsage.set(keyId, {
      count: (existing?.count ?? 0) + 1,
      lastUsedAt: Date.now(),
    })

    if (!this.keyUsageFlushTimer) {
      this.keyUsageFlushTimer = setTimeout(() => {
        this.flushApiKeyUsage()
      }, API_KEY_USAGE_FLUSH_INTERVAL_MS)
      if (typeof this.keyUsageFlushTimer.unref === 'function') {
        this.keyUsageFlushTimer.unref()
      }
    }
  }

  private flushApiKeyUsage(): void {
    if (this.keyUsageFlushTimer) {
      clearTimeout(this.keyUsageFlushTimer)
      this.keyUsageFlushTimer = null
    }
    if (this.pendingKeyUsage.size === 0) {
      return
    }
    const pending = new Map(this.pendingKeyUsage)
    this.pendingKeyUsage.clear()
    try {
      const latestConfig = storeManager.getConfig()
      if (!latestConfig.apiKeys || latestConfig.apiKeys.length === 0) {
        return
      }
      const updatedKeys = latestConfig.apiKeys.map(k => {
        const delta = pending.get(k.id)
        if (!delta) return k
        return {
          ...k,
          lastUsedAt: delta.lastUsedAt,
          usageCount: k.usageCount + delta.count,
        }
      })
      storeManager.updateConfig({ apiKeys: updatedKeys })
    } catch (error) {
      console.error('[ProxyServer] Failed to flush API key usage statistics:', error)
    }
  }

  /**
   * Stop server
   */
  async stop(): Promise<boolean> {
    this.flushApiKeyUsage()
    if (this.webHosted) {
      if (!this.webProxyActive) {
        return false
      }
      sessionManager.destroy()
      this.webProxyActive = false
      proxyStatusManager.stop()
      storeManager.addLog('info', 'Proxy server stopped (Web UI remains active)')
      return true
    }
    if (!this.server) {
      return false
    }
    
    sessionManager.destroy()

    return new Promise((resolve) => {
      this.server!.close((err) => {
        if (err) {
          storeManager.addLog('error', `Failed to stop server: ${err.message}`)
          resolve(false)
          return
        }

        this.server = null
        proxyStatusManager.stop()

        storeManager.addLog('info', 'Proxy server stopped')

        resolve(true)
      })
    })
  }

  /**
   * Restart server
   */
  async restart(port?: number, host?: string): Promise<boolean> {
    await this.stop()
    return this.start(port, host)
  }

  /**
   * Check if server is running
   */
  isRunning(): boolean {
    if (this.webHosted) {
      return this.webProxyActive && proxyStatusManager.getRunningStatus().isRunning
    }
    return this.server !== null && proxyStatusManager.getRunningStatus().isRunning
  }

  /**
   * Get server port
   */
  getPort(): number {
    return this.port
  }

  /**
   * Get statistics
   */
  getStatistics() {
    return proxyStatusManager.getStatistics()
  }

  /**
   * Get running status
   */
  getStatus() {
    return proxyStatusManager.getRunningStatus()
  }

  /**
   * Reset statistics
   */
  resetStatistics(): void {
    proxyStatusManager.resetStatistics()
  }
}

export const proxyServer = new ProxyServer()
export default proxyServer
