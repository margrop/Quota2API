import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Ensure standalone Web runtime & isolated temp data dir before importing server
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota2api-web-e2e-data-'))
const tempStaticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota2api-web-e2e-static-'))
fs.writeFileSync(
  path.join(tempStaticDir, 'index.html'),
  '<!doctype html><html><head><title>Quota2API Web</title></head><body><div id="root"></div></body></html>',
  'utf8'
)

process.env.QUOTA2API_RUNTIME = 'web'
process.env.QUOTA2API_DATA_DIR = tempDataDir

import { startWebServer, type RunningWebServer } from '../../src/web/server'
import { IpcChannels } from '../../src/shared/ipcChannels'

describe('Standalone Web / Docker Server E2E', () => {
  let webServer: RunningWebServer
  let baseUrl: string
  const password = 'test-web-password-123'
  let sessionCookie = ''

  before(async () => {
    webServer = await startWebServer({
      port: 0,
      host: '127.0.0.1',
      staticDir: tempStaticDir,
      webPassword: password,
      autoStartProxy: true,
      startBackgroundSchedulers: false,
    })
    baseUrl = `http://127.0.0.1:${webServer.port}`
  })

  after(async () => {
    await webServer.close()
    fs.rmSync(tempDataDir, { recursive: true, force: true })
    fs.rmSync(tempStaticDir, { recursive: true, force: true })
  })

  it('serves the built renderer SPA at GET /', async () => {
    const res = await fetch(`${baseUrl}/`)
    assert.equal(res.status, 200)
    const html = await res.text()
    assert.ok(html.includes('Quota2API Web'))
  })

  it('enforces Web password authentication on /api/web/rpc and supports cookie login', async () => {
    const statusBefore = await fetch(`${baseUrl}/api/web/auth/status`)
    assert.equal(statusBefore.status, 200)
    const statusJson = (await statusBefore.json()) as { authRequired: boolean; authenticated: boolean }
    assert.equal(statusJson.authRequired, true)
    assert.equal(statusJson.authenticated, false)

    // Unauthenticated RPC must be rejected with 401
    const unauthRpc = await fetch(`${baseUrl}/api/web/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: IpcChannels.APP_GET_VERSION, args: [] }),
    })
    assert.equal(unauthRpc.status, 401)

    // Wrong password rejected
    const badLogin = await fetch(`${baseUrl}/api/web/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    })
    assert.equal(badLogin.status, 401)

    // Correct password sets session cookie
    const goodLogin = await fetch(`${baseUrl}/api/web/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    assert.equal(goodLogin.status, 200)
    const setCookie = goodLogin.headers.get('set-cookie')
    assert.ok(setCookie && setCookie.includes('quota2api_web_session='))
    sessionCookie = setCookie.split(';')[0]

    const statusAfter = await fetch(`${baseUrl}/api/web/auth/status`, {
      headers: { Cookie: sessionCookie },
    })
    const statusAfterJson = (await statusAfter.json()) as { authenticated: boolean }
    assert.equal(statusAfterJson.authenticated, true)
  })

  it('executes shared IPC handlers over /api/web/rpc and persists data to FileStore', async () => {
    const invoke = async (channel: string, args: unknown[] = []) => {
      const res = await fetch(`${baseUrl}/api/web/rpc`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ channel, args }),
      })
      assert.equal(res.status, 200)
      const json = (await res.json()) as { ok: boolean; result: any }
      assert.equal(json.ok, true)
      return json.result
    }

    const version = await invoke(IpcChannels.APP_GET_VERSION)
    assert.equal(typeof version, 'string')
    assert.ok(version.length > 0)

    const builtinProviders = await invoke(IpcChannels.PROVIDERS_GET_BUILTIN)
    assert.ok(Array.isArray(builtinProviders) && builtinProviders.length > 0)

    const config = await invoke(IpcChannels.CONFIG_GET)
    assert.equal(typeof config.proxyPort, 'number')

    // Verify FileStore persisted data.json into QUOTA2API_DATA_DIR
    assert.ok(fs.existsSync(path.join(tempDataDir, 'data.json')))

    // Desktop-only in-app OAuth returns a friendly non-crashing error in Web mode
    const oauthRes = await invoke(IpcChannels.OAUTH_START_IN_APP_LOGIN, [
      { providerId: 'deepseek', providerType: 'deepseek' },
    ])
    assert.equal(oauthRes.success, false)
    assert.ok(String(oauthRes.error).toLowerCase().includes('web mode'))
  })

  it('enforces API Key auth by default on /v1/* and /stats, serves /health & /api/health, and keeps Web UI alive when proxy is stopped', async () => {
    const healthRes = await fetch(`${baseUrl}/health`)
    assert.equal(healthRes.status, 200)
    const healthJson = (await healthRes.json()) as { status: string }
    assert.equal(healthJson.status, 'running')

    const apiHealthRes = await fetch(`${baseUrl}/api/health`)
    assert.equal(apiHealthRes.status, 200)

    // By default, API Key authentication is enabled and all proxy endpoints must reject unauthenticated requests with 401
    const unauthModels = await fetch(`${baseUrl}/v1/models`)
    assert.equal(unauthModels.status, 401)

    const unauthChat = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(unauthChat.status, 401)

    const unauthCompletions = await fetch(`${baseUrl}/v1/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-chat', prompt: 'hi' }),
    })
    assert.equal(unauthCompletions.status, 401)

    const unauthStats = await fetch(`${baseUrl}/stats`)
    assert.equal(unauthStats.status, 401)

    // Create an API key via Web RPC
    const e2eApiKey = 'sk-web-e2e-key-1234567890'
    const updateKeyRes = await fetch(`${baseUrl}/api/web/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        channel: IpcChannels.CONFIG_UPDATE,
        args: [{
          apiKeys: [{
            id: 'web-e2e-key-1',
            name: 'Web E2E Key',
            key: e2eApiKey,
            enabled: true,
            createdAt: Date.now(),
            usageCount: 0,
          }],
        }],
      }),
    })
    assert.equal(updateKeyRes.status, 200)

    // Wrong key is still rejected with 401
    const wrongKeyModels = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: 'Bearer sk-wrong-key' },
    })
    assert.equal(wrongKeyModels.status, 401)

    // Valid API key succeeds
    const modelsRes = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${e2eApiKey}` },
    })
    assert.equal(modelsRes.status, 200)
    const modelsJson = (await modelsRes.json()) as { object: string; data: unknown[] }
    assert.equal(modelsJson.object, 'list')

    // Stop proxy via Web RPC
    const stopRes = await fetch(`${baseUrl}/api/web/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ channel: IpcChannels.PROXY_STOP, args: [] }),
    })
    assert.equal(stopRes.status, 200)

    // /v1/models should now return 503 while Web UI and /api/web/rpc remain online
    const stoppedModels = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${e2eApiKey}` },
    })
    assert.equal(stoppedModels.status, 503)

    const uiStillAlive = await fetch(`${baseUrl}/`)
    assert.equal(uiStillAlive.status, 200)

    // Restart proxy via Web RPC
    const startRes = await fetch(`${baseUrl}/api/web/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ channel: IpcChannels.PROXY_START, args: [] }),
    })
    assert.equal(startRes.status, 200)

    const restartedModels = await fetch(`${baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${e2eApiKey}` },
    })
    assert.equal(restartedModels.status, 200)
  })

  it('supports cURL parsing over RPC and Web OAuth callback sessions with CORS, SSE broadcast, and autoSave', async () => {
    // 1. Parse cURL via RPC
    const parseRes = await fetch(`${baseUrl}/api/web/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        channel: IpcChannels.OAUTH_PARSE_CURL,
        args: [{
          curlCommand: "curl 'https://chat.deepseek.com/api/v0/users/current' -H 'authorization: Bearer ds_e2e_tok'",
          providerType: 'deepseek',
        }],
      }),
    })
    assert.equal(parseRes.status, 200)
    const parseJson = (await parseRes.json()) as { ok: boolean; result: { success: boolean; credentials: Record<string, string> } }
    assert.equal(parseJson.ok, true)
    assert.equal(parseJson.result.success, true)
    assert.equal(parseJson.result.credentials.token, 'ds_e2e_tok')

    // 2. Create one-time OAuth callback session
    const sessionRes = await fetch(`${baseUrl}/api/web/oauth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ providerId: 'deepseek', providerType: 'deepseek' }),
    })
    assert.equal(sessionRes.status, 200)
    const sessionJson = (await sessionRes.json()) as {
      ok: boolean
      sessionId: string
      callbackToken: string
      callbackUrl: string
      loginUrl: string
    }
    assert.equal(sessionJson.ok, true)
    assert.ok(sessionJson.sessionId)
    assert.ok(sessionJson.callbackUrl.includes('/api/web/oauth/callback'))
    assert.equal(sessionJson.loginUrl, 'https://chat.deepseek.com')

    // 3. CORS preflight on /api/web/oauth/callback
    const optionsRes = await fetch(`${baseUrl}/api/web/oauth/callback`, {
      method: 'OPTIONS',
      headers: { Origin: 'chrome-extension://abcdefghijklmnop' },
    })
    assert.equal(optionsRes.status, 204)
    assert.equal(optionsRes.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefghijklmnop')

    // 4. Reject invalid callback token
    const badCb = await fetch(`${baseUrl}/api/web/oauth/callback?session=${sessionJson.sessionId}&token=wrong`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerType: 'deepseek', localStorage: { userToken: '{"value":"tok"}' } }),
    })
    assert.equal(badCb.status, 401)

    // 5. Valid callback with one-time session token succeeds and broadcasts OAUTH_CALLBACK
    let sseReceived: any = null
    const sseAbort = new AbortController()
    const ssePromise = fetch(`${baseUrl}/api/web/events`, {
      headers: { Cookie: sessionCookie },
      signal: sseAbort.signal,
    }).then(async (res) => {
      const reader = res.body?.getReader()
      if (!reader) return
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const payload = JSON.parse(line.slice(6))
            if (payload.channel === IpcChannels.OAUTH_CALLBACK) {
              sseReceived = payload.args?.[0]
              sseAbort.abort()
              return
            }
          }
        }
      }
    }).catch(() => {})

    // Give SSE connection a moment to register
    await new Promise((r) => setTimeout(r, 80))

    const goodCb = await fetch(sessionJson.callbackUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://abcdefghijklmnop',
      },
      body: JSON.stringify({
        localStorage: { userToken: JSON.stringify({ value: 'ds_cb_synced_999' }) },
        skipValidation: true,
      }),
    })
    assert.equal(goodCb.status, 200)
    const goodCbJson = (await goodCb.json()) as { ok: boolean; credentials?: Record<string, string>; detectedFields?: string[] }
    assert.equal(goodCbJson.ok, true)
    assert.equal(goodCbJson.credentials, undefined, 'OAuth callback JSON response must not echo raw credentials')
    assert.ok(Array.isArray(goodCbJson.detectedFields) && goodCbJson.detectedFields.includes('token'))

    await Promise.race([ssePromise, new Promise((r) => setTimeout(r, 500))])
    sseAbort.abort()
    assert.ok(sseReceived, 'Expected OAUTH_CALLBACK event over SSE')
    assert.equal(sseReceived.sessionId, sessionJson.sessionId)
    assert.equal(sseReceived.credentials.token, 'ds_cb_synced_999')

    // 6. One-time session token cannot be reused
    const replayCb = await fetch(sessionJson.callbackUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ localStorage: { userToken: 'replay' }, skipValidation: true }),
    })
    assert.equal(replayCb.status, 401)

    // 7. Direct callback with Web password Bearer token + autoSave creates account
    const autoSaveCb = await fetch(`${baseUrl}/api/web/oauth/callback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${password}`,
      },
      body: JSON.stringify({
        providerId: 'glm',
        providerType: 'glm',
        cookies: { chatglm_refresh_token: 'glm_autosave_tok' },
        accountName: 'GLM Extension Account',
        autoSave: true,
        skipValidation: true,
      }),
    })
    assert.equal(autoSaveCb.status, 200)
    const autoSaveJson = (await autoSaveCb.json()) as { ok: boolean; savedAccountId?: string }
    assert.equal(autoSaveJson.ok, true)
    assert.ok(autoSaveJson.savedAccountId)
  })

  it('supports batch account import with deduplication, invalid account cleanup, cooldown RPC, and outbound proxy pool config', async () => {
    const invoke = async (channel: string, args: unknown[] = []) => {
      const res = await fetch(`${baseUrl}/api/web/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ channel, args }),
      })
      assert.equal(res.status, 200)
      const json = (await res.json()) as { ok: boolean; result: any }
      assert.equal(json.ok, true)
      return json.result
    }

    // 1. Batch import 2 accounts + 1 in-batch duplicate
    const batch1 = await invoke(IpcChannels.ACCOUNTS_BATCH_IMPORT, [{
      providerId: 'deepseek',
      rawInput: 'Batch-1|ds_batch_1\nBatch-2|ds_batch_2\nBatch-Dup|ds_batch_1',
      namePrefix: 'DS',
      skipDuplicates: true,
    }])
    assert.equal(batch1.imported.length, 2)
    assert.equal(batch1.skippedDuplicates, 1)

    // 2. Re-importing same tokens skips existing duplicates
    const batch2 = await invoke(IpcChannels.ACCOUNTS_BATCH_IMPORT, [{
      providerId: 'deepseek',
      rawInput: 'ds_batch_1\nds_batch_2',
      skipDuplicates: true,
    }])
    assert.equal(batch2.imported.length, 0)
    assert.equal(batch2.skippedDuplicates, 2)

    // 3. Mark one account expired and clear invalid accounts
    await invoke(IpcChannels.ACCOUNTS_UPDATE, [batch1.imported[0].id, { status: 'expired' }])
    const cleared = await invoke(IpcChannels.ACCOUNTS_CLEAR_INVALID, [{ providerId: 'deepseek', mode: 'delete' }])
    assert.equal(cleared.affectedCount, 1)
    assert.deepEqual(cleared.affectedIds, [batch1.imported[0].id])

    // 4. Persist outbound proxy pool + rate-limit cooldown config
    const updated = await invoke(IpcChannels.CONFIG_UPDATE, [{
      rateLimitCooldownSeconds: 90,
      outboundProxyPool: {
        enabled: true,
        urls: ['socks5://warp:1080', 'http://127.0.0.1:7890'],
        strategy: 'round-robin',
        cooldownSeconds: 45,
      },
    }])
    assert.equal(updated, true)

    const cfg = await invoke(IpcChannels.CONFIG_GET)
    assert.equal(cfg.rateLimitCooldownSeconds, 90)
    assert.equal(cfg.outboundProxyPool.enabled, true)
    assert.deepEqual(cfg.outboundProxyPool.urls, ['socks5://warp:1080', 'http://127.0.0.1:7890'])

    // 5. Cooldown RPC endpoints respond cleanly
    const cooldowns = await invoke(IpcChannels.ACCOUNTS_GET_COOLDOWNS)
    assert.ok(Array.isArray(cooldowns))
  })
})
