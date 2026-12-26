/**
 * Account Health Manager
 *
 * - Periodically checks validity of all accounts across all enabled providers
 * - Dispatches webhook alerts when unhealthy/expired accounts are detected (with cooldown deduplication)
 * - Generates structured health reports for both the desktop UI and LAN `GET /api/health` endpoint
 */

import axios from 'axios'
import { storeManager } from '../store/store'
import {
  DEFAULT_ACCOUNT_HEALTH_CHECK_CONFIG,
  type Account,
  type AccountHealthCheckConfig,
  type AccountHealthReport,
  type HealthCheckAccountIssue,
  type HealthCheckProviderSummary,
  type Provider,
  type WebhookTestResult,
} from '../store/types'
import { ProviderChecker } from '../providers/checker'
import { isSafeExternalUrl } from '../utils/safeExternalUrl'
import { validateOutboundUrl } from '../utils/outboundUrlValidator'
import { isAuthFailure, isRetryableFailure } from '../proxy/utils/errorClassification'

const MIN_INTERVAL_MINUTES = 5
const MAX_INTERVAL_MINUTES = 1440
const DEFAULT_CONCURRENCY = 4
const WEBHOOK_TIMEOUT_MS = 10000

/**
 * Pure helper to build a structured AccountHealthReport from providers and accounts.
 */
export function buildAccountHealthReport(
  providers: Provider[],
  accounts: Account[],
  options?: { checkedAt?: number; lastScheduledCheckAt?: number }
): AccountHealthReport {
  const checkedAt = options?.checkedAt ?? Date.now()
  const accountsByProvider = new Map<string, Account[]>()

  for (const account of accounts) {
    const list = accountsByProvider.get(account.providerId) || []
    list.push(account)
    accountsByProvider.set(account.providerId, list)
  }

  const providerSummaries: HealthCheckProviderSummary[] = []
  let totalAccounts = 0
  let healthyAccounts = 0
  let unhealthyAccounts = 0
  let healthyProviders = 0
  let unhealthyProviders = 0

  for (const provider of providers) {
    // Include enabled providers, plus any disabled provider that still has accounts configured
    const providerAccounts = accountsByProvider.get(provider.id) || []
    if (!provider.enabled && providerAccounts.length === 0) {
      continue
    }
    if (!provider.enabled) {
      continue
    }

    // Exclude user-disabled (inactive) accounts so manually disabled accounts
    // do not trigger 503 unhealthy alerts (consistent with checkAllAccounts).
    const activeScopeAccounts = providerAccounts.filter((acc) => acc.status !== 'inactive')

    let providerHealthy = 0
    let providerUnhealthy = 0
    const errorAccounts: HealthCheckAccountIssue[] = []

    for (const acc of activeScopeAccounts) {
      if (acc.status === 'active') {
        providerHealthy++
      } else {
        providerUnhealthy++
        errorAccounts.push({
          accountId: acc.id,
          accountName: acc.name,
          status: acc.status,
          errorMessage: acc.errorMessage,
          lastChecked: acc.lastStatusCheck,
        })
      }
    }

    totalAccounts += activeScopeAccounts.length
    healthyAccounts += providerHealthy
    unhealthyAccounts += providerUnhealthy

    const status: HealthCheckProviderSummary['status'] =
      providerUnhealthy > 0
        ? 'unhealthy'
        : activeScopeAccounts.length > 0
          ? 'healthy'
          : 'empty'

    if (providerUnhealthy > 0) {
      unhealthyProviders++
    } else {
      healthyProviders++
    }

    providerSummaries.push({
      providerId: provider.id,
      providerName: provider.name,
      enabled: provider.enabled,
      totalAccounts: activeScopeAccounts.length,
      healthyAccounts: providerHealthy,
      unhealthyAccounts: providerUnhealthy,
      status,
      ...(errorAccounts.length > 0 ? { errorAccounts } : {}),
    })
  }

  const healthy = unhealthyAccounts === 0

  return {
    status: healthy ? 'ok' : 'degraded',
    healthy,
    checkedAt,
    ...(options?.lastScheduledCheckAt ? { lastScheduledCheckAt: options.lastScheduledCheckAt } : {}),
    summary: {
      totalProviders: providerSummaries.length,
      healthyProviders,
      unhealthyProviders,
      totalAccounts,
      healthyAccounts,
      unhealthyAccounts,
    },
    providers: providerSummaries,
  }
}

/**
 * Format HTTP status code and JSON body for the LAN `GET /api/health` endpoint.
 * - Returns HTTP 200 when all accounts across all enabled providers are healthy (with per-provider healthy counts).
 * - Returns HTTP 503 when any account is unhealthy (with per-provider healthy counts, error counts, and error details).
 */
export function buildApiHealthResponse(report: AccountHealthReport): {
  statusCode: number
  body: Record<string, unknown>
} {
  if (report.healthy) {
    return {
      statusCode: 200,
      body: {
        status: 'ok',
        healthy: true,
        checkedAt: report.checkedAt,
        ...(report.lastScheduledCheckAt ? { lastScheduledCheckAt: report.lastScheduledCheckAt } : {}),
        summary: report.summary,
        providers: report.providers.map((p) => ({
          providerId: p.providerId,
          providerName: p.providerName,
          totalAccounts: p.totalAccounts,
          healthyAccounts: p.healthyAccounts,
        })),
      },
    }
  }

  return {
    statusCode: 503,
    body: {
      status: 'unhealthy',
      healthy: false,
      checkedAt: report.checkedAt,
      ...(report.lastScheduledCheckAt ? { lastScheduledCheckAt: report.lastScheduledCheckAt } : {}),
      summary: report.summary,
      providers: report.providers.map((p) => ({
        providerId: p.providerId,
        providerName: p.providerName,
        totalAccounts: p.totalAccounts,
        healthyAccounts: p.healthyAccounts,
        unhealthyAccounts: p.unhealthyAccounts,
        ...(p.errorAccounts && p.errorAccounts.length > 0 ? { errorAccounts: p.errorAccounts } : {}),
      })),
    },
  }
}

/**
 * Format a webhook payload compatible with generic JSON receivers as well as
 * Feishu/Lark, DingTalk, WeCom, Slack, and Discord webhooks.
 */
export function formatHealthWebhookPayload(report: AccountHealthReport, isTest: boolean = false): Record<string, unknown> {
  const affectedLines: string[] = []
  for (const p of report.providers) {
    if (p.unhealthyAccounts > 0) {
      const details = (p.errorAccounts || [])
        .map((a) => `${a.accountName}(${a.status}${a.errorMessage ? `: ${a.errorMessage}` : ''})`)
        .join(', ')
      affectedLines.push(
        `- ${p.providerName}: 正常 ${p.healthyAccounts} / 异常 ${p.unhealthyAccounts}${details ? ` [${details}]` : ''}`
      )
    }
  }

  const title = isTest
    ? '[Quota2API] Webhook 告警测试'
    : `[Quota2API] 账号健康告警：发现 ${report.summary.unhealthyAccounts} 个异常账号`

  const summaryLine = `总计 ${report.summary.totalProviders} 个渠道，${report.summary.totalAccounts} 个账号（正常 ${report.summary.healthyAccounts}，异常 ${report.summary.unhealthyAccounts}）`
  const messageText = isTest
    ? `${title}\n${summaryLine}\n当前所有渠道账号状态正常，Webhook 配置可用。`
    : `${title}\n${summaryLine}\n${affectedLines.join('\n')}`

  return {
    event: isTest ? 'quota2api.account_health_test' : 'quota2api.account_health_alert',
    timestamp: new Date(report.checkedAt).toISOString(),
    title,
    text: messageText,
    msg_type: 'text',
    msgtype: 'text',
    content: { text: messageText },
    report,
  }
}

function normalizeHealthCheckConfig(raw?: Partial<AccountHealthCheckConfig>): AccountHealthCheckConfig {
  const intervalRaw = Number(raw?.intervalMinutes)
  const intervalMinutes = Number.isFinite(intervalRaw)
    ? Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(intervalRaw)))
    : DEFAULT_ACCOUNT_HEALTH_CHECK_CONFIG.intervalMinutes

  const cooldownRaw = Number(raw?.webhookCooldownMinutes)
  const webhookCooldownMinutes = Number.isFinite(cooldownRaw)
    ? Math.min(MAX_INTERVAL_MINUTES, Math.max(1, Math.round(cooldownRaw)))
    : (DEFAULT_ACCOUNT_HEALTH_CHECK_CONFIG.webhookCooldownMinutes ?? 30)

  return {
    enabled: raw?.enabled ?? DEFAULT_ACCOUNT_HEALTH_CHECK_CONFIG.enabled,
    intervalMinutes,
    webhookEnabled: raw?.webhookEnabled ?? DEFAULT_ACCOUNT_HEALTH_CHECK_CONFIG.webhookEnabled,
    webhookUrl: typeof raw?.webhookUrl === 'string' ? raw.webhookUrl.trim() : '',
    webhookSecret: typeof raw?.webhookSecret === 'string' ? raw.webhookSecret.trim() : '',
    webhookCooldownMinutes,
  }
}

export class AccountHealthManager {
  private timer: ReturnType<typeof setInterval> | null = null
  private isChecking = false
  private lastScheduledCheckAt: number | undefined
  private lastAlertFingerprint: string | null = null
  private lastAlertSentAt = 0

  getConfig(): AccountHealthCheckConfig {
    const config = storeManager.getConfig()
    return normalizeHealthCheckConfig(config.accountHealthCheck)
  }

  updateConfig(updates: Partial<AccountHealthCheckConfig>): AccountHealthCheckConfig {
    const merged = normalizeHealthCheckConfig({
      ...this.getConfig(),
      ...updates,
    })
    storeManager.updateConfig({ accountHealthCheck: merged })
    this.reschedule()
    return merged
  }

  start(): void {
    this.stop()
    const cfg = this.getConfig()
    if (!cfg.enabled) {
      return
    }

    const intervalMs = cfg.intervalMinutes * 60 * 1000
    this.timer = setInterval(() => {
      void this.checkAllAccounts({ triggerWebhook: true })
    }, intervalMs)

    if (typeof this.timer.unref === 'function') {
      this.timer.unref()
    }
    console.log(`[AccountHealth] Periodic account check started (every ${cfg.intervalMinutes} min)`)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  reschedule(): void {
    this.start()
  }

  /**
   * Build an instant read-only health report from persisted account states.
   */
  buildHealthReport(): AccountHealthReport {
    const providers = storeManager.getProviders()
    const accounts = storeManager.getAccounts(false)
    return buildAccountHealthReport(providers, accounts, {
      checkedAt: Date.now(),
      lastScheduledCheckAt: this.lastScheduledCheckAt,
    })
  }

  /**
   * Actively validate all accounts across all enabled providers using ProviderChecker.
   */
  async checkAllAccounts(options?: {
    triggerWebhook?: boolean
    forceWebhook?: boolean
  }): Promise<AccountHealthReport> {
    if (this.isChecking) {
      return this.buildHealthReport()
    }

    this.isChecking = true
    try {
      const providers = storeManager.getProviders().filter((p) => p.enabled)
      const tasks: Array<{ provider: Provider; account: Account }> = []

      for (const provider of providers) {
        const accounts = storeManager.getAccountsByProviderId(provider.id, true)
        for (const account of accounts) {
          // Skip user-disabled accounts so health checks never silently re-enable them
          if (account.status === 'inactive') {
            continue
          }
          tasks.push({ provider, account })
        }
      }

      // Bounded concurrency pool to avoid overwhelming upstream providers
      let cursor = 0
      const workers = Array.from(
        { length: Math.min(DEFAULT_CONCURRENCY, Math.max(1, tasks.length)) },
        async () => {
          while (cursor < tasks.length) {
            const current = tasks[cursor++]
            if (!current) break
            const { provider, account } = current
            const checkedAt = Date.now()
            try {
              const result = await ProviderChecker.checkAccountToken(provider, account)
              if (result.valid) {
                const updatedCredentials =
                  result.updatedCredentials && Object.keys(result.updatedCredentials).length > 0
                    ? { ...account.credentials, ...result.updatedCredentials }
                    : undefined
                storeManager.updateAccount(account.id, {
                  status: 'active',
                  errorMessage: undefined,
                  lastStatusCheck: checkedAt,
                  ...(updatedCredentials ? { credentials: updatedCredentials } : {}),
                })
              } else {
                const errText = result.error || 'Account validation failed'
                const transient =
                  !isAuthFailure(undefined, errText) &&
                  isRetryableFailure(undefined, errText) &&
                  /(timeout|timed out|econn|enotfound|ehostunreach|network|socket|rate.?limit|429|50[0-4]|service unavailable|temporarily)/i.test(errText)
                if (transient) {
                  storeManager.updateAccount(account.id, {
                    errorMessage: errText,
                    lastStatusCheck: checkedAt,
                  })
                } else {
                  storeManager.updateAccount(account.id, {
                    status: 'expired',
                    errorMessage: errText,
                    lastStatusCheck: checkedAt,
                  })
                }
              }
            } catch (error) {
              const message = error instanceof Error ? error.message : 'Account validation error'
              const transient = isRetryableFailure(undefined, error)
              if (transient) {
                storeManager.updateAccount(account.id, {
                  errorMessage: message,
                  lastStatusCheck: checkedAt,
                })
              } else {
                storeManager.updateAccount(account.id, {
                  status: 'error',
                  errorMessage: message,
                  lastStatusCheck: checkedAt,
                })
              }
            }
          }
        }
      )

      await Promise.all(workers)
      this.lastScheduledCheckAt = Date.now()

      const report = this.buildHealthReport()

      if (report.healthy) {
        this.lastAlertFingerprint = null
      } else if (options?.triggerWebhook !== false) {
        await this.maybeDispatchWebhookAlert(report, Boolean(options?.forceWebhook))
      }

      return report
    } finally {
      this.isChecking = false
    }
  }

  private buildUnhealthyFingerprint(report: AccountHealthReport): string {
    const items: string[] = []
    for (const p of report.providers) {
      for (const err of p.errorAccounts || []) {
        items.push(`${p.providerId}:${err.accountId}:${err.status}`)
      }
    }
    return items.sort().join('|')
  }

  private async maybeDispatchWebhookAlert(
    report: AccountHealthReport,
    force: boolean
  ): Promise<void> {
    const cfg = this.getConfig()
    if (!cfg.webhookEnabled || !cfg.webhookUrl) {
      return
    }

    const fingerprint = this.buildUnhealthyFingerprint(report)
    const cooldownMs = (cfg.webhookCooldownMinutes ?? 30) * 60 * 1000
    const now = Date.now()

    if (
      !force &&
      this.lastAlertFingerprint === fingerprint &&
      now - this.lastAlertSentAt < cooldownMs
    ) {
      return
    }

    const result = await this.sendWebhookPayload(
      cfg.webhookUrl,
      formatHealthWebhookPayload(report, false),
      cfg.webhookSecret
    )

    if (result.success) {
      this.lastAlertFingerprint = fingerprint
      this.lastAlertSentAt = now
      storeManager.addLog('warn', `Account health webhook alert sent (${report.summary.unhealthyAccounts} unhealthy accounts)`)
    } else {
      storeManager.addLog('error', `Failed to send account health webhook alert: ${result.error || 'Unknown error'}`)
    }
  }

  async sendTestWebhook(
    webhookUrl: string,
    webhookSecret?: string,
    reportOverride?: AccountHealthReport
  ): Promise<WebhookTestResult> {
    const trimmedUrl = (webhookUrl || '').trim()
    const urlCheck = await validateOutboundUrl(trimmedUrl)
    if (!urlCheck.valid) {
      return {
        success: false,
        error: urlCheck.error || 'Webhook URL must use http:// or https://',
      }
    }
    let report = reportOverride
    if (!report) {
      try {
        report = this.buildHealthReport()
      } catch {
        report = buildAccountHealthReport([], [])
      }
    }
    const payload = formatHealthWebhookPayload(report, true)
    return this.sendWebhookPayload(trimmedUrl, payload, webhookSecret)
  }

  private async sendWebhookPayload(
    webhookUrl: string,
    payload: Record<string, unknown>,
    webhookSecret?: string
  ): Promise<WebhookTestResult> {
    const trimmedUrl = (webhookUrl || '').trim()
    const urlCheck = await validateOutboundUrl(trimmedUrl)
    if (!urlCheck.valid) {
      return {
        success: false,
        error: urlCheck.error || 'Webhook URL must use http:// or https://',
      }
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'Quota2API-HealthMonitor/1.0',
      }
      if (webhookSecret && webhookSecret.trim()) {
        headers['X-Quota2API-Secret'] = webhookSecret.trim()
      }

      const response = await axios.post(trimmedUrl, payload, {
        headers,
        timeout: WEBHOOK_TIMEOUT_MS,
        validateStatus: () => true,
      })

      if (response.status >= 200 && response.status < 300) {
        return { success: true, statusCode: response.status }
      }

      return {
        success: false,
        statusCode: response.status,
        error: `Webhook returned HTTP ${response.status}`,
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Webhook request failed',
      }
    }
  }
}

export const accountHealthManager = new AccountHealthManager()
export default accountHealthManager
