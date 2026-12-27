import type { BrowserWindow } from 'electron'
import { openSafeExternalUrl } from '../utils/safeExternalUrl'
import axios from 'axios'
import { IpcChannels } from './channels'
import type { IpcRuntimeTransport } from './bus'
import { getElectronModule, isWebRuntime } from '../runtime/env'
import { checkinManager } from '../checkin'
import { accountHealthManager } from '../health/AccountHealthManager'
import type { CheckinConfig, CheckinSchedulerStatus } from '../store/types'
import { storeManager } from '../store/store'
import { ProviderManager } from '../store/providers'
import { AccountManager } from '../store/accounts'
import { ProviderChecker } from '../providers/checker'
import { CustomProviderManager } from '../providers/custom'
import { getBuiltinProviders, getBuiltinProvider } from '../providers/builtin'
import { oauthManager } from '../oauth/manager'
import { parseCurlForProvider } from '../oauth/curlParser'
import { computeCredentialFingerprint, parseBatchAccountsInput } from '../oauth/batchImport'
import { loadBalancer } from '../proxy/loadbalancer'
import { outboundProxyPool } from '../proxy/utils/proxyPool'
import { proxyServer } from '../proxy/server'
import { proxyStatusManager } from '../proxy/status'
import { sessionManager } from '../proxy/sessionManager'
import { ConfigManager } from '../store/config'
import { generateManagementSecret } from '../proxy/middleware/managementAuth'
import { DeepSeekAdapter } from '../proxy/adapters/deepseek'
import { GLMAdapter } from '../proxy/adapters/glm'
import { KimiAdapter } from '../proxy/adapters/kimi'
import { MimoAdapter } from '../proxy/adapters/mimo'
import { MiniMaxAdapter } from '../proxy/adapters/minimax'
import { PerplexityAdapter } from '../proxy/adapters/perplexity'
import { QwenAdapter } from '../proxy/adapters/qwen'
import { QwenAiAdapter } from '../proxy/adapters/qwen-ai'
import { ZaiAdapter } from '../proxy/adapters/zai'
import type { Provider, Account, ProxyStatus, ProviderCheckResult, OAuthResult, AuthType, CredentialField, LogLevel, LogEntry, ProviderVendor, AppConfig } from '../../shared/types'
import type { SystemPrompt, SessionConfig, SessionRecord, ManagementApiConfig } from '../store/types'
import type { ProviderType } from '../oauth/types'

let proxyStartTime: number | null = null

const clearChatsHandlers: Record<string, (provider: Provider, account: Account) => Promise<boolean>> = {
  kimi: async (provider, account) => new KimiAdapter(provider, account).deleteAllChats(),
  qwen: async (provider, account) => new QwenAdapter(provider, account).deleteAllChats(),
  'qwen-ai': async (provider, account) => new QwenAiAdapter(provider, account).deleteAllChats(),
  minimax: async (provider, account) => new MiniMaxAdapter(provider, account).deleteAllChats(),
  zai: async (provider, account) => new ZaiAdapter(provider, account).deleteAllChats(),
  perplexity: async (provider, account) => new PerplexityAdapter(provider, account).deleteAllChats(),
  deepseek: async (provider, account) => new DeepSeekAdapter(provider, account).deleteAllChats(),
  glm: async (provider, account) => new GLMAdapter(provider, account).deleteAllChats(),
  mimo: async (provider, account) => new MimoAdapter(provider, account).deleteAllChats(),
}

export interface RegisterCoreHandlersOptions {
  mainWindow?: BrowserWindow | null
  autoStartProxy?: boolean
  defaultProxyPort?: number
  defaultProxyHost?: string
  updater?: {
    checkForUpdates: () => Promise<void>
    downloadUpdate: () => Promise<void>
    quitAndInstall: () => void
    getStatus: () => any
  }
}

const IDLE_UPDATE_STATUS = {
  checking: false,
  available: false,
  downloading: false,
  downloaded: false,
  error: null,
  progress: null,
  version: null,
  releaseDate: null,
  releaseNotes: null,
}

export async function registerCoreHandlers(
  transport: IpcRuntimeTransport,
  options: RegisterCoreHandlersOptions = {}
): Promise<{
  startProxyServer: (port?: number) => Promise<boolean>
  stopProxyServer: () => Promise<boolean>
}> {
  const mainWindow = options.mainWindow ?? null

  const registerHandle = (channel: string, fn: (...args: any[]) => any) => {
    transport.handle(channel, fn)
  }

  try {
    await storeManager.initialize()
  } catch (error) {
    console.error('[IPC] Failed to initialize storage:', error)

    const errMsg = error instanceof Error ? error.message : 'Failed to initialize storage'
    transport.broadcast(IpcChannels.STORE_INIT_ERROR, { message: errMsg })
    transport.onInitError?.(errMsg)

    storeManager.setMainWindow(mainWindow)

    if (mainWindow) {
      oauthManager.setMainWindow(mainWindow)
    }

    registerErrorRecoveryHandlers(transport, mainWindow, options)
    return {
      startProxyServer: async () => false,
      stopProxyServer: async () => false,
    }
  }

  storeManager.setMainWindow(mainWindow)

  if (mainWindow) {
    oauthManager.setMainWindow(mainWindow)
  }

  const broadcastProxyStatus = (status: ProxyStatus) => {
    transport.broadcast(IpcChannels.PROXY_STATUS_CHANGED, status)
  }

  const startProxyServer = async (port?: number): Promise<boolean> => {
    try {
      if (proxyServer.isRunning()) {
        console.log('Proxy server is already running')
        return true
      }

      const currentConfig = storeManager.getConfig()
      const proxyPort = port || options.defaultProxyPort || currentConfig.proxyPort
      const proxyHost = options.defaultProxyHost || currentConfig.proxyHost || '127.0.0.1'

      const success = await proxyServer.start(proxyPort, proxyHost)

      if (success) {
        proxyStartTime = Date.now()
        const status: ProxyStatus = {
          isRunning: true,
          port: proxyPort,
          host: proxyHost,
          uptime: 0,
          connections: 0,
        }
        broadcastProxyStatus(status)
        transport.onProxyStatusChanged?.(true)
      }

      return success
    } catch (error) {
      console.error('Failed to start proxy:', error)
      return false
    }
  }

  const stopProxyServer = async (): Promise<boolean> => {
    try {
      if (!proxyServer.isRunning()) {
        return true
      }

      const success = await proxyServer.stop()

      if (success) {
        const status: ProxyStatus = {
          isRunning: false,
          port: proxyStatusManager.getPort(),
          host: options.defaultProxyHost || storeManager.getConfig().proxyHost || proxyStatusManager.getHost(),
          uptime: proxyStartTime ? Date.now() - proxyStartTime : 0,
          connections: 0,
        }
        proxyStartTime = null
        broadcastProxyStatus(status)
        transport.onProxyStatusChanged?.(false)
      }

      return success
    } catch (error) {
      console.error('Failed to stop proxy:', error)
      return false
    }
  }

  // Check if auto-start proxy is needed
  const config = storeManager.getConfig()
  const shouldAutoStart = options.autoStartProxy ?? config.autoStartProxy
  if (shouldAutoStart) {
    console.log('[App] Auto-starting proxy service...')
    const started = await startProxyServer(options.defaultProxyPort || config.proxyPort)
    if (started) {
      console.log('[App] Proxy service auto-started successfully, port:', options.defaultProxyPort || config.proxyPort)
    } else {
      console.log('[App] Proxy service auto-start failed')
    }
  }

  registerHandle(IpcChannels.PROXY_START, async (port?: number): Promise<boolean> => {
    return startProxyServer(port)
  })

  registerHandle(IpcChannels.PROXY_STOP, async (): Promise<boolean> => {
    return stopProxyServer()
  })

  registerHandle(IpcChannels.PROXY_GET_STATUS, async (): Promise<ProxyStatus> => {
    const isRunning = proxyServer.isRunning()
    const port = proxyStatusManager.getPort()
    const host = isRunning
      ? proxyStatusManager.getHost()
      : storeManager.getConfig().proxyHost || proxyStatusManager.getHost()
    return {
      isRunning,
      port,
      host,
      uptime: proxyStartTime && isRunning ? Date.now() - proxyStartTime : 0,
      connections: proxyStatusManager.getStatistics().activeConnections,
    }
  })

  registerHandle(IpcChannels.PROXY_GET_STATISTICS, async () => {
    const stats = proxyStatusManager.getStatistics()
    return {
      totalRequests: stats.totalRequests,
      successRequests: stats.successRequests,
      failedRequests: stats.failedRequests,
      avgLatency: stats.avgLatency,
      requestsPerMinute: stats.requestsPerMinute,
      activeConnections: stats.activeConnections,
      modelUsage: stats.modelUsage,
      providerUsage: stats.providerUsage,
      accountUsage: stats.accountUsage,
    }
  })

  registerHandle(IpcChannels.PROXY_RESET_STATISTICS, async (): Promise<void> => {
    proxyStatusManager.resetStatistics()
  })

  registerHandle(IpcChannels.CONFIG_GET, async () => {
    return storeManager.getConfig()
  })

  // Sync outbound proxy pool with persisted config on startup
  outboundProxyPool.configure(storeManager.getConfig().outboundProxyPool)

  registerHandle(IpcChannels.CONFIG_UPDATE, async (updates: Partial<AppConfig>) => {
    const newConfig = storeManager.updateConfig(updates)
    if (updates.outboundProxyPool !== undefined) {
      outboundProxyPool.configure(newConfig.outboundProxyPool)
    }
    
    transport.broadcast(IpcChannels.CONFIG_CHANGED, newConfig)
    
    return true
  })

  const ALLOWED_STORE_GET_KEYS = new Set(['config', 'logs'])
  const ALLOWED_STORE_SET_KEYS = new Set(['config', 'logs'])
  const ALLOWED_STORE_DELETE_KEYS = new Set(['logs'])

  registerHandle(IpcChannels.STORE_GET, async (key: string): Promise<unknown> => {
    if (!ALLOWED_STORE_GET_KEYS.has(key)) {
      throw new Error(`Disallowed store key for get: ${String(key)}`)
    }
    if (key === 'logs') {
      return storeManager.getLogs()
    }
    return storeManager.getConfig()
  })

  registerHandle(IpcChannels.STORE_SET, async (key: string, value: unknown): Promise<void> => {
    if (!ALLOWED_STORE_SET_KEYS.has(key)) {
      throw new Error(`Disallowed store key for set: ${String(key)}`)
    }
    if (key === 'logs') {
      storeManager.replaceLogs(Array.isArray(value) ? value as LogEntry[] : [])
      return
    }
    if (key === 'config') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Invalid config payload')
      }
      const updates = value as Partial<AppConfig>
      const validation = ConfigManager.validate(updates)
      if (!validation.valid) {
        throw new Error(`Invalid configuration: ${validation.errors.join('; ')}`)
      }
      const newConfig = storeManager.updateConfig(updates)
      if (updates.outboundProxyPool !== undefined) {
        outboundProxyPool.configure(newConfig.outboundProxyPool)
      }
      transport.broadcast(IpcChannels.CONFIG_CHANGED, newConfig)
    }
  })

  registerHandle(IpcChannels.STORE_DELETE, async (key: string): Promise<void> => {
    if (!ALLOWED_STORE_DELETE_KEYS.has(key)) {
      throw new Error(`Disallowed store key for delete: ${String(key)}`)
    }
    storeManager.clearLogs()
  })

  registerHandle(IpcChannels.STORE_CLEAR_ALL, async (): Promise<void> => {
    storeManager.clearAll()
  })

  registerHandle(
    IpcChannels.MIGRATION_DETECT_CHAT2API,
    async (options?: { sourceDir?: string; rawDataBase64?: string; encryptionKey?: string }) => {
      return storeManager.detectLegacyChat2Api(options)
    }
  )

  registerHandle(
    IpcChannels.MIGRATION_RUN_CHAT2API,
    async (options?: {
      sourceDir?: string
      rawDataBase64?: string
      encryptionKey?: string
      mode?: 'merge' | 'overwrite'
      includeAccounts?: boolean
      includeProviders?: boolean
      includeConfig?: boolean
      includeSystemPrompts?: boolean
      includeStatistics?: boolean
      includeUserModelOverrides?: boolean
    }) => {
      const result = storeManager.migrateFromLegacyChat2Api(options)
      if (result.success && result.imported.configApplied) {
        const updatedConfig = storeManager.getConfig()
        outboundProxyPool.configure(updatedConfig.outboundProxyPool)
        transport.broadcast(IpcChannels.CONFIG_CHANGED, updatedConfig)
      }
      return result
    }
  )

  registerHandle(IpcChannels.PROVIDERS_GET_ALL, async (): Promise<Provider[]> => {
    return ProviderManager.getAll()
  })

  registerHandle(IpcChannels.PROVIDERS_GET_BUILTIN, async () => {
    return getBuiltinProviders()
  })

  registerHandle(IpcChannels.PROVIDERS_ADD, async (data: {
    id?: string
    name: string
    type?: 'builtin' | 'custom'
    authType: AuthType
    apiEndpoint: string
    headers?: Record<string, string>
    description?: string
    supportedModels?: string[]
    credentialFields?: CredentialField[]
  }): Promise<Provider> => {
    return CustomProviderManager.create(data)
  })

  registerHandle(IpcChannels.PROVIDERS_UPDATE, async (id: string, updates: Partial<Provider>): Promise<Provider | null> => {
    return ProviderManager.update(id, updates)
  })

  registerHandle(IpcChannels.PROVIDERS_DELETE, async (id: string): Promise<boolean> => {
    return CustomProviderManager.delete(id)
  })

  registerHandle(IpcChannels.PROVIDERS_CHECK_STATUS, async (providerId: string): Promise<ProviderCheckResult> => {
    const provider = ProviderManager.getById(providerId)

    if (!provider) {
      return {
        providerId,
        status: 'unknown',
        error: 'Provider not found',
      }
    }

    const result = await ProviderChecker.checkProviderStatus(provider)
    
    // Save status only when status changes (avoids periodic log spam and redundant disk writes)
    ProviderManager.updateStatus(providerId, result.status, Date.now())
    
    return result
  })

  registerHandle(IpcChannels.PROVIDERS_CHECK_ALL_STATUS, async (): Promise<Record<string, ProviderCheckResult>> => {
    const providers = ProviderManager.getAll()
    const results: Record<string, ProviderCheckResult> = {}
    const statusUpdates: Array<{ id: string; status: Provider['status']; lastStatusCheck: number }> = []
    
    await Promise.all(
      providers.map(async (provider) => {
        const result = await ProviderChecker.checkProviderStatus(provider)
        results[provider.id] = result
        statusUpdates.push({
          id: provider.id,
          status: result.status,
          lastStatusCheck: Date.now(),
        })
      })
    )

    ProviderManager.updateStatuses(statusUpdates)
    
    return results
  })

  registerHandle(IpcChannels.PROVIDERS_DUPLICATE, async (id: string): Promise<Provider> => {
    return CustomProviderManager.duplicate(id)
  })

  registerHandle(IpcChannels.PROVIDERS_EXPORT, async (id: string): Promise<string> => {
    return CustomProviderManager.exportProvider(id)
  })

  registerHandle(IpcChannels.PROVIDERS_IMPORT, async (jsonData: string): Promise<Provider> => {
    return CustomProviderManager.importProvider(jsonData)
  })

  registerHandle(IpcChannels.PROVIDERS_SYNC_MODELS, async (providerId: string): Promise<{
    success: boolean
    supportedModels?: string[]
    modelMappings?: Record<string, string>
    error?: string
  }> => {
    try {
      const result = await ProviderChecker.fetchProviderModels(providerId)
      
      const provider = ProviderManager.getById(providerId)
      if (provider) {
        ProviderManager.update(providerId, {
          supportedModels: result.supportedModels,
          modelMappings: result.modelMappings,
        })
      }

      return {
        success: true,
        supportedModels: result.supportedModels,
        modelMappings: result.modelMappings,
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to sync models',
      }
    }
  })

  registerHandle(IpcChannels.PROVIDERS_UPDATE_MODELS, async (providerId: string): Promise<{
    success: boolean
    modelsCount?: number
    error?: string
  }> => {
    try {
      const provider = ProviderManager.getById(providerId)
      
      if (!provider) {
        return {
          success: false,
          error: 'Provider not found',
        }
      }

      let modelsApiEndpoint: string | undefined
      let modelsApiHeaders: Record<string, string> | undefined

      if (provider.type === 'builtin') {
        const builtinConfig = getBuiltinProvider(providerId)
        if (builtinConfig) {
          modelsApiEndpoint = builtinConfig.modelsApiEndpoint
          modelsApiHeaders = builtinConfig.modelsApiHeaders
        }
      }

      if (!modelsApiEndpoint) {
        return {
          success: false,
          error: 'This provider does not support dynamic model updates',
        }
      }

      const accounts = AccountManager.getByProviderId(providerId, true)
      const activeAccount = accounts.find(a => a.status === 'active')
      
      const requestHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...modelsApiHeaders,
      }
      
      if (activeAccount?.credentials?.token) {
        requestHeaders['Authorization'] = `Bearer ${activeAccount.credentials.token}`
      }
      
      if (activeAccount?.credentials?.cookies) {
        requestHeaders['Cookie'] = activeAccount.credentials.cookies
      }

      const response = await axios.get(modelsApiEndpoint, {
        headers: requestHeaders,
        timeout: 15000,
        validateStatus: () => true,
      })

      if (response.status !== 200) {
        return {
          success: false,
          error: `Failed to fetch models: HTTP ${response.status}`,
        }
      }

      const models = response.data.data || response.data

      if (!Array.isArray(models) || models.length === 0) {
        return {
          success: false,
          error: 'No models found in the response',
        }
      }

      const supportedModels: string[] = []
      const modelMappings: Record<string, string> = {}

      models.forEach((model: any) => {
        if (typeof model === 'string') {
          supportedModels.push(model)
          modelMappings[model] = model
        } else if (model && typeof model === 'object') {
          const modelId = model.id || model.model_id || model.name
          const modelName = model.name || model.display_name || modelId
          
          if (modelId) {
            supportedModels.push(modelName || modelId)
            modelMappings[modelName || modelId] = modelId
          }
        }
      })

      if (supportedModels.length === 0) {
        return {
          success: false,
          error: 'Failed to parse models from the response',
        }
      }

      ProviderManager.update(providerId, {
        supportedModels,
        modelMappings,
      })

      return {
        success: true,
        modelsCount: supportedModels.length,
      }
    } catch (error) {
      console.error('[IPC] Failed to update models:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to update models',
      }
    }
  })

  registerHandle(IpcChannels.PROVIDERS_GET_EFFECTIVE_MODELS, async (providerId: string) => {
    try {
      return storeManager.getEffectiveModels(providerId)
    } catch (error) {
      console.error('[IPC] Failed to get effective models:', error)
      return []
    }
  })

  registerHandle(IpcChannels.PROVIDERS_ADD_CUSTOM_MODEL, async (providerId: string, model: { displayName: string; actualModelId: string }) => {
    try {
      return {
        success: true,
        models: storeManager.addCustomModel(providerId, model),
      }
    } catch (error) {
      console.error('[IPC] Failed to add custom model:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to add custom model',
        models: [],
      }
    }
  })

  registerHandle(IpcChannels.PROVIDERS_REMOVE_MODEL, async (providerId: string, modelName: string) => {
    try {
      return {
        success: true,
        models: storeManager.removeModel(providerId, modelName),
      }
    } catch (error) {
      console.error('[IPC] Failed to remove model:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to remove model',
        models: [],
      }
    }
  })

  registerHandle(IpcChannels.PROVIDERS_RESET_MODELS, async (providerId: string) => {
    try {
      return {
        success: true,
        models: storeManager.resetModels(providerId),
      }
    } catch (error) {
      console.error('[IPC] Failed to reset models:', error)
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to reset models',
        models: [],
      }
    }
  })

  registerHandle(IpcChannels.ACCOUNTS_GET_ALL, async (includeCredentials?: boolean): Promise<Account[]> => {
    const allowCredentials = Boolean(includeCredentials) && !isWebRuntime()
    return AccountManager.getAll(allowCredentials)
  })

  registerHandle(IpcChannels.ACCOUNTS_GET_BY_ID, async (id: string, includeCredentials?: boolean): Promise<Account | null> => {
    const allowCredentials = Boolean(includeCredentials) && !isWebRuntime()
    return storeManager.getAccountById(id, allowCredentials) || null
  })

  registerHandle(IpcChannels.ACCOUNTS_GET_BY_PROVIDER, async (providerId: string): Promise<Account[]> => {
    return storeManager.getAccountsByProviderId(providerId)
  })

  registerHandle(IpcChannels.ACCOUNTS_ADD, async (data: {
    providerId: string
    name: string
    email?: string
    credentials: Record<string, string>
    dailyLimit?: number
  }): Promise<Account> => {
    return AccountManager.create(data)
  })

  registerHandle(IpcChannels.ACCOUNTS_UPDATE, async (id: string, updates: Partial<Account>): Promise<Account | null> => {
    return AccountManager.update(id, updates)
  })

  registerHandle(IpcChannels.ACCOUNTS_DELETE, async (id: string): Promise<boolean> => {
    loadBalancer.clearAccountModelCooldown(id)
    return AccountManager.delete(id)
  })

  registerHandle(
    IpcChannels.ACCOUNTS_BATCH_IMPORT,
    async (data: {
      providerId: string
      rawInput: string
      namePrefix?: string
      skipDuplicates?: boolean
    }) => {
      const providerId = String(data?.providerId || '').trim()
      if (!providerId) {
        return { imported: [], skippedDuplicates: 0, failedLines: [{ line: 1, reason: 'Missing providerId' }] }
      }
      const skipDuplicates = data?.skipDuplicates !== false
      const parsed = parseBatchAccountsInput(providerId, data?.rawInput || '', data?.namePrefix)
      const existingFingerprints = new Set<string>()
      if (skipDuplicates) {
        for (const existing of storeManager.getAccountsByProviderId(providerId, true)) {
          const fp = computeCredentialFingerprint(existing.credentials)
          if (fp !== '[]') existingFingerprints.add(fp)
        }
      }

      const imported: Account[] = []
      let skippedDuplicates = 0

      for (const item of parsed.items) {
        const fp = computeCredentialFingerprint(item.credentials)
        if (skipDuplicates && fp !== '[]' && existingFingerprints.has(fp)) {
          skippedDuplicates++
          continue
        }
        const created = AccountManager.create({
          providerId,
          name: item.name,
          email: item.email,
          credentials: item.credentials,
          dailyLimit: item.dailyLimit,
        })
        imported.push(created)
        if (fp !== '[]') existingFingerprints.add(fp)
      }

      return {
        imported,
        skippedDuplicates,
        failedLines: parsed.failedLines,
      }
    }
  )

  registerHandle(
    IpcChannels.ACCOUNTS_CLEAR_INVALID,
    async (options?: { providerId?: string; mode?: 'delete' | 'disable' }) => {
      const mode = options?.mode === 'disable' ? 'disable' : 'delete'
      const allAccounts = options?.providerId
        ? storeManager.getAccountsByProviderId(options.providerId, false)
        : storeManager.getAccounts(false)
      const targets = allAccounts.filter((a) => a.status === 'expired' || a.status === 'error')
      const affectedIds: string[] = []

      for (const account of targets) {
        if (mode === 'disable') {
          const updated = AccountManager.update(account.id, { status: 'inactive' })
          if (updated) affectedIds.push(account.id)
        } else {
          const deleted = AccountManager.delete(account.id)
          if (deleted) {
            loadBalancer.clearAccountModelCooldown(account.id)
            affectedIds.push(account.id)
          }
        }
      }

      return {
        affectedCount: affectedIds.length,
        affectedIds,
      }
    }
  )

  registerHandle(IpcChannels.ACCOUNTS_GET_COOLDOWNS, async (accountId?: string) => {
    return loadBalancer.getActiveModelCooldowns(accountId)
  })

  registerHandle(IpcChannels.ACCOUNTS_CLEAR_COOLDOWN, async (accountId: string, model?: string) => {
    loadBalancer.clearAccountModelCooldown(accountId, model)
    return true
  })

  registerHandle(IpcChannels.ACCOUNTS_VALIDATE, async (accountId: string): Promise<boolean> => {
    const result = await AccountManager.validate(accountId)
    return result.valid
  })

  registerHandle(IpcChannels.ACCOUNTS_VALIDATE_ALL, async (providerId?: string) => {
    const normalizedProviderId =
      typeof providerId === 'string' && providerId.trim() ? providerId.trim() : undefined
    return AccountManager.validateBatch(normalizedProviderId)
  })

  registerHandle(IpcChannels.ACCOUNTS_VALIDATE_TOKEN, async (providerId: string, credentials: Record<string, string>) => {
    let provider = ProviderManager.getById(providerId)
    
    // If provider not in store, check builtin providers
    if (!provider) {
      const builtinConfig = getBuiltinProvider(providerId)
      if (builtinConfig) {
        provider = {
          id: builtinConfig.id,
          name: builtinConfig.name,
          type: 'builtin',
          authType: builtinConfig.authType,
          apiEndpoint: builtinConfig.apiEndpoint,
          headers: builtinConfig.headers,
          enabled: true,
          description: builtinConfig.description,
          supportedModels: builtinConfig.supportedModels || [],
          modelMappings: builtinConfig.modelMappings || {},
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }
      }
    }
    
    if (!provider) {
      return { valid: false, error: 'Provider not found' }
    }
    
    const tempAccount: Account = {
      id: 'temp',
      providerId,
      name: 'temp',
      credentials,
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    
    return ProviderChecker.checkAccountToken(provider, tempAccount)
  })

  registerHandle(IpcChannels.ACCOUNTS_GET_CREDITS, async (accountId: string): Promise<{
    totalCredits: number
    usedCredits: number
    remainingCredits: number
  } | null> => {
    const account = AccountManager.getById(accountId, true)
    if (!account) {
      return null
    }
    
    const provider = ProviderManager.getById(account.providerId)
    if (!provider) {
      return null
    }

    if (provider.id !== 'minimax') {
      return null
    }

    try {
      const adapter = new MiniMaxAdapter(provider, account)
      return await adapter.getCredits()
    } catch (error) {
      console.error('[IPC] Failed to get credits:', error)
      return null
    }
  })

  registerHandle(IpcChannels.ACCOUNTS_CLEAR_CHATS, async (accountId: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const account = AccountManager.getById(accountId, true)
      if (!account) {
        return { success: false, error: 'Account not found' }
      }
      
      const provider = ProviderManager.getById(account.providerId)
      if (!provider) {
        return { success: false, error: 'Provider not found' }
      }

      const clearChats = clearChatsHandlers[provider.id]
      if (!clearChats) {
        return { success: false, error: 'This feature is not available for this provider' }
      }

      const success = await clearChats(provider, account)
      return { success }
    } catch (error) {
      console.error('[IPC] Failed to clear chats:', error)
      return { 
        success: false, 
        error: error instanceof Error ? error.message : 'Failed to clear chats' 
      }
    }
  })

  registerHandle(IpcChannels.OAUTH_START_LOGIN, async (providerId: string, providerType: ProviderVendor): Promise<OAuthResult> => {
    if (transport.isWeb) {
      return {
        success: false,
        providerId,
        providerType,
        error: 'Browser OAuth login is only available in the desktop app. Please use Token / Cookie login in Web mode.',
      }
    }
    console.log('Starting OAuth login:', providerId, providerType)
    return await oauthManager.startLogin({
      providerId,
      providerType: providerType as ProviderType,
    })
  })

  registerHandle(IpcChannels.OAUTH_CANCEL_LOGIN, async (): Promise<void> => {
    console.log('Cancel OAuth login')
    await oauthManager.cancelLogin()
  })

  registerHandle(IpcChannels.OAUTH_LOGIN_WITH_TOKEN, async (data: { providerId: string, providerType: ProviderVendor, token: string, realUserID?: string, mimoUserId?: string, mimoPhToken?: string }): Promise<OAuthResult> => {
    return await oauthManager.loginWithToken(data.providerId, data.providerType as ProviderType, data.token, data.realUserID, data.mimoUserId, data.mimoPhToken)
  })

  registerHandle(IpcChannels.OAUTH_START_IN_APP_LOGIN, async (data: { providerId: string, providerType: ProviderVendor, timeout?: number }): Promise<OAuthResult> => {
    if (transport.isWeb) {
      return {
        success: false,
        providerId: data.providerId,
        providerType: data.providerType,
        error: 'In-app browser login is only available in the desktop app. Please use Token / Cookie login in Web mode.',
      }
    }
    console.log('Starting in-app OAuth login:', data.providerId, data.providerType)
    const config = storeManager.getConfig()
    const proxyMode = (config as any).oauthProxyMode || 'system'
    return await oauthManager.startInAppLogin(data.providerId, data.providerType as ProviderType, data.timeout, proxyMode)
  })

  registerHandle(IpcChannels.OAUTH_CANCEL_IN_APP_LOGIN, async (): Promise<void> => {
    console.log('Cancel in-app OAuth login')
    oauthManager.cancelInAppLogin()
  })

  registerHandle(IpcChannels.OAUTH_IN_APP_LOGIN_STATUS, async (): Promise<boolean> => {
    return oauthManager.isInAppLoginOpen()
  })

  registerHandle(IpcChannels.OAUTH_VALIDATE_TOKEN, async (data: { providerId: string, providerType: ProviderVendor, credentials: Record<string, string> }) => {
    return await oauthManager.validateToken(data.providerId, data.providerType as ProviderType, data.credentials)
  })

  registerHandle(IpcChannels.OAUTH_REFRESH_TOKEN, async (data: { providerId: string, providerType: ProviderVendor, credentials: Record<string, string> }) => {
    return await oauthManager.refreshToken(data.providerId, data.providerType as ProviderType, data.credentials)
  })

  registerHandle(IpcChannels.OAUTH_GET_STATUS, async (): Promise<string> => {
    return oauthManager.getStatus()
  })

  registerHandle(
    IpcChannels.OAUTH_PARSE_CURL,
    async (data: { curlCommand: string; providerType?: ProviderVendor }) => {
      return parseCurlForProvider(data?.curlCommand || '', data?.providerType as ProviderType | undefined)
    }
  )

  registerHandle(IpcChannels.LOGS_GET, async (filter?: {
    level?: LogLevel | 'all'
    keyword?: string
    startTime?: number
    endTime?: number
    limit?: number
    offset?: number
  }): Promise<LogEntry[]> => {
    return storeManager.getLogs(filter)
  })

  registerHandle(IpcChannels.LOGS_GET_STATS, async () => {
    return storeManager.getLogStats()
  })

  registerHandle(IpcChannels.LOGS_GET_TREND, async (days?: number) => {
    return storeManager.getLogTrend(days)
  })

  registerHandle(IpcChannels.LOGS_GET_ACCOUNT_TREND, async (accountId: string, days?: number) => {
    return storeManager.getAccountLogTrend(accountId, days)
  })

  registerHandle(IpcChannels.LOGS_CLEAR, async (): Promise<void> => {
    storeManager.clearLogs()
  })

  registerHandle(IpcChannels.LOGS_EXPORT, async (format?: 'json' | 'txt'): Promise<string> => {
    return storeManager.exportLogs(format)
  })

  registerHandle(IpcChannels.LOGS_GET_BY_ID, async (id: string): Promise<LogEntry | undefined> => {
    return storeManager.getLogById(id)
  })

  // ==================== Request Logs Handlers ====================

  registerHandle(IpcChannels.REQUEST_LOGS_GET, async (filter?: {
    status?: 'success' | 'error'
    providerId?: string
    limit?: number
  }) => {
    return storeManager.getRequestLogs(filter?.limit, filter)
  })

  registerHandle(IpcChannels.REQUEST_LOGS_GET_BY_ID, async (id: string) => {
    return storeManager.getRequestLogById(id)
  })

  registerHandle(IpcChannels.REQUEST_LOGS_GET_STATS, async () => {
    return storeManager.getRequestLogStats()
  })

  registerHandle(IpcChannels.REQUEST_LOGS_GET_TREND, async (days?: number) => {
    return storeManager.getRequestLogTrend(days)
  })

  registerHandle(IpcChannels.REQUEST_LOGS_CLEAR, async (): Promise<void> => {
    storeManager.clearRequestLogs()
  })

  // ==================== Statistics Handlers ====================

  registerHandle(IpcChannels.STATISTICS_GET, async () => {
    return storeManager.getStatistics()
  })

  registerHandle(IpcChannels.STATISTICS_GET_TODAY, async () => {
    return storeManager.getTodayStatistics()
  })

  registerHandle(IpcChannels.APP_GET_VERSION, async (): Promise<string> => {
    return transport.getAppVersion()
  })

  registerHandle(IpcChannels.APP_CHECK_UPDATE, async () => {
    if (!options.updater) {
      return { ...IDLE_UPDATE_STATUS }
    }
    try {
      await options.updater.checkForUpdates()
      return options.updater.getStatus()
    } catch (error) {
      console.error('[App] Check update error:', error)
      return {
        ...options.updater.getStatus(),
        checking: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  })

  registerHandle(IpcChannels.APP_DOWNLOAD_UPDATE, async (): Promise<void> => {
    if (options.updater) {
      await options.updater.downloadUpdate()
    }
  })

  registerHandle(IpcChannels.APP_INSTALL_UPDATE, async (): Promise<void> => {
    options.updater?.quitAndInstall()
  })

  registerHandle(IpcChannels.APP_GET_UPDATE_STATUS, async () => {
    return options.updater ? options.updater.getStatus() : { ...IDLE_UPDATE_STATUS }
  })

  registerHandle(IpcChannels.APP_MINIMIZE, async (): Promise<void> => {
    mainWindow?.minimize()
  })

  registerHandle(IpcChannels.APP_MAXIMIZE, async (): Promise<void> => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow?.maximize()
    }
  })

  registerHandle(IpcChannels.APP_CLOSE, async (): Promise<void> => {
    const config = storeManager.getConfig()
    if (config.minimizeToTray) {
      mainWindow?.hide()
    } else {
      const electron = getElectronModule()
      if (electron?.app) {
        ;(electron.app as any).isQuitting = true
      }
      mainWindow?.close()
    }
  })

  registerHandle(IpcChannels.APP_SHOW_WINDOW, async (): Promise<void> => {
    mainWindow?.show()
    mainWindow?.focus()
  })

  registerHandle(IpcChannels.APP_HIDE_WINDOW, async (): Promise<void> => {
    mainWindow?.hide()
  })

  registerHandle(IpcChannels.APP_OPEN_EXTERNAL, async (url: string): Promise<void> => {
    const opened = await openSafeExternalUrl(url)
    if (!opened) {
      throw new Error('Blocked unsafe external URL protocol')
    }
  })

  // ==================== System Prompts Handlers ====================

  registerHandle(IpcChannels.PROMPTS_GET_ALL, async (): Promise<SystemPrompt[]> => {
    return storeManager.getSystemPrompts()
  })

  registerHandle(IpcChannels.PROMPTS_GET_BUILTIN, async (): Promise<SystemPrompt[]> => {
    return storeManager.getBuiltinPrompts()
  })

  registerHandle(IpcChannels.PROMPTS_GET_CUSTOM, async (): Promise<SystemPrompt[]> => {
    return storeManager.getCustomPrompts()
  })

  registerHandle(IpcChannels.PROMPTS_GET_BY_ID, async (id: string): Promise<SystemPrompt | undefined> => {
    return storeManager.getSystemPromptById(id)
  })

  registerHandle(IpcChannels.PROMPTS_ADD, async (prompt: Omit<SystemPrompt, 'id' | 'createdAt' | 'updatedAt'>): Promise<SystemPrompt> => {
    return storeManager.addSystemPrompt(prompt)
  })

  registerHandle(IpcChannels.PROMPTS_UPDATE, async (id: string, updates: Partial<SystemPrompt>): Promise<SystemPrompt | null> => {
    return storeManager.updateSystemPrompt(id, updates)
  })

  registerHandle(IpcChannels.PROMPTS_DELETE, async (id: string): Promise<boolean> => {
    return storeManager.deleteSystemPrompt(id)
  })

  registerHandle(IpcChannels.PROMPTS_GET_BY_TYPE, async (type: SystemPrompt['type']): Promise<SystemPrompt[]> => {
    return storeManager.getSystemPromptsByType(type)
  })

  // ==================== Session Management Handlers ====================

  registerHandle(IpcChannels.SESSION_GET_CONFIG, async (): Promise<SessionConfig> => {
    return sessionManager.getSessionConfig()
  })

  registerHandle(IpcChannels.SESSION_UPDATE_CONFIG, async (updates: Partial<SessionConfig>): Promise<SessionConfig> => {
    return sessionManager.updateSessionConfig(updates)
  })

  registerHandle(IpcChannels.SESSION_GET_ALL, async (): Promise<SessionRecord[]> => {
    return sessionManager.getAllSessions()
  })

  registerHandle(IpcChannels.SESSION_GET_ACTIVE, async (): Promise<SessionRecord[]> => {
    return sessionManager.getAllActiveSessions()
  })

  registerHandle(IpcChannels.SESSION_GET_BY_ID, async (id: string): Promise<SessionRecord | undefined> => {
    return sessionManager.getSession(id)
  })

  registerHandle(IpcChannels.SESSION_GET_BY_ACCOUNT, async (accountId: string): Promise<SessionRecord[]> => {
    return sessionManager.getSessionsByAccount(accountId)
  })

  registerHandle(IpcChannels.SESSION_GET_BY_PROVIDER, async (providerId: string): Promise<SessionRecord[]> => {
    return sessionManager.getSessionsByProvider(providerId)
  })

  registerHandle(IpcChannels.SESSION_DELETE, async (id: string): Promise<boolean> => {
    return sessionManager.deleteSession(id)
  })

  registerHandle(IpcChannels.SESSION_CLEAR_ALL, async (): Promise<void> => {
    return sessionManager.clearAllSessions()
  })

  registerHandle(IpcChannels.SESSION_CLEAN_EXPIRED, async (): Promise<number> => {
    return sessionManager.cleanExpiredSessions()
  })

  // ==================== Management API Handlers ====================

  registerHandle(IpcChannels.MANAGEMENT_API_GET_CONFIG, async (): Promise<ManagementApiConfig> => {
    const config = ConfigManager.get()
    if (isWebRuntime()) {
      return {
        ...config.managementApi,
        managementApiSecret: config.managementApi.managementApiSecret ? '***' : '',
      }
    }
    return config.managementApi
  })

  registerHandle(IpcChannels.MANAGEMENT_API_UPDATE_CONFIG, async (updates: Partial<ManagementApiConfig>): Promise<ManagementApiConfig> => {
    const config = ConfigManager.get()
    const currentManagementConfig = config.managementApi
    const sanitizedUpdates = { ...updates }
    if (sanitizedUpdates.managementApiSecret === '***') {
      delete sanitizedUpdates.managementApiSecret
    }
    const newManagementConfig = { ...currentManagementConfig, ...sanitizedUpdates }
    
    ConfigManager.update({ managementApi: newManagementConfig })
    
    if (isWebRuntime()) {
      return {
        ...newManagementConfig,
        managementApiSecret: newManagementConfig.managementApiSecret ? '***' : '',
      }
    }
    return newManagementConfig
  })

  registerHandle(IpcChannels.MANAGEMENT_API_GENERATE_SECRET, async (): Promise<string> => {
    const newSecret = generateManagementSecret()
    
    const config = ConfigManager.get()
    const newManagementConfig = { ...config.managementApi, managementApiSecret: newSecret }
    ConfigManager.update({ managementApi: newManagementConfig })
    
    return newSecret
  })

  // ==================== Context Management Handlers ====================

  registerHandle(IpcChannels.CONTEXT_MANAGEMENT_GET_CONFIG, async () => {
    const config = ConfigManager.get()
    return config.contextManagement || {
      enabled: true,
      strategies: {
        slidingWindow: { enabled: true, maxMessages: 20 },
        tokenLimit: { enabled: false, maxTokens: 4000 },
        summary: { enabled: false, keepRecentMessages: 20 },
      },
      executionOrder: ['slidingWindow', 'tokenLimit', 'summary'],
    }
  })

  registerHandle(IpcChannels.CONTEXT_MANAGEMENT_UPDATE_CONFIG, async (updates: Partial<any>) => {
    const config = ConfigManager.get()
    const defaultContextConfig = {
      enabled: true,
      strategies: {
        slidingWindow: { enabled: true, maxMessages: 20 },
        tokenLimit: { enabled: false, maxTokens: 4000 },
        summary: { enabled: false, keepRecentMessages: 20 },
      },
      executionOrder: ['slidingWindow', 'tokenLimit', 'summary'],
    }
    const currentContextConfig = config.contextManagement || defaultContextConfig
    const newContextConfig = {
      ...currentContextConfig,
      ...updates,
      strategies: {
        ...currentContextConfig.strategies,
        ...(updates.strategies || {}),
      },
    }
    
    ConfigManager.update({ contextManagement: newContextConfig })
    
    return newContextConfig
  })

  // Auto check-in handlers
  registerHandle(IpcChannels.CHECKIN_GET_CONFIG, async (): Promise<CheckinConfig> => {
    return checkinManager.getConfig()
  })

  registerHandle(
    IpcChannels.CHECKIN_UPDATE_CONFIG, async (updates: Partial<CheckinConfig>): Promise<CheckinConfig> => {
      return checkinManager.updateConfig(updates)
    }
  )

  registerHandle(IpcChannels.CHECKIN_GET_STATUS, async (): Promise<CheckinSchedulerStatus> => {
    return checkinManager.getStatus()
  })

  registerHandle(
    IpcChannels.CHECKIN_RUN_NOW, async (options?: { providerId?: string; force?: boolean }) => {
      return checkinManager.runCheckin({
        providerId: options?.providerId,
        force: options?.force ?? true,
      })
    }
  )

  registerHandle(
    IpcChannels.CHECKIN_RUN_ACCOUNT, async (accountId: string) => {
      return checkinManager.runCheckin({
        accountId,
        force: true,
      })
    }
  )

  checkinManager.removeAllListeners('statusChanged')
  checkinManager.on('statusChanged', (status: CheckinSchedulerStatus) => {
    transport.broadcast(IpcChannels.CHECKIN_STATUS_CHANGED, status)
  })

  // Account Health Check & Webhook Alerting handlers
  registerHandle(IpcChannels.HEALTH_CHECK_GET_CONFIG, async () => {
    return accountHealthManager.getConfig()
  })

  registerHandle(
    IpcChannels.HEALTH_CHECK_UPDATE_CONFIG, async (updates) => {
      return accountHealthManager.updateConfig(updates || {})
    }
  )

  registerHandle(IpcChannels.HEALTH_CHECK_GET_REPORT, async () => {
    return accountHealthManager.buildHealthReport()
  })

  registerHandle(IpcChannels.HEALTH_CHECK_RUN_NOW, async () => {
    return accountHealthManager.checkAllAccounts({ triggerWebhook: true, forceWebhook: true })
  })

  registerHandle(
    IpcChannels.HEALTH_CHECK_TEST_WEBHOOK, async (webhookUrl: string, webhookSecret?: string) => {
      return accountHealthManager.sendTestWebhook(webhookUrl, webhookSecret)
    }
  )
  
  oauthManager.removeAllListeners('progress')
  oauthManager.on('progress', (event) => {
    transport.broadcast(IpcChannels.OAUTH_PROGRESS, event)
  })

  return { startProxyServer, stopProxyServer }
}

export async function registerIpcHandlers(mainWindow: BrowserWindow | null): Promise<void> {
  const electron = getElectronModule()
  if (!electron) {
    throw new Error('registerIpcHandlers requires an Electron runtime')
  }
  const { ipcMain, app, BrowserWindow: ElectronBrowserWindow } = electron
  // Dynamic import desktop-only modules so Rollup bundles them for Electron while Web builds never execute them
  const [{ TrayManager }, { UpdaterManager }] = await Promise.all([
    import('../tray/TrayManager'),
    import('../updater/UpdaterManager'),
  ])

  const updaterManager = UpdaterManager.getInstance()
  if (mainWindow) {
    updaterManager.initialize(mainWindow)
  }

  const electronTransport: IpcRuntimeTransport = {
    isWeb: false,
    handle(channel, handler) {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, (_event, ...args) => handler(...args))
    },
    broadcast(channel, ...args) {
      ElectronBrowserWindow.getAllWindows().forEach((win) => {
        if (!win.isDestroyed()) {
          win.webContents.send(channel, ...args)
        }
      })
    },
    getAppVersion() {
      return app.getVersion()
    },
    onProxyStatusChanged(isRunning) {
      TrayManager.getInstance().updateProxyStatus(isRunning)
    },
  }

  const { startProxyServer, stopProxyServer } = await registerCoreHandlers(electronTransport, {
    mainWindow,
    updater: updaterManager,
  })

  TrayManager.getInstance().setProxyToggleHandler(async (shouldStart) => {
    return shouldStart ? startProxyServer() : stopProxyServer()
  })
}

export function getProxyStatus(): ProxyStatus {
  const isRunning = proxyServer.isRunning()
  const port = proxyStatusManager.getPort()
  const host = isRunning
    ? proxyStatusManager.getHost()
    : storeManager.getConfig().proxyHost || proxyStatusManager.getHost()
  return {
    isRunning,
    port,
    host,
    uptime: proxyStartTime && isRunning ? Date.now() - proxyStartTime : 0,
    connections: proxyStatusManager.getStatistics().activeConnections,
  }
}

export function setProxyStatus(status: ProxyStatus): void {
  // Status is managed by proxyServer instance, only update startTime here
  if (status.isRunning && !proxyStartTime) {
    proxyStartTime = Date.now()
  } else if (!status.isRunning) {
    proxyStartTime = null
  }
}

function registerErrorRecoveryHandlers(
  transport: IpcRuntimeTransport,
  mainWindow: BrowserWindow | null,
  options: RegisterCoreHandlersOptions = {}
): void {
  transport.handle(IpcChannels.STORE_RETRY_INIT, async (): Promise<{ success: boolean; error?: string }> => {
    try {
      await storeManager.initialize()
      if (!storeManager.hasInitializationError()) {
        await registerCoreHandlers(transport, options)
        transport.broadcast(IpcChannels.STORE_INIT_ERROR, { message: null })
        return { success: true }
      }
      return {
        success: false,
        error: storeManager.getInitializationError()?.message || 'Unknown error',
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to initialize storage',
      }
    }
  })

  transport.handle(IpcChannels.APP_GET_VERSION, async (): Promise<string> => {
    return transport.getAppVersion()
  })

  transport.handle(IpcChannels.APP_CLOSE, async (): Promise<void> => {
    const electron = getElectronModule()
    if (electron?.app) {
      ;(electron.app as any).isQuitting = true
    }
    mainWindow?.close()
  })
}
