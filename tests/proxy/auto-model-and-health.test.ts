import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {
  AUTO_MODEL_ID,
  getNormalizedAutoModelIndex,
  interleaveCandidatesByProvider,
  isAutoModelName,
  isProviderAutoModelEnabled,
  resolveProviderAutoModel,
} from '../../src/main/proxy/utils/autoModel'
import {
  accountHealthManager,
  buildAccountHealthReport,
  buildApiHealthResponse,
  formatHealthWebhookPayload,
} from '../../src/main/health/AccountHealthManager'
import type { Account, EffectiveModel, Provider } from '../../src/main/store/types'

function makeProvider(overrides: Partial<Provider>): Provider {
  return {
    id: overrides.id || 'deepseek',
    name: overrides.name || 'DeepSeek',
    type: 'builtin',
    authType: 'userToken',
    apiEndpoint: 'https://chat.deepseek.com',
    headers: {},
    enabled: overrides.enabled ?? true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  }
}

function makeAccount(overrides: Partial<Account>): Account {
  return {
    id: overrides.id || 'acc-1',
    providerId: overrides.providerId || 'deepseek',
    name: overrides.name || 'Account 1',
    credentials: overrides.credentials || { token: 'secret-token-must-never-leak' },
    status: overrides.status || 'active',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  }
}

test('Auto model helpers default to enabled + 1st model and support custom model index', () => {
  assert.equal(AUTO_MODEL_ID, 'auto')
  assert.equal(isAutoModelName('auto'), true)
  assert.equal(isAutoModelName('Auto'), true)
  assert.equal(isAutoModelName(' AUTO '), true)
  assert.equal(isAutoModelName('deepseek-chat'), false)

  // Enabled by default unless autoModelEnabled === false or provider disabled
  assert.equal(isProviderAutoModelEnabled({ enabled: true }), true)
  assert.equal(isProviderAutoModelEnabled({ enabled: true, autoModelEnabled: true }), true)
  assert.equal(isProviderAutoModelEnabled({ enabled: true, autoModelEnabled: false }), false)
  assert.equal(isProviderAutoModelEnabled({ enabled: false, autoModelEnabled: true }), false)

  const models: EffectiveModel[] = [
    { displayName: 'model-1', actualModelId: 'actual-1', isCustom: false },
    { displayName: 'model-2', actualModelId: 'actual-2', isCustom: false },
    { displayName: 'model-3', actualModelId: 'actual-3', isCustom: false },
  ]

  // Defaults to 1st model (index 0)
  assert.equal(resolveProviderAutoModel({}, models)?.actualModelId, 'actual-1')
  // Custom index 1 -> 2nd model
  assert.equal(resolveProviderAutoModel({ autoModelIndex: 1 }, models)?.actualModelId, 'actual-2')
  // Out-of-range clamping
  assert.equal(getNormalizedAutoModelIndex(99, models.length), 2)
  assert.equal(getNormalizedAutoModelIndex(-5, models.length), 0)
  assert.equal(resolveProviderAutoModel({ autoModelIndex: 99 }, models)?.actualModelId, 'actual-3')
  assert.equal(resolveProviderAutoModel({}, []), null)
})

test('interleaveCandidatesByProvider disperses Auto requests across distinct providers and accounts', () => {
  const candidates = [
    { provider: { id: 'deepseek' }, account: { id: 'ds-1' } },
    { provider: { id: 'deepseek' }, account: { id: 'ds-2' } },
    { provider: { id: 'deepseek' }, account: { id: 'ds-3' } },
    { provider: { id: 'glm' }, account: { id: 'glm-1' } },
    { provider: { id: 'glm' }, account: { id: 'glm-2' } },
    { provider: { id: 'kimi' }, account: { id: 'kimi-1' } },
  ]

  const interleaved = interleaveCandidatesByProvider(candidates)
  assert.deepEqual(
    interleaved.map((c) => `${c.provider.id}:${c.account.id}`),
    [
      'deepseek:ds-1',
      'glm:glm-1',
      'kimi:kimi-1',
      'deepseek:ds-2',
      'glm:glm-2',
      'deepseek:ds-3',
    ]
  )
})

test('buildAccountHealthReport & buildApiHealthResponse return HTTP 200 when all accounts healthy and HTTP 503 when degraded', () => {
  const providers = [
    makeProvider({ id: 'deepseek', name: 'DeepSeek', enabled: true }),
    makeProvider({ id: 'glm', name: 'GLM', enabled: true }),
    makeProvider({ id: 'disabled-p', name: 'Disabled', enabled: false }),
  ]

  // Scenario 1: All healthy -> HTTP 200 with per-provider healthy counts
  const healthyAccounts = [
    makeAccount({ id: 'ds-1', providerId: 'deepseek', name: 'DS #1', status: 'active' }),
    makeAccount({ id: 'ds-2', providerId: 'deepseek', name: 'DS #2', status: 'active' }),
    makeAccount({ id: 'glm-1', providerId: 'glm', name: 'GLM #1', status: 'active' }),
  ]

  const okReport = buildAccountHealthReport(providers, healthyAccounts, { checkedAt: 1700000100000 })
  assert.equal(okReport.healthy, true)
  assert.equal(okReport.status, 'ok')
  assert.equal(okReport.summary.totalProviders, 2)
  assert.equal(okReport.summary.healthyAccounts, 3)
  assert.equal(okReport.summary.unhealthyAccounts, 0)

  const okApi = buildApiHealthResponse(okReport)
  assert.equal(okApi.statusCode, 200)
  assert.equal(okApi.body.status, 'ok')
  assert.deepEqual(okApi.body.providers, [
    { providerId: 'deepseek', providerName: 'DeepSeek', totalAccounts: 2, healthyAccounts: 2 },
    { providerId: 'glm', providerName: 'GLM', totalAccounts: 1, healthyAccounts: 1 },
  ])
  assert.equal(JSON.stringify(okApi.body).includes('secret-token-must-never-leak'), false)

  // Scenario 2: One expired account -> HTTP 503 with per-provider healthy AND error counts
  const mixedAccounts = [
    makeAccount({ id: 'ds-1', providerId: 'deepseek', name: 'DS #1', status: 'active' }),
    makeAccount({
      id: 'ds-2',
      providerId: 'deepseek',
      name: 'DS #2',
      status: 'expired',
      errorMessage: 'Token expired',
    }),
    makeAccount({ id: 'glm-1', providerId: 'glm', name: 'GLM #1', status: 'active' }),
  ]

  const badReport = buildAccountHealthReport(providers, mixedAccounts, { checkedAt: 1700000200000 })
  assert.equal(badReport.healthy, false)
  assert.equal(badReport.status, 'degraded')
  assert.equal(badReport.summary.healthyAccounts, 2)
  assert.equal(badReport.summary.unhealthyAccounts, 1)

  const badApi = buildApiHealthResponse(badReport)
  assert.equal(badApi.statusCode, 503)
  assert.equal(badApi.body.status, 'unhealthy')
  const apiProviders = badApi.body.providers as any[]
  assert.equal(apiProviders[0].providerId, 'deepseek')
  assert.equal(apiProviders[0].healthyAccounts, 1)
  assert.equal(apiProviders[0].unhealthyAccounts, 1)
  assert.equal(apiProviders[0].errorAccounts.length, 1)
  assert.equal(apiProviders[0].errorAccounts[0].accountName, 'DS #2')
  assert.equal(apiProviders[1].providerId, 'glm')
  assert.equal(apiProviders[1].healthyAccounts, 1)
  assert.equal(apiProviders[1].unhealthyAccounts, 0)
  assert.equal(JSON.stringify(badApi.body).includes('secret-token-must-never-leak'), false)

  // Scenario 3: User-disabled (inactive) accounts are excluded from unhealthy counts
  const accountsWithInactive = [
    makeAccount({ id: 'ds-1', providerId: 'deepseek', name: 'DS #1', status: 'active' }),
    makeAccount({
      id: 'ds-disabled',
      providerId: 'deepseek',
      name: 'DS Disabled',
      status: 'inactive',
      errorMessage: 'Token expired or invalid',
    }),
    makeAccount({ id: 'glm-1', providerId: 'glm', name: 'GLM #1', status: 'active' }),
  ]

  const inactiveReport = buildAccountHealthReport(providers, accountsWithInactive, {
    checkedAt: 1700000300000,
  })
  assert.equal(inactiveReport.healthy, true)
  assert.equal(inactiveReport.status, 'ok')
  assert.equal(inactiveReport.summary.totalAccounts, 2)
  assert.equal(inactiveReport.summary.healthyAccounts, 2)
  assert.equal(inactiveReport.summary.unhealthyAccounts, 0)
  const inactiveApi = buildApiHealthResponse(inactiveReport)
  assert.equal(inactiveApi.statusCode, 200)
  assert.equal(inactiveApi.body.status, 'ok')

  // Webhook payload formatting
  const payload = formatHealthWebhookPayload(badReport, false)
  assert.equal(payload.event, 'quota2api.account_health_alert')
  assert.ok(typeof payload.text === 'string' && payload.text.includes('DeepSeek'))
  assert.equal(JSON.stringify(payload).includes('secret-token-must-never-leak'), false)
})

test('AccountHealthManager.sendTestWebhook validates URL protocol and delivers JSON payload with secret header', async () => {
  const blocked = await accountHealthManager.sendTestWebhook('file:///etc/passwd')
  assert.equal(blocked.success, false)
  assert.ok(blocked.error?.includes('http://'))

  let receivedSecret = ''
  let receivedBody: any = null

  const server = http.createServer((req, res) => {
    receivedSecret = String(req.headers['x-quota2api-secret'] || '')
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8')
    })
    req.on('end', () => {
      receivedBody = JSON.parse(raw)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address === 'object')

  const prevAllow = process.env.QUOTA2API_ALLOW_PRIVATE_NETWORK
  try {
    delete process.env.QUOTA2API_ALLOW_PRIVATE_NETWORK
    const blockedLocal = await accountHealthManager.sendTestWebhook(
      `http://127.0.0.1:${address.port}/webhook`,
      'my-test-secret'
    )
    assert.equal(blockedLocal.success, false)

    process.env.QUOTA2API_ALLOW_PRIVATE_NETWORK = 'true'
    const res = await accountHealthManager.sendTestWebhook(
      `http://127.0.0.1:${address.port}/webhook`,
      'my-test-secret'
    )
    assert.equal(res.success, true)
    assert.equal(res.statusCode, 200)
    assert.equal(receivedSecret, 'my-test-secret')
    assert.equal(receivedBody?.event, 'quota2api.account_health_test')
    assert.ok(typeof receivedBody?.text === 'string' && receivedBody.text.includes('Quota2API'))
  } finally {
    if (prevAllow === undefined) delete process.env.QUOTA2API_ALLOW_PRIVATE_NETWORK
    else process.env.QUOTA2API_ALLOW_PRIVATE_NETWORK = prevAllow
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
