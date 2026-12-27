import type { LegacyToolPromptConfig, ToolCallingConfig } from './toolCalling'

export type AccountStatus = 'active' | 'inactive' | 'expired' | 'error'

export type ProviderStatus = 'online' | 'offline' | 'unknown'

export type ProviderType = 'builtin' | 'custom'

// Provider vendor type (for OAuth adapters)
export type ProviderVendor =
  | 'deepseek'
  | 'glm'
  | 'kimi'
  | 'mimo'
  | 'minimax'
  | 'qwen'
  | 'qwen-ai'
  | 'zai'
  | 'perplexity'
  | 'modelscope'
  | 'longcat'
  | 'quwork'
  | 'workbuddy'
  | 'trae'
  | 'qoder'
  | 'doubao'
  | 'custom'

export type CheckinStatus =
  | 'checked-in'
  | 'already'
  | 'no-activity'
  | 'limited'
  | 'failed'
  | 'unsupported'

export interface CheckinRecord {
  accountId: string
  providerId: string
  status: CheckinStatus
  dayKey: string
  checkedAt: number
  claimedAmount?: number
  unit?: string
  streakDays?: number
  balance?: number
  message?: string
  error?: string
}

export interface CheckinConfig {
  enabled: boolean
  intervalMinutes: number
  jitterMinutes: number
  runOnStartup: boolean
  providerOverrides?: Record<string, boolean>
}

export interface AccountHealthCheckConfig {
  enabled: boolean
  intervalMinutes: number
  webhookEnabled: boolean
  webhookUrl: string
  webhookSecret?: string
  webhookCooldownMinutes?: number
}

export interface HealthCheckAccountIssue {
  accountId: string
  accountName: string
  status: AccountStatus
  errorMessage?: string
  lastChecked?: number
}

export interface HealthCheckProviderSummary {
  providerId: string
  providerName: string
  enabled: boolean
  totalAccounts: number
  healthyAccounts: number
  unhealthyAccounts: number
  status: 'healthy' | 'unhealthy' | 'empty'
  errorAccounts?: HealthCheckAccountIssue[]
}

export interface AccountHealthReport {
  status: 'ok' | 'degraded'
  healthy: boolean
  checkedAt: number
  lastScheduledCheckAt?: number
  summary: {
    totalProviders: number
    healthyProviders: number
    unhealthyProviders: number
    totalAccounts: number
    healthyAccounts: number
    unhealthyAccounts: number
  }
  providers: HealthCheckProviderSummary[]
}

export interface WebhookTestResult {
  success: boolean
  statusCode?: number
  error?: string
}

export interface CheckinSchedulerStatus {
  enabled: boolean
  running: boolean
  ticking: boolean
  intervalMinutes: number
  nextTickAt: number | null
  lastTickAt: number | null
  supportedProviders: string[]
}

export type AuthType = 
  | 'oauth' 
  | 'token' 
  | 'cookie' 
  | 'userToken' 
  | 'refresh_token' 
  | 'jwt' 
  | 'realUserID_token' 
  | 'tongyi_sso_ticket'

export interface CredentialField {
  name: string
  label: string
  type: 'text' | 'password' | 'textarea'
  required: boolean
  placeholder?: string
  helpText?: string
}

export type LoadBalanceStrategy = 'round-robin' | 'fill-first' | 'failover'

export type Theme = 'light' | 'dark' | 'system'

export type {
  LegacyToolPromptConfig,
  ToolCallingConfig,
} from './toolCalling'

export interface Account {
  id: string
  providerId: string
  name: string
  email?: string
  credentials: Record<string, string>
  status: AccountStatus
  lastUsed?: number
  createdAt: number
  updatedAt: number
  errorMessage?: string
  requestCount?: number
  dailyLimit?: number
  todayUsed?: number
  lastCheckin?: CheckinRecord
}

export interface Provider {
  id: string
  name: string
  type: ProviderType
  authType: AuthType
  apiEndpoint: string
  chatPath?: string
  headers: Record<string, string>
  enabled: boolean
  createdAt: number
  updatedAt: number
  description?: string
  icon?: string
  supportedModels?: string[]
  modelMappings?: Record<string, string>
  status?: ProviderStatus
  lastStatusCheck?: number
  credentialFields?: CredentialField[]
  autoModelEnabled?: boolean
  autoModelIndex?: number
}

export interface ModelMapping {
  requestModel: string
  actualModel: string
  preferredProviderId?: string
  preferredAccountId?: string
}

export type SessionStatus = 'active' | 'expired' | 'deleted'

export interface SlidingWindowConfig {
  enabled: boolean
  maxMessages: number
}

export interface TokenLimitConfig {
  enabled: boolean
  maxTokens: number
}

export interface SummaryConfig {
  enabled: boolean
  keepRecentMessages: number
  summaryPrompt?: string
}

export interface ContextManagementConfig {
  enabled: boolean
  strategies: {
    slidingWindow: SlidingWindowConfig
    tokenLimit: TokenLimitConfig
    summary: SummaryConfig
  }
  executionOrder: ('slidingWindow' | 'tokenLimit' | 'summary')[]
}

export interface SessionChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string | any[]
  timestamp: number
  providerMessageId?: string
  toolCallId?: string
}

export interface SessionRecord {
  id: string
  providerId: string
  accountId: string
  sessionType: 'chat' | 'agent'
  messages: SessionChatMessage[]
  createdAt: number
  lastActiveAt: number
  status: SessionStatus
  model?: string
  metadata?: {
    title?: string
    tokenCount?: number
  }
}

export interface ApiKey {
  id: string
  name: string
  key: string
  enabled: boolean
  createdAt: number
  lastUsedAt?: number
  usageCount: number
  description?: string
}

export interface AppConfig {
  proxyPort: number
  proxyHost: string
  loadBalanceStrategy: LoadBalanceStrategy
  modelMappings: Record<string, ModelMapping>
  theme: Theme
  autoStart: boolean
  autoStartProxy: boolean
  minimizeToTray: boolean
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  logRetentionDays: number
  requestLogConfig: RequestLogConfig
  requestTimeout: number
  retryCount: number
  apiKeys: ApiKey[]
  enableApiKey: boolean
  oauthProxyMode: 'system' | 'none'
  sessionConfig: SessionConfig
  toolCallingConfig: ToolCallingConfig
  toolPromptConfig?: LegacyToolPromptConfig
  managementApi: ManagementApiConfig
  contextManagement?: ContextManagementConfig
  checkinConfig?: CheckinConfig
  accountHealthCheck?: AccountHealthCheckConfig
  language?: 'zh-CN' | 'en-US'
  /** Default rate-limit cooldown duration in seconds for account x model 429s */
  rateLimitCooldownSeconds?: number
  /** Outbound multi-proxy pool configuration */
  outboundProxyPool?: OutboundProxyPoolConfig
  maxLogs?: number
  closeBehavior?: 'minimize' | 'close' | 'ask'
  enableNotifications?: boolean
  enableCors?: boolean
  corsOrigin?: string
  accountWeights?: Record<string, number>
}

export interface OutboundProxyPoolConfig {
  enabled: boolean
  urls: string[]
  strategy: 'round-robin' | 'random'
  cooldownSeconds: number
  providerOverrides?: Record<string, string[]>
}

export interface ActiveModelCooldown {
  accountId: string
  providerId?: string
  model: string
  clearsAt: number
  cooldownSeconds: number
  recordedAt: number
  remainingSeconds: number
  reason?: string
}

export interface BatchAccountImportResult {
  imported: Account[]
  skippedDuplicates: number
  failedLines: Array<{ line: number; reason: string }>
}

export interface ClearInvalidAccountsResult {
  affectedCount: number
  affectedIds: string[]
}

export interface BatchAccountValidationItem {
  accountId: string
  providerId: string
  valid: boolean
  error?: string
}

export interface BatchAccountValidationResult {
  total: number
  valid: number
  invalid: number
  results: BatchAccountValidationItem[]
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogEntry {
  id: string
  timestamp: number
  level: LogLevel
  message: string
  accountId?: string
  providerId?: string
  requestId?: string
  data?: Record<string, unknown>
}

export interface ProxyStatus {
  isRunning: boolean
  port: number
  host: string
  uptime: number
  connections: number
}

export interface ProxyStatistics {
  totalRequests: number
  successRequests: number
  failedRequests: number
  avgLatency: number
  requestsPerMinute: number
  activeConnections: number
  modelUsage: Record<string, number>
  providerUsage: Record<string, number>
  accountUsage: Record<string, number>
}

export interface ProviderCheckResult {
  providerId: string
  status: ProviderStatus
  latency?: number
  error?: string
}

export interface OAuthResult {
  success: boolean
  providerId?: string
  providerType?: ProviderVendor
  sessionId?: string
  credentials?: Record<string, string>
  account?: Account
  accountInfo?: {
    userId?: string
    email?: string
    name?: string
  }
  error?: string
}

export interface CurlParseResult {
  success: boolean
  providerType?: ProviderVendor
  detectedProviderType?: ProviderVendor
  credentials: Record<string, string>
  detectedFields: string[]
  missingFields: string[]
  error?: string
}

export interface ValidationResult {
  valid: boolean
  error?: string
  validatedAt: number
  accountInfo?: {
    name?: string
    email?: string
    quota?: number
    used?: number
    expiresAt?: number
  }
}

export type PromptType = 'general' | 'tool-use' | 'agent' | 'translation' | 'search'

export interface SystemPrompt {
  id: string
  name: string
  description: string
  prompt: string
  type: PromptType
  isBuiltin: boolean
  emoji?: string
  groups?: string[]
  createdAt: number
  updatedAt: number
}

export interface SessionConfig {
  mode?: 'single' | 'multi'
  sessionTimeout: number
  maxMessagesPerSession: number
  deleteAfterTimeout: boolean
  maxSessionsPerAccount: number
}

export interface RequestLogConfig {
  enabled: boolean
  maxEntries: number
  includeBodies: boolean
  maxBodyChars: number
  redactSensitiveData: boolean
}

export interface ManagementApiConfig {
  enableManagementApi: boolean
  managementApiSecret: string
  managementApiPort?: number
}

export interface ManagementApiResponse<T = unknown> {
  success: boolean
  data?: T
  error?: ManagementApiError
}

export interface ManagementApiError {
  code: string
  message: string
  details?: Record<string, unknown>
}

export interface ManagementApiPaginationParams {
  page?: number
  limit?: number
}

export interface ManagementApiPaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  limit: number
  totalPages: number
}

export interface CreateProviderRequest {
  name: string
  type: ProviderType
  authType: AuthType
  apiEndpoint: string
  chatPath?: string
  headers?: Record<string, string>
  enabled?: boolean
  description?: string
  icon?: string
  supportedModels?: string[]
  modelMappings?: Record<string, string>
}

export interface UpdateProviderRequest {
  name?: string
  apiEndpoint?: string
  chatPath?: string
  headers?: Record<string, string>
  enabled?: boolean
  description?: string
  icon?: string
  supportedModels?: string[]
  modelMappings?: Record<string, string>
}

export interface ProviderStatusRequest {
  enabled: boolean
}

export interface CreateAccountRequest {
  providerId: string
  name: string
  email?: string
  credentials: Record<string, string>
  dailyLimit?: number
}

export interface UpdateAccountRequest {
  name?: string
  email?: string
  credentials?: Record<string, string>
  dailyLimit?: number
}

export interface CreateApiKeyRequest {
  name: string
  description?: string
}

export interface UpdateApiKeyRequest {
  name?: string
  description?: string
  enabled?: boolean
}

export interface CreateModelMappingRequest {
  requestModel: string
  actualModel: string
  preferredProviderId?: string
  preferredAccountId?: string
}

export interface UpdateModelMappingRequest {
  actualModel?: string
  preferredProviderId?: string
  preferredAccountId?: string
}

export interface ProxyStatusResponse {
  isRunning: boolean
  port: number
  host: string
  uptime: number
  connections: number
}

export interface HealthCheckResponse {
  status: 'healthy' | 'unhealthy' | 'degraded'
  version: string
  uptime: number
  timestamp: number
  components?: {
    proxy: 'up' | 'down'
    database: 'up' | 'down'
    managementApi: 'up' | 'down'
  }
}

export interface StatisticsResponse {
  totalRequests: number
  successRequests: number
  failedRequests: number
  avgLatency: number
  requestsPerMinute: number
  activeConnections: number
  modelUsage: Record<string, number>
  providerUsage: Record<string, number>
  accountUsage: Record<string, number>
  dailyStats?: Record<string, {
    totalRequests: number
    successRequests: number
    failedRequests: number
  }>
}

export interface ConfigUpdateRequest {
  proxyPort?: number
  proxyHost?: string
  loadBalanceStrategy?: LoadBalanceStrategy
  theme?: Theme
  autoStart?: boolean
  autoStartProxy?: boolean
  minimizeToTray?: boolean
  logLevel?: 'debug' | 'info' | 'warn' | 'error'
  logRetentionDays?: number
  requestLogConfig?: Partial<RequestLogConfig>
  requestTimeout?: number
  retryCount?: number
  enableApiKey?: boolean
  oauthProxyMode?: 'system' | 'none'
  sessionConfig?: SessionConfig
  toolCallingConfig?: Partial<ToolCallingConfig>
  toolPromptConfig?: LegacyToolPromptConfig
  managementApi?: ManagementApiConfig
}

export interface EffectiveModel {
  displayName: string
  actualModelId: string
  isCustom: boolean
}

export type LegacyChat2ApiFormat =
  | 'plaintext'
  | 'c2a-enc-v1'
  | 'c2a-enc-v2'
  | 'electron-store'
  | 'unknown'

export interface LegacyChat2ApiSummary {
  providersCount: number
  customProvidersCount: number
  accountsCount: number
  apiKeysCount: number
  systemPromptsCount: number
  hasConfig: boolean
  hasStatistics: boolean
  hasUserModelOverrides: boolean
}

export interface LegacyChat2ApiDetectionResult {
  detected: boolean
  sourceDir: string
  dataFilePath: string
  format: LegacyChat2ApiFormat
  requiresEncryptionKey: boolean
  canAutoDecrypt: boolean
  hasCurrentData: boolean
  summary?: LegacyChat2ApiSummary
  warnings?: string[]
  error?: string
}

export interface LegacyChat2ApiMigrationOptions {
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
}

export interface LegacyChat2ApiMigrationResult {
  success: boolean
  sourceDir?: string
  mode: 'merge' | 'overwrite'
  imported: {
    accountsAdded: number
    accountsSkipped: number
    customProvidersAdded: number
    customProvidersUpdated: number
    systemPromptsAdded: number
    configApplied: boolean
    statisticsApplied: boolean
    userModelOverridesApplied: boolean
  }
  warnings: string[]
  error?: string
}
