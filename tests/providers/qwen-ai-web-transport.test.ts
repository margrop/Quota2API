/**
 * qwen-ai in-app web transport (proxy/adapters/qwen-ai-web-transport.ts).
 *
 * Runs on the scripted BrowserWindow from tests/e2e/helpers/electron-mock.cjs:
 * `MockBrowserWindow.handlers.executeJavaScript / loadURL` play the page,
 * `MockBrowserWindow.instances[i].webContents.calls` count what the transport did.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'

import { BrowserWindow } from 'electron'
import * as webTransport from '../../src/main/proxy/adapters/qwen-ai-web-transport.ts'
import { QwenAiAdapter } from '../../src/main/proxy/adapters/qwen-ai.ts'
import {
  isAuthFailure,
  isRetryableFailure,
} from '../../src/main/proxy/utils/errorClassification.ts'

// Optional exports on the base revision: resolved lazily so the behavioural tests below still run there.
const getQwenAiWebTransport = webTransport.getQwenAiWebTransport
const isQwenAiWebTransportAvailable = (...args: unknown[]) =>
  (webTransport as any).isQwenAiWebTransportAvailable(...args)
const validateQwenAiWebTransportConfig = (...args: unknown[]) =>
  (webTransport as any).validateQwenAiWebTransportConfig(...args)

const MockBrowserWindow: any = BrowserWindow
const CHAT_URL = 'https://chat.qwen.ai/'
const PUNISH_URL = 'https://chat.qwen.ai/_____tmd_____/punish?x5step=2'

type Script = (script: string, wc: any) => any

function lastWindow(): any {
  return (BrowserWindow as any).instances.at(-1)
}

function reset(instances = true): void {
  if (instances) (BrowserWindow as any).reset()
  ;(BrowserWindow as any).handlers = {}
}

function page(fn: Script): void {
  ;(BrowserWindow as any).handlers.executeJavaScript = fn
}

function onLoadUrl(fn: (url: string, wc: any) => any): void {
  ;(BrowserWindow as any).handlers.loadURL = fn
}

/** Page that answers every call with `reply` until `solved`, then with `ok`. */
function challengeThenOk(): void {
  page((_script, wc) => {
    if (wc.cookies.x5sec !== 'fresh') {
      return JSON.stringify({ status: 0, challenge: JSON.stringify({ data: { url: PUNISH_URL } }) })
    }
    return JSON.stringify({ status: 200, text: '{"success":true}' })
  })
  onLoadUrl((url, wc) => {
    if (url.startsWith('https://chat.qwen.ai/_____tmd_____')) wc.cookies.x5sec = 'fresh'
  })
}

function errorCode(error: unknown): string {
  return (error as any)?.code || ''
}

test.beforeEach(() => reset())

test('P1-1 partition is derived per provider/account and differs between accounts', async () => {
  const a = getQwenAiWebTransport('qwen-ai:account-a', { pollMs: 5 })
  const b = getQwenAiWebTransport('qwen-ai:account-b', { pollMs: 5 })
  page(() => JSON.stringify({ status: 200, text: '{}' }))
  await a.request('GET', '/api/v1/models')
  await b.request('GET', '/api/v1/models')

  const partitionA = lastWindow().options.webPreferences.partition as string
  const partitionB = ((BrowserWindow as any).instances.at(-2) as any).options.webPreferences.partition as string
  assert.match(partitionA, /^persist:qwen-web-/)
  assert.notEqual(partitionA, partitionB)
  assert.notEqual(partitionA, 'persist:qwen-web')
})

test('P1-2 five parallel requests during a challenge cause exactly one punish navigation', async () => {
  challengeThenOk()
  const transport = getQwenAiWebTransport('qwen-ai:parallel', { pollMs: 5 })
  const results = await Promise.all(
    Array.from({ length: 5 }, () => transport.request('POST', '/api/v2/chat/completions', { prompt: 'x' }))
  )
  assert.equal(results.length, 5)
  assert.ok(results.every((r) => r.status === 200))

  const win = lastWindow()
  const punishLoads = win.webContents.calls.loadURL.filter((url: string) => url.includes('_____tmd_____/punish'))
  assert.equal(punishLoads.length, 1, 'exactly one loadURL(punish)')
  assert.equal(win.webContents.calls.executeJavaScript.length, 6, '5 requests + 1 retry')
  assert.ok(win.shown >= 1, 'challenge window is revealed for the user')
  assert.ok(win.hidden >= 1, 'window is hidden again after the challenge')
})

test('P1-3 an empty punish URL with an unchanged x5sec cookie is not reported as solved', async () => {
  // Non-JSON challenge body -> no punish URL; the window stays on the chat URL.
  page(() => JSON.stringify({ status: 0, challenge: '<html>_____tmd_____/punish</html>' }))
  const transport = getQwenAiWebTransport('qwen-ai:false-solved', { pollMs: 5, challengeTimeoutMs: 40 })

  await assert.rejects(transport.request('GET', '/api/v1/models'), (error: any) => {
    assert.equal(errorCode(error), 'WAF_CHALLENGE')
    return true
  })
  assert.equal(lastWindow().webContents.calls.loadURL.filter((u: string) => u === CHAT_URL).length, 1)
})

test('P1-5 a generation timeout neither reloads the page nor repeats the POST', async () => {
  page(() => new Promise(() => {})) // fetch never answers
  const transport = getQwenAiWebTransport('qwen-ai:timeout', { pollMs: 5, timeoutMs: 60 })

  await assert.rejects(transport.postSse('/api/v2/chat/completions', { prompt: 'x' }), (error: any) => {
    assert.equal(errorCode(error), 'TIMEOUT')
    assert.equal(error.status, 504)
    assert.equal(error.retryable, false)
    return true
  })
  const win = lastWindow()
  assert.equal(win.webContents.calls.executeJavaScript.length, 1)
  assert.deepEqual(win.webContents.calls.loadURL, [CHAT_URL])
})

test('P1-5 page-level errors are not retried for POST', async () => {
  page(() => JSON.stringify({ status: 0, error: 'NetworkError: fetch failed' }))
  const transport = getQwenAiWebTransport('qwen-ai:page-error', { pollMs: 5 })

  await assert.rejects(transport.request('POST', '/api/v2/chats/new', {}), (error: any) => {
    assert.equal(errorCode(error), 'PAGE_ERROR')
    assert.equal(error.status, 502)
    assert.equal(error.retryable, false)
    return true
  })
  assert.equal(lastWindow().webContents.calls.executeJavaScript.length, 1)
})

test('P1-4 cleanup requests never open a window, never solve a challenge and stay under 10 s', async () => {
  // No window yet: a cleanup call must not create one.
  const transport = getQwenAiWebTransport('qwen-ai:cleanup', { pollMs: 5 })
  await assert.rejects(
    transport.request('DELETE', '/api/v2/chats/abc', undefined, 'tok', { noChallenge: true, timeoutMs: 10_000 }),
    (error: any) => errorCode(error) === 'NO_WINDOW'
  )
  assert.equal((BrowserWindow as any).instances.length, 0)

  // Window exists and the WAF answers the cleanup call: no reveal, no punish navigation.
  page(() => JSON.stringify({ status: 200, text: '{}' }))
  await transport.request('GET', '/api/v1/models')
  page(() => JSON.stringify({ status: 0, challenge: JSON.stringify({ data: { url: PUNISH_URL } }) }))
  const started = Date.now()
  await assert.rejects(
    transport.request('DELETE', '/api/v2/chats/abc', undefined, 'tok', { noChallenge: true, timeoutMs: 10_000 }),
    (error: any) => {
      assert.equal(errorCode(error), 'WAF_CHALLENGE')
      return true
    }
  )
  assert.ok(Date.now() - started < 2000)
  assert.equal(lastWindow().shown, 0)
  assert.equal(lastWindow().webContents.calls.loadURL.length, 1)
})

test('P1-6 errors carry a deterministic status and the forwarder does not retry them', async () => {
  page(() => JSON.stringify({ status: 401, needAuth: true }))
  const transport = getQwenAiWebTransport('qwen-ai:auth', { pollMs: 5 })
  const authError: any = await transport.request('GET', '/api/v1/models').catch((error) => error)
  assert.equal(errorCode(authError), 'NEED_AUTH')
  assert.equal(authError.status, 401)
  assert.equal(isAuthFailure(undefined, authError), true)

  const waf: any = Object.assign(new Error('waf'), { status: 429, retryable: false })
  const timeout: any = Object.assign(new Error('timeout'), { status: 504, retryable: false })
  const nav: any = Object.assign(new Error('nav'), { status: 502, retryable: false })
  assert.equal(isRetryableFailure(undefined, waf), false)
  assert.equal(isRetryableFailure(undefined, timeout), false)
  assert.equal(isRetryableFailure(undefined, nav), false)
  assert.equal(isRetryableFailure(undefined, Object.assign(new Error('x'), { status: 503 })), true, 'default 5xx stays retryable')
})

test('P1-7 headless builds fail fast: availability check and startup validation', () => {
  assert.equal(typeof isQwenAiWebTransportAvailable, 'function')
  assert.equal(isQwenAiWebTransportAvailable(null), false)
  assert.equal(isQwenAiWebTransportAvailable(MockBrowserWindow), true)

  const webProvider: any = { id: 'qwen-ai', name: 'qwen-ai', transport: 'web' }
  const httpProvider: any = { id: 'qwen-ai-2', name: 'qwen-ai', transport: 'http' }
  assert.match(String(validateQwenAiWebTransportConfig([webProvider], false)), /qwen-ai.*transport.*web/)
  assert.equal(validateQwenAiWebTransportConfig([webProvider], true), null)
  assert.equal(validateQwenAiWebTransportConfig([httpProvider], false), null)
  assert.equal(validateQwenAiWebTransportConfig([], false), null)
})

test('P1-8 the Qwen window denies new windows, off-site navigation and permission requests', async () => {
  page(() => JSON.stringify({ status: 200, text: '{}' }))
  await getQwenAiWebTransport('qwen-ai:hardening', { pollMs: 5 }).request('GET', '/api/v1/models')
  const win = lastWindow()
  const wc = win.webContents

  assert.deepEqual(wc.win.openHandler({ url: 'https://chat.qwen.ai/' }), { action: 'deny' })
  let permissionDecision: unknown = 'not called'
  win.permissionHandler(null, 'geolocation', (decision: boolean) => { permissionDecision = decision })
  assert.equal(permissionDecision, false)
  assert.equal(win.permissionCheckHandler(null, 'clipboard-read'), false)

  // Electron: webContents.on('will-navigate', (event, url) => …)
  const blocked = { prevented: false, preventDefault() { this.prevented = true } }
  wc.events['will-navigate'](blocked, 'https://evil.example/')
  assert.equal(blocked.prevented, true)

  for (const url of [CHAT_URL, PUNISH_URL, 'https://auth.qwen.ai/login', 'https://g.alicdn.com/AWSC/awsc.js']) {
    const allowed = { prevented: false, preventDefault() { this.prevented = true } }
    wc.events['will-navigate'](allowed, url)
    assert.equal(allowed.prevented, false, `expected navigation to ${url} to be allowed`)
  }
})

test('P1-9 the chat payload carries the whole conversation, not only the last user message', async () => {
  const provider: any = { id: 'qwen-ai', name: 'Qwen AI', transport: 'web', models: ['qwen3-max'] }
  const account: any = { id: 'acc-history', credentials: { token: 'acc-token' } }
  const adapter = new QwenAiAdapter(provider, account)
  assert.ok((adapter as any).web, 'web transport is wired for provider.transport = web')

  const transport = (adapter as any).web
  let payload: any = null
  transport.request = async () => ({ status: 200, headers: {}, data: { data: { id: 'chat-1' } }, text: '{}' })
  transport.postSse = async (_path: string, body: unknown) => {
    payload = body
    const stream = new PassThrough()
    stream.end('')
    return { status: 200, headers: {}, data: stream }
  }

  await adapter.chatCompletion({
    model: 'qwen3-max',
    stream: true,
    messages: [
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'first user' },
      { role: 'assistant', content: 'earlier assistant' },
      { role: 'user', content: 'latest user' },
    ],
  } as any)

  const content: string = payload.messages[0].content
  assert.match(content, /be brief/)
  assert.match(content, /first user/)
  assert.match(content, /earlier assistant/)
  assert.match(content, /latest user/)
  assert.ok(content.indexOf('first user') < content.indexOf('earlier assistant'))
  assert.ok(content.indexOf('earlier assistant') < content.indexOf('latest user'))
})
