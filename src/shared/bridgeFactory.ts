/**
 * Shared Bridge Factory for window.electronAPI
 * Consumed by BOTH Electron preload (ipcRenderer) and Web renderer (HTTP RPC + SSE)
 * so both desktop and Docker Web share a single API definition.
 */

import { IpcChannels } from './ipcChannels'
import type {
  Provider,
  Account,
  ProxyStatus,
  ProviderCheckResult,
  OAuthResult,
  CurlParseResult,
  AuthType,
  CredentialField,
  LogLevel,
  LogEntry,
  ProviderVendor,
  AppConfig,
  SystemPrompt,
  PromptType,
  EffectiveModel,
  CheckinConfig,
  CheckinSchedulerStatus,
  AccountHealthCheckConfig,
  AccountHealthReport,
  WebhookTestResult,
  ActiveModelCooldown,
  BatchAccountImportResult,
  ClearInvalidAccountsResult,
  BatchAccountValidationResult,
  LegacyChat2ApiDetectionResult,
  LegacyChat2ApiMigrationOptions,
  LegacyChat2ApiMigrationResult,
} from './types'

export interface BridgeTransport {
  isWeb?: boolean
  invoke: (channel: string, ...args: unknown[]) => Promise<any>
  on: (channel: string, callback: (...args: any[]) => void) => () => void
  send: (channel: string, ...args: unknown[]) => void
  resolveManagementApiBaseUrl?: (config: AppConfig) => string
}

type ProviderType = ProviderVendor

interface TokenValidationResult {
  valid: boolean
  tokenType?: string
  expiresAt?: number
  accountInfo?: {
    userId?: string
    email?: string
    name?: string
  }
  error?: string
}

interface CredentialInfo {
  type: string
  value: string
  expiresAt?: number
  refreshToken?: string
}

interface OAuthProgressEvent {
  status: 'idle' | 'pending' | 'success' | 'error' | 'cancelled'
  message: string
  progress?: number
  data?: Record<string, unknown>
}

interface LogFilter {
  level?: LogLevel | 'all'
  keyword?: string
  startTime?: number
  endTime?: number
  limit?: number
  offset?: number
}

interface LogStats {
  total: number
  info: number
  warn: number
  error: number
  debug: number
}

interface LogTrend {
  date: string
  total: number
  info: number
  warn: number
  error: number
}

interface RequestLogEntry {
  id: string
  timestamp: number
  status: 'success' | 'error'
  statusCode: number
  method: string
  url: string
  model: string
  actualModel?: string
  providerId?: string
  providerName?: string
  accountId?: string
  accountName?: string
  requestBody?: string
  userInput?: string
  webSearch?: boolean
  reasoningEffort?: 'low' | 'medium' | 'high'
  responseStatus: number
  responsePreview?: string
  responseBody?: string
  latency: number
  isStream: boolean
  errorMessage?: string
  errorStack?: string
}

interface RequestLogFilter {
  status?: 'success' | 'error'
  providerId?: string
  limit?: number
}

interface RequestLogStats {
  total: number
  success: number
  error: number
  todayTotal: number
  todaySuccess: number
  todayError: number
}

interface RequestLogTrend {
  date: string
  total: number
  success: number
  error: number
  avgLatency: number
}

interface PersistentStatistics {
  totalRequests: number
  successRequests: number
  failedRequests: number
  totalLatency: number
  lastUpdated: number
  modelUsage: Record<string, number>
  providerUsage: Record<string, number>
  accountUsage: Record<string, number>
  dailyStats: Record<string, DailyStatistics>
}

interface DailyStatistics {
  date: string
  totalRequests: number
  successRequests: number
  failedRequests: number
  totalLatency: number
  modelUsage: Record<string, number>
  providerUsage: Record<string, number>
}

interface UpdateProgressInfo {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
}

interface UpdateStatus {
  checking: boolean
  available: boolean
  downloading: boolean
  downloaded: boolean
  error: string | null
  progress: UpdateProgressInfo | null
  version: string | null
  releaseDate: string | null
  releaseNotes: string | null
}

interface SessionConfig {
  mode: 'single'
  sessionTimeout: number
  maxMessagesPerSession: number
  deleteAfterTimeout: boolean
  maxSessionsPerAccount: number
}

interface SessionRecord {
  id: string
  providerId: string
  accountId: string
  providerSessionId: string
  parentMessageId?: string
  sessionType: 'chat' | 'agent'
  messages: any[]
  createdAt: number
  lastActiveAt: number
  status: 'active' | 'expired' | 'deleted'
  model?: string
}

interface ManagementApiConfig {
  enableManagementApi: boolean
  managementApiSecret: string
  managementApiPort?: number
}

interface ContextManagementConfig {
  enabled: boolean
  strategies: {
    slidingWindow: {
      enabled: boolean
      maxMessages: number
    }
    tokenLimit: {
      enabled: boolean
      maxTokens: number
    }
    summary: {
      enabled: boolean
      keepRecentMessages: number
      summaryPrompt?: string
    }
  }
  executionOrder: ('slidingWindow' | 'tokenLimit' | 'summary')[]
}

function resolveLocalManagementApiBaseUrl(config: AppConfig): string {
  const configuredHost = config.proxyHost || '127.0.0.1'
  const host =
    configuredHost === '0.0.0.0' || configuredHost === '::' || configuredHost === '[::]'
      ? '127.0.0.1'
      : configuredHost

  return `http://${host}:${config.proxyPort}/v0/management`
}

export function createBridgeAPI(transport: BridgeTransport) {
  const { invoke, on, send } = transport
  const resolveManagementBaseUrl =
    transport.resolveManagementApiBaseUrl || resolveLocalManagementApiBaseUrl

  const proxyAPI = {
    start: (port?: number): Promise<boolean> => invoke(IpcChannels.PROXY_START, port),
    stop: (): Promise<boolean> => invoke(IpcChannels.PROXY_STOP),
    getStatus: (): Promise<ProxyStatus> => invoke(IpcChannels.PROXY_GET_STATUS),
    onStatusChanged: (callback: (status: ProxyStatus) => void) =>
      on(IpcChannels.PROXY_STATUS_CHANGED, (status: ProxyStatus) => callback(status)),
  }

  const storeAPI = {
    get: <T>(key: string): Promise<T | undefined> => invoke(IpcChannels.STORE_GET, key),
    set: <T>(key: string, value: T): Promise<void> => invoke(IpcChannels.STORE_SET, key, value),
    delete: (key: string): Promise<void> => invoke(IpcChannels.STORE_DELETE, key),
    clearAll: (): Promise<void> => invoke(IpcChannels.STORE_CLEAR_ALL),
    onInitError: (callback: (error: { message: string | null }) => void) =>
      on(IpcChannels.STORE_INIT_ERROR, (error: { message: string | null }) => callback(error)),
    retryInit: (): Promise<{ success: boolean; error?: string }> =>
      invoke(IpcChannels.STORE_RETRY_INIT),
  }

  const providersAPI = {
    getAll: (): Promise<Provider[]> => invoke(IpcChannels.PROVIDERS_GET_ALL),
    getBuiltin: (): Promise<any[]> => invoke(IpcChannels.PROVIDERS_GET_BUILTIN),
    add: (data: {
      name: string
      authType: AuthType
      apiEndpoint: string
      headers?: Record<string, string>
      description?: string
      supportedModels?: string[]
      credentialFields?: CredentialField[]
    }): Promise<Provider> => invoke(IpcChannels.PROVIDERS_ADD, data),
    update: (id: string, updates: Partial<Provider>): Promise<Provider | null> =>
      invoke(IpcChannels.PROVIDERS_UPDATE, id, updates),
    delete: (id: string): Promise<boolean> => invoke(IpcChannels.PROVIDERS_DELETE, id),
    checkStatus: (providerId: string): Promise<ProviderCheckResult> =>
      invoke(IpcChannels.PROVIDERS_CHECK_STATUS, providerId),
    checkAllStatus: (): Promise<Record<string, ProviderCheckResult>> =>
      invoke(IpcChannels.PROVIDERS_CHECK_ALL_STATUS),
    duplicate: (id: string): Promise<Provider> => invoke(IpcChannels.PROVIDERS_DUPLICATE, id),
    export: (id: string): Promise<string> => invoke(IpcChannels.PROVIDERS_EXPORT, id),
    import: (jsonData: string): Promise<Provider> => invoke(IpcChannels.PROVIDERS_IMPORT, jsonData),
    updateModels: (
      providerId: string
    ): Promise<{ success: boolean; modelsCount?: number; error?: string }> =>
      invoke(IpcChannels.PROVIDERS_UPDATE_MODELS, providerId),
    getEffectiveModels: (providerId: string): Promise<EffectiveModel[]> =>
      invoke(IpcChannels.PROVIDERS_GET_EFFECTIVE_MODELS, providerId),
    addCustomModel: (
      providerId: string,
      model: { displayName: string; actualModelId: string }
    ): Promise<{ success: boolean; models: EffectiveModel[]; error?: string }> =>
      invoke(IpcChannels.PROVIDERS_ADD_CUSTOM_MODEL, providerId, model),
    removeModel: (
      providerId: string,
      modelName: string
    ): Promise<{ success: boolean; models: EffectiveModel[]; error?: string }> =>
      invoke(IpcChannels.PROVIDERS_REMOVE_MODEL, providerId, modelName),
    resetModels: (
      providerId: string
    ): Promise<{ success: boolean; models: EffectiveModel[]; error?: string }> =>
      invoke(IpcChannels.PROVIDERS_RESET_MODELS, providerId),
  }

  const accountsAPI = {
    getAll: (includeCredentials?: boolean): Promise<Account[]> =>
      invoke(IpcChannels.ACCOUNTS_GET_ALL, includeCredentials),
    getById: (id: string, includeCredentials?: boolean): Promise<Account | null> =>
      invoke(IpcChannels.ACCOUNTS_GET_BY_ID, id, includeCredentials),
    getByProvider: (providerId: string): Promise<Account[]> =>
      invoke(IpcChannels.ACCOUNTS_GET_BY_PROVIDER, providerId),
    add: (data: {
      providerId: string
      name: string
      email?: string
      credentials: Record<string, string>
      dailyLimit?: number
    }): Promise<Account> => invoke(IpcChannels.ACCOUNTS_ADD, data),
    update: (id: string, updates: Partial<Account>): Promise<Account | null> =>
      invoke(IpcChannels.ACCOUNTS_UPDATE, id, updates),
    delete: (id: string): Promise<boolean> => invoke(IpcChannels.ACCOUNTS_DELETE, id),
    validate: (accountId: string): Promise<boolean> =>
      invoke(IpcChannels.ACCOUNTS_VALIDATE, accountId),
    validateAll: (providerId?: string): Promise<BatchAccountValidationResult> =>
      invoke(IpcChannels.ACCOUNTS_VALIDATE_ALL, providerId),
    validateToken: (
      providerId: string,
      credentials: Record<string, string>
    ): Promise<{
      valid: boolean
      error?: string
      userInfo?: { name?: string; email?: string; quota?: number; used?: number }
    }> => invoke(IpcChannels.ACCOUNTS_VALIDATE_TOKEN, providerId, credentials),
    getCredits: (
      accountId: string
    ): Promise<{ totalCredits: number; usedCredits: number; remainingCredits: number } | null> =>
      invoke(IpcChannels.ACCOUNTS_GET_CREDITS, accountId),
    clearChats: (accountId: string): Promise<{ success: boolean; error?: string }> =>
      invoke(IpcChannels.ACCOUNTS_CLEAR_CHATS, accountId),
    batchImport: (data: {
      providerId: string
      rawInput: string
      namePrefix?: string
      skipDuplicates?: boolean
    }): Promise<BatchAccountImportResult> =>
      invoke(IpcChannels.ACCOUNTS_BATCH_IMPORT, data),
    clearInvalid: (options?: {
      providerId?: string
      mode?: 'delete' | 'disable'
    }): Promise<ClearInvalidAccountsResult> =>
      invoke(IpcChannels.ACCOUNTS_CLEAR_INVALID, options),
    getCooldowns: (accountId?: string): Promise<ActiveModelCooldown[]> =>
      invoke(IpcChannels.ACCOUNTS_GET_COOLDOWNS, accountId),
    clearCooldown: (accountId: string, model?: string): Promise<boolean> =>
      invoke(IpcChannels.ACCOUNTS_CLEAR_COOLDOWN, accountId, model),
  }

  const oauthAPI = {
    startLogin: (providerId: string, providerType: ProviderType): Promise<OAuthResult> =>
      invoke(IpcChannels.OAUTH_START_LOGIN, providerId, providerType),
    cancelLogin: (): Promise<void> => invoke(IpcChannels.OAUTH_CANCEL_LOGIN),
    loginWithToken: (
      providerId: string,
      providerType: ProviderType,
      token: string
    ): Promise<OAuthResult> =>
      invoke(IpcChannels.OAUTH_LOGIN_WITH_TOKEN, { providerId, providerType, token }),
    validateToken: (
      providerId: string,
      providerType: ProviderType,
      credentials: Record<string, string>
    ): Promise<TokenValidationResult> =>
      invoke(IpcChannels.OAUTH_VALIDATE_TOKEN, { providerId, providerType, credentials }),
    refreshToken: (
      providerId: string,
      providerType: ProviderType,
      credentials: Record<string, string>
    ): Promise<CredentialInfo | null> =>
      invoke(IpcChannels.OAUTH_REFRESH_TOKEN, { providerId, providerType, credentials }),
    getStatus: (): Promise<string> => invoke(IpcChannels.OAUTH_GET_STATUS),
    startInAppLogin: (
      providerId: string,
      providerType: ProviderType,
      timeout?: number
    ): Promise<OAuthResult> =>
      invoke(IpcChannels.OAUTH_START_IN_APP_LOGIN, { providerId, providerType, timeout }),
    cancelInAppLogin: (): Promise<void> => invoke(IpcChannels.OAUTH_CANCEL_IN_APP_LOGIN),
    isInAppLoginOpen: (): Promise<boolean> => invoke(IpcChannels.OAUTH_IN_APP_LOGIN_STATUS),
    parseCurl: (
      curlCommand: string,
      providerType?: ProviderType
    ): Promise<CurlParseResult> =>
      invoke(IpcChannels.OAUTH_PARSE_CURL, { curlCommand, providerType }),
    onCallback: (callback: (result: OAuthResult) => void) =>
      on(IpcChannels.OAUTH_CALLBACK, (result: OAuthResult) => callback(result)),
    onProgress: (callback: (event: OAuthProgressEvent) => void) =>
      on(IpcChannels.OAUTH_PROGRESS, (event: OAuthProgressEvent) => callback(event)),
  }

  const logsAPI = {
    get: (filter?: LogFilter): Promise<LogEntry[]> => invoke(IpcChannels.LOGS_GET, filter),
    getStats: (): Promise<LogStats> => invoke(IpcChannels.LOGS_GET_STATS),
    getTrend: (days?: number): Promise<LogTrend[]> => invoke(IpcChannels.LOGS_GET_TREND, days),
    getAccountTrend: (accountId: string, days?: number): Promise<LogTrend[]> =>
      invoke(IpcChannels.LOGS_GET_ACCOUNT_TREND, accountId, days),
    clear: (): Promise<void> => invoke(IpcChannels.LOGS_CLEAR),
    export: (format?: 'json' | 'txt'): Promise<string> => invoke(IpcChannels.LOGS_EXPORT, format),
    getById: (id: string): Promise<LogEntry | undefined> => invoke(IpcChannels.LOGS_GET_BY_ID, id),
    onNewLog: (callback: (log: LogEntry) => void) =>
      on(IpcChannels.LOGS_NEW_LOG, (log: LogEntry) => callback(log)),
  }

  const requestLogsAPI = {
    get: (filter?: RequestLogFilter): Promise<RequestLogEntry[]> =>
      invoke(IpcChannels.REQUEST_LOGS_GET, filter),
    getById: (id: string): Promise<RequestLogEntry | undefined> =>
      invoke(IpcChannels.REQUEST_LOGS_GET_BY_ID, id),
    getStats: (): Promise<RequestLogStats> => invoke(IpcChannels.REQUEST_LOGS_GET_STATS),
    getTrend: (days?: number): Promise<RequestLogTrend[]> =>
      invoke(IpcChannels.REQUEST_LOGS_GET_TREND, days),
    clear: (): Promise<void> => invoke(IpcChannels.REQUEST_LOGS_CLEAR),
    onNewLog: (callback: (log: RequestLogEntry) => void) =>
      on(IpcChannels.REQUEST_LOGS_NEW, (log: RequestLogEntry) => callback(log)),
  }

  const statisticsAPI = {
    get: (): Promise<PersistentStatistics> => invoke(IpcChannels.STATISTICS_GET),
    getToday: (): Promise<DailyStatistics> => invoke(IpcChannels.STATISTICS_GET_TODAY),
  }

  const appAPI = {
    getVersion: (): Promise<string> => invoke(IpcChannels.APP_GET_VERSION),
    minimize: (): Promise<void> => invoke(IpcChannels.APP_MINIMIZE),
    maximize: (): Promise<void> => invoke(IpcChannels.APP_MAXIMIZE),
    close: (): Promise<void> => invoke(IpcChannels.APP_CLOSE),
    showWindow: (): Promise<void> => invoke(IpcChannels.APP_SHOW_WINDOW),
    hideWindow: (): Promise<void> => invoke(IpcChannels.APP_HIDE_WINDOW),
    openExternal: (url: string): Promise<void> => invoke(IpcChannels.APP_OPEN_EXTERNAL, url),
    checkUpdate: (): Promise<UpdateStatus> => invoke(IpcChannels.APP_CHECK_UPDATE),
    downloadUpdate: (): Promise<void> => invoke(IpcChannels.APP_DOWNLOAD_UPDATE),
    installUpdate: (): Promise<void> => invoke(IpcChannels.APP_INSTALL_UPDATE),
    getUpdateStatus: (): Promise<UpdateStatus> => invoke(IpcChannels.APP_GET_UPDATE_STATUS),
    onUpdateChecking: (callback: () => void) =>
      on(IpcChannels.APP_UPDATE_CHECKING, () => callback()),
    onUpdateAvailable: (callback: (info: any) => void) =>
      on(IpcChannels.APP_UPDATE_AVAILABLE, (info: any) => callback(info)),
    onUpdateNotAvailable: (callback: (info: any) => void) =>
      on(IpcChannels.APP_UPDATE_NOT_AVAILABLE, (info: any) => callback(info)),
    onUpdateProgress: (callback: (progress: UpdateProgressInfo) => void) =>
      on(IpcChannels.APP_UPDATE_PROGRESS, (progress: UpdateProgressInfo) => callback(progress)),
    onUpdateDownloaded: (callback: (info: any) => void) =>
      on(IpcChannels.APP_UPDATE_DOWNLOADED, (info: any) => callback(info)),
    onUpdateError: (callback: (error: { message?: string } | string) => void) =>
      on(IpcChannels.APP_UPDATE_ERROR, (error: { message?: string } | string) => callback(error)),
  }

  const configAPI = {
    get: (): Promise<AppConfig> => invoke(IpcChannels.CONFIG_GET),
    update: (updates: Partial<AppConfig>): Promise<boolean> =>
      invoke(IpcChannels.CONFIG_UPDATE, updates),
    onConfigChanged: (callback: (config: AppConfig) => void) =>
      on(IpcChannels.CONFIG_CHANGED, (config: AppConfig) => callback(config)),
  }

  const promptsAPI = {
    getAll: (): Promise<SystemPrompt[]> => invoke(IpcChannels.PROMPTS_GET_ALL),
    getBuiltin: (): Promise<SystemPrompt[]> => invoke(IpcChannels.PROMPTS_GET_BUILTIN),
    getCustom: (): Promise<SystemPrompt[]> => invoke(IpcChannels.PROMPTS_GET_CUSTOM),
    getById: (id: string): Promise<SystemPrompt | undefined> =>
      invoke(IpcChannels.PROMPTS_GET_BY_ID, id),
    add: (prompt: Omit<SystemPrompt, 'id' | 'createdAt' | 'updatedAt'>): Promise<SystemPrompt> =>
      invoke(IpcChannels.PROMPTS_ADD, prompt),
    update: (id: string, updates: Partial<SystemPrompt>): Promise<SystemPrompt | null> =>
      invoke(IpcChannels.PROMPTS_UPDATE, id, updates),
    delete: (id: string): Promise<boolean> => invoke(IpcChannels.PROMPTS_DELETE, id),
    getByType: (type: PromptType): Promise<SystemPrompt[]> =>
      invoke(IpcChannels.PROMPTS_GET_BY_TYPE, type),
  }

  const sessionAPI = {
    getConfig: (): Promise<SessionConfig> => invoke(IpcChannels.SESSION_GET_CONFIG),
    updateConfig: (config: Partial<SessionConfig>): Promise<void> =>
      invoke(IpcChannels.SESSION_UPDATE_CONFIG, config),
    getAll: (): Promise<SessionRecord[]> => invoke(IpcChannels.SESSION_GET_ALL),
    getActive: (): Promise<SessionRecord[]> => invoke(IpcChannels.SESSION_GET_ACTIVE),
    getById: (id: string): Promise<SessionRecord | undefined> =>
      invoke(IpcChannels.SESSION_GET_BY_ID, id),
    getByAccount: (accountId: string): Promise<SessionRecord[]> =>
      invoke(IpcChannels.SESSION_GET_BY_ACCOUNT, accountId),
    getByProvider: (providerId: string): Promise<SessionRecord[]> =>
      invoke(IpcChannels.SESSION_GET_BY_PROVIDER, providerId),
    delete: (id: string): Promise<boolean> => invoke(IpcChannels.SESSION_DELETE, id),
    clearAll: (): Promise<void> => invoke(IpcChannels.SESSION_CLEAR_ALL),
    cleanExpired: (): Promise<number> => invoke(IpcChannels.SESSION_CLEAN_EXPIRED),
  }

  const managementApiAPI = {
    getConfig: (): Promise<ManagementApiConfig> => invoke(IpcChannels.MANAGEMENT_API_GET_CONFIG),
    updateConfig: (updates: Partial<ManagementApiConfig>): Promise<ManagementApiConfig> =>
      invoke(IpcChannels.MANAGEMENT_API_UPDATE_CONFIG, updates),
    generateSecret: (): Promise<string> => invoke(IpcChannels.MANAGEMENT_API_GENERATE_SECRET),
  }

  const contextManagementAPI = {
    getConfig: (): Promise<ContextManagementConfig> =>
      invoke(IpcChannels.CONTEXT_MANAGEMENT_GET_CONFIG),
    updateConfig: (updates: Partial<ContextManagementConfig>): Promise<ContextManagementConfig> =>
      invoke(IpcChannels.CONTEXT_MANAGEMENT_UPDATE_CONFIG, updates),
  }

  const toolCallingAPI = {
    async getStatus() {
      const config = await configAPI.get()
      const secret = config.managementApi?.managementApiSecret
      if (!secret) return null

      const response = await fetch(`${resolveManagementBaseUrl(config)}/tool-calling/status`, {
        headers: { Authorization: `Bearer ${secret}` },
      })
      return response.json()
    },

    async runSmoke(input: { clientAdapterId: string }) {
      const config = await configAPI.get()
      const secret = config.managementApi?.managementApiSecret
      if (!secret) {
        return { success: false, error: { message: 'Management API secret is not configured.' } }
      }

      const response = await fetch(`${resolveManagementBaseUrl(config)}/tool-calling/smoke`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      })
      return response.json()
    },
  }

  const checkinAPI = {
    getConfig: (): Promise<CheckinConfig> => invoke(IpcChannels.CHECKIN_GET_CONFIG),
    updateConfig: (updates: Partial<CheckinConfig>): Promise<CheckinConfig> =>
      invoke(IpcChannels.CHECKIN_UPDATE_CONFIG, updates),
    getStatus: (): Promise<CheckinSchedulerStatus> => invoke(IpcChannels.CHECKIN_GET_STATUS),
    runNow: (options?: { providerId?: string; force?: boolean }): Promise<any> =>
      invoke(IpcChannels.CHECKIN_RUN_NOW, options),
    runAccount: (accountId: string): Promise<any> =>
      invoke(IpcChannels.CHECKIN_RUN_ACCOUNT, accountId),
    onStatusChanged: (callback: (status: CheckinSchedulerStatus) => void) =>
      on(IpcChannels.CHECKIN_STATUS_CHANGED, (status: CheckinSchedulerStatus) => callback(status)),
  }

  const healthCheckAPI = {
    getConfig: (): Promise<AccountHealthCheckConfig> =>
      invoke(IpcChannels.HEALTH_CHECK_GET_CONFIG),
    updateConfig: (
      updates: Partial<AccountHealthCheckConfig>
    ): Promise<AccountHealthCheckConfig> =>
      invoke(IpcChannels.HEALTH_CHECK_UPDATE_CONFIG, updates),
    getReport: (): Promise<AccountHealthReport> => invoke(IpcChannels.HEALTH_CHECK_GET_REPORT),
    runNow: (): Promise<AccountHealthReport> => invoke(IpcChannels.HEALTH_CHECK_RUN_NOW),
    testWebhook: (webhookUrl: string, webhookSecret?: string): Promise<WebhookTestResult> =>
      invoke(IpcChannels.HEALTH_CHECK_TEST_WEBHOOK, webhookUrl, webhookSecret),
  }

  const trayAPI = {
    openDashboard: (): void => send('tray:open-dashboard'),
    setHeight: (height: number): void => send('tray:set-height', height),
    quitApp: (): void => send('tray:quit-app'),
  }

  const migrationAPI = {
    detectChat2Api: (options?: {
      sourceDir?: string
      rawDataBase64?: string
      encryptionKey?: string
    }): Promise<LegacyChat2ApiDetectionResult> =>
      invoke(IpcChannels.MIGRATION_DETECT_CHAT2API, options),
    runChat2Api: (
      options?: LegacyChat2ApiMigrationOptions
    ): Promise<LegacyChat2ApiMigrationResult> =>
      invoke(IpcChannels.MIGRATION_RUN_CHAT2API, options),
  }

  return {
    isWeb: Boolean(transport.isWeb),
    proxy: proxyAPI,
    store: storeAPI,
    providers: providersAPI,
    accounts: accountsAPI,
    oauth: oauthAPI,
    logs: logsAPI,
    requestLogs: requestLogsAPI,
    statistics: statisticsAPI,
    app: appAPI,
    config: configAPI,
    prompts: promptsAPI,
    session: sessionAPI,
    managementApi: managementApiAPI,
    contextManagement: contextManagementAPI,
    toolCalling: toolCallingAPI,
    checkin: checkinAPI,
    healthCheck: healthCheckAPI,
    migration: migrationAPI,
    tray: trayAPI,
    on,
    send,
    invoke,
  }
}

export type BridgeAPI = ReturnType<typeof createBridgeAPI>
