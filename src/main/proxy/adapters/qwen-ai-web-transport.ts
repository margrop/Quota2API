/**
 * In-app web transport for the Qwen AI adapter.
 *
 * chat.qwen.ai sits behind Alibaba's baxia WAF: once the x5sec cookie (issued
 * by the page's own JS challenge, ~30 min TTL) expires, plain HTTP requests
 * receive a "punish" page. This transport runs the same requests with fetch()
 * inside a hidden BrowserWindow owned by the app (persistent partition), so the
 * browser context that solves the challenge lives inside Quota2API itself —
 * no external browser and no CDP port.
 *
 * Opt-in: provider.transport = 'web'. The window stays hidden; when the
 * session is missing or the WAF demands a challenge, the transport reveals it
 * so the user can log in / solve it once, inside the app. Desktop builds only:
 * builds without Electron fail fast at proxy start (validateQwenAiWebTransportConfig).
 *
 * Guarantees:
 * - one cookie partition per provider/account pair;
 * - requests are serialised per transport, a challenge is solved at most once
 *   at a time (single-flight);
 * - a challenge counts as solved only when a fresh x5sec cookie appeared;
 * - a POST is never repeated after it was sent (a timeout aborts the in-page
 *   fetch instead of reloading the window);
 * - errors are typed: QwenAiWebError { code, status, retryable }.
 */
import { BrowserWindow } from 'electron'
import { createHash } from 'crypto'
import { PassThrough } from 'stream'

const QWEN_URL = 'https://chat.qwen.ai/'
const DEFAULT_TIMEOUT_MS = 120000
const CHALLENGE_TIMEOUT_MS = 300000
const CHALLENGE_POLL_MS = 2000
const MAX_ATTEMPTS = 2
const TIMEOUT_SLACK_MS = 1000

/** Navigation targets the hidden window may reach: Qwen itself and Alibaba's WAF assets. */
const NAVIGATION_ALLOWLIST =
  /^(?:https:\/\/(?:[a-z0-9-]+\.)*(?:qwen\.ai|aliyun\.com|alicdn\.com|alibaba\.com)\/|about:blank)/i

export type QwenAiWebErrorCode = 'NEED_AUTH' | 'WAF_CHALLENGE' | 'TIMEOUT' | 'NAV' | 'PAGE_ERROR' | 'NO_WINDOW' | 'UNSUPPORTED'

const ERROR_STATUS: Record<QwenAiWebErrorCode, number> = {
  NEED_AUTH: 401,
  WAF_CHALLENGE: 429,
  TIMEOUT: 504,
  NAV: 502,
  PAGE_ERROR: 502,
  NO_WINDOW: 503,
  UNSUPPORTED: 503,
}

export class QwenAiWebError extends Error {
  readonly code: QwenAiWebErrorCode
  readonly status: number
  /** false = the request must not be repeated (the forwarder hands it back as is). */
  retryable: boolean
  /** Read by errorClassification (401 → account failover). */
  isAuthError?: boolean
  /** Minimal axios-like carrier so Retry-After survives error mapping. */
  response?: { status: number; headers: Record<string, string> }

  constructor(code: QwenAiWebErrorCode, message: string) {
    super(message)
    this.name = 'QwenAiWebError'
    this.code = code
    this.status = ERROR_STATUS[code]
    this.retryable = false
    if (code === 'NEED_AUTH') this.isAuthError = true
    if (code === 'WAF_CHALLENGE') {
      this.response = { status: this.status, headers: { 'retry-after': String(Math.round(CHALLENGE_TIMEOUT_MS / 1000)) } }
    }
  }
}

export interface QwenAiWebTransportOptions {
  partition?: string
  timeoutMs?: number
  challengeTimeoutMs?: number
  pollMs?: number
}

export interface QwenAiWebRequestOptions {
  /** Cleanup call (delete chat): no window creation, no challenge handling, no retry. */
  noChallenge?: boolean
  timeoutMs?: number
}

export interface QwenAiWebFetchResult {
  status: number
  headers: Record<string, string>
  data: any
  text: string
}

interface PageFetchState {
  status: number
  text?: string
  error?: string
  needAuth?: boolean
  challenge?: string
  aborted?: boolean
}

// One window per provider/account pair: adapters are created per request, the
// window (and its cookie jar) must survive across them.
const registry = new Map<string, QwenAiWebTransport>()

/** Cookie partition bound to one provider/account pair (sanitised, collision-free). */
export function qwenAiWebPartition(key: string): string {
  const readable = key.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  const digest = createHash('sha256').update(key).digest('hex').slice(0, 12)
  return `persist:qwen-web-${readable || 'default'}-${digest}`
}

export function getQwenAiWebTransport(key: string, options: QwenAiWebTransportOptions = {}): QwenAiWebTransport {
  let transport = registry.get(key)
  if (!transport) {
    transport = new QwenAiWebTransport({ ...options, partition: options.partition || qwenAiWebPartition(key) })
    registry.set(key, transport)
  }
  return transport
}

/** True when this build can host the hidden window (false for the Docker/Web bundle). */
export function isQwenAiWebTransportAvailable(browserWindow: unknown = BrowserWindow): boolean {
  return typeof browserWindow === 'function'
}

/**
 * Startup guard: a provider configured for the web transport in a build without
 * Electron is a configuration error, reported before the proxy listens.
 * Returns an error message, or null when the configuration is usable.
 */
export function validateQwenAiWebTransportConfig(
  providers: Array<{ id?: string; name?: string; transport?: string }> | undefined,
  available: boolean
): string | null {
  if (available) return null
  const broken = (providers || []).filter((provider) => provider?.transport === 'web')
  if (broken.length === 0) return null
  const ids = broken.map((provider) => provider.id || provider.name || '?').join(', ')
  return `Provider(s) ${ids}: transport 'web' needs the desktop (Electron) build — switch them to transport 'http' or remove the setting`
}

export class QwenAiWebTransport {
  private partition: string
  private timeoutMs: number
  private challengeTimeoutMs: number
  private pollMs: number
  private win: BrowserWindow | null = null
  private creating: Promise<BrowserWindow> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private cookies = ''
  private token = ''

  constructor(options: QwenAiWebTransportOptions = {}) {
    this.partition = options.partition || 'persist:qwen-web-default'
    this.timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS
    this.challengeTimeoutMs = options.challengeTimeoutMs || CHALLENGE_TIMEOUT_MS
    this.pollMs = options.pollMs || CHALLENGE_POLL_MS
  }

  /** Latest account credentials; cookies are seeded into the window session on creation. */
  setCredentials(cookies: string, token: string): void {
    if (cookies) this.cookies = cookies
    if (token) this.token = token
  }

  /** Show the app's Qwen window (login / WAF challenge). It is still a window of this app. */
  reveal(): void {
    this.ensureWindow()
      .then((win) => {
        try {
          win.show()
          win.focus()
        } catch {
          /* ignore */
        }
      })
      .catch((error) => console.error('[QwenAI][web] failed to reveal Qwen window:', error))
  }

  /** JSON request executed as fetch() inside the app's chat.qwen.ai window. */
  async request(
    method: string,
    path: string,
    body?: unknown,
    fallbackToken?: string,
    options: QwenAiWebRequestOptions = {}
  ): Promise<QwenAiWebFetchResult> {
    const run = () => this.requestInWindow(method, path, body, fallbackToken, options)
    if (options.noChallenge) {
      // Cleanup must not queue behind a challenge wait; it never navigates, so it is safe in parallel.
      return run()
    }
    // One request at a time per transport: parallel callers share a single challenge solve.
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  /**
   * POST whose response is an SSE stream. The window collects the whole body
   * and hands it back as a PassThrough, so downstream QwenAiStreamHandler
   * parses it exactly like the axios stream.
   */
  async postSse(
    path: string,
    body: unknown,
    fallbackToken?: string
  ): Promise<{ status: number; headers: Record<string, string>; data: PassThrough }> {
    const res = await this.request('POST', path, body, fallbackToken)
    const stream = new PassThrough()
    stream.end(res.text)
    return { status: res.status, headers: res.headers, data: stream }
  }

  // ---- internals ---------------------------------------------------------

  private async requestInWindow(
    method: string,
    path: string,
    body: unknown,
    fallbackToken: string | undefined,
    options: QwenAiWebRequestOptions
  ): Promise<QwenAiWebFetchResult> {
    const res = await this.evalFetch(method, path, body === undefined ? null : JSON.stringify(body), fallbackToken, options)

    if (res.needAuth) {
      this.reveal()
      throw new QwenAiWebError('NEED_AUTH', '[QwenAI][web] not signed in — sign in to chat.qwen.ai in the Quota2API window')
    }
    if (res.aborted) {
      throw new QwenAiWebError(
        'TIMEOUT',
        `[QwenAI][web] no response within ${options.timeoutMs || this.timeoutMs} ms — request aborted, not repeated`
      )
    }
    if (res.challenge) {
      throw new QwenAiWebError(
        'WAF_CHALLENGE',
        '[QwenAI][web] WAF challenge — solve the slider in the Quota2API Qwen window, then retry'
      )
    }
    if (res.status === 0) {
      throw new QwenAiWebError('PAGE_ERROR', `[QwenAI][web] request failed: ${res.error || 'unknown error'}`)
    }

    const text = res.text || ''
    let data: any = null
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }

    return { status: res.status, headers: { 'content-type': 'application/json' }, data, text }
  }

  private async evalFetch(
    method: string,
    path: string,
    bodyJson: string | null,
    fallbackToken: string | undefined,
    options: QwenAiWebRequestOptions
  ): Promise<PageFetchState> {
    const timeoutMs = options.timeoutMs || this.timeoutMs
    const noChallenge = options.noChallenge === true

    if (noChallenge && !this.hasWindow()) {
      throw new QwenAiWebError('NO_WINDOW', '[QwenAI][web] cleanup skipped — the Qwen window is not open')
    }
    if (!isQwenAiWebTransportAvailable()) {
      throw new QwenAiWebError('UNSUPPORTED', "[QwenAI][web] transport 'web' is not available in this build (no Electron)")
    }

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const win = await this.ensureWindow()
      let state: PageFetchState
      try {
        // The page aborts the fetch itself at timeoutMs; this backstop only covers a page that never answers.
        const raw = await this.withBackstop(
          win.webContents.executeJavaScript(this.buildScript(method, path, bodyJson, fallbackToken, timeoutMs), true),
          timeoutMs + TIMEOUT_SLACK_MS
        )
        state = JSON.parse(String(raw)) as PageFetchState
      } catch (error: any) {
        // The page navigated under the script. For a POST we cannot tell whether the
        // request reached the server, so it is not repeated.
        if (error instanceof QwenAiWebError) throw error
        if (method.toUpperCase() === 'POST' || attempt > 0) {
          throw new QwenAiWebError('NAV', `[QwenAI][web] page navigated during the request: ${error?.message || error}`)
        }
        continue
      }
      if (state.challenge) {
        if (noChallenge || attempt > 0) {
          throw new QwenAiWebError(
            'WAF_CHALLENGE',
            '[QwenAI][web] WAF challenge — solve the slider in the Quota2API Qwen window, then retry'
          )
        }
        await this.solveChallenge(win, state.challenge)
        continue
      }
      return state
    }
    throw new QwenAiWebError('NAV', '[QwenAI][web] page fetch failed after a navigation')
  }

  private hasWindow(): boolean {
    return !!this.win && !this.win.isDestroyed()
  }

  /** A timed-out request is aborted, never retried and never reloads the window. */
  private withBackstop<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new QwenAiWebError('TIMEOUT', `[QwenAI][web] no response within ${ms} ms`)), ms)
      promise.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (error) => {
          clearTimeout(timer)
          reject(error)
        }
      )
    })
  }

  private async ensureWindow(): Promise<BrowserWindow> {
    if (this.hasWindow()) return this.win as BrowserWindow
    if (!isQwenAiWebTransportAvailable()) {
      throw new QwenAiWebError('UNSUPPORTED', "[QwenAI][web] transport 'web' is not available in this build (no Electron)")
    }
    if (this.creating) return this.creating
    this.creating = (async () => {
      const win = new BrowserWindow({
        show: false,
        width: 1100,
        height: 800,
        title: 'Quota2API — Qwen',
        autoHideMenuBar: true,
        webPreferences: {
          partition: this.partition,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      })
      win.on('closed', () => {
        if (this.win === win) this.win = null
      })
      this.win = win
      this.hardenWindow(win)
      await this.seedCookies(win)
      try {
        await win.loadURL(QWEN_URL)
      } catch {
        /* redirect (auth / WAF) — the window still has a usable page or will reload */
      }
      return win
    })()
    try {
      return await this.creating
    } finally {
      this.creating = null
    }
  }

  /**
   * The window is a transport detail that renders remote content under the
   * account's session: no child windows, no navigation outside Qwen/Alibaba
   * WAF hosts, no device permissions.
   */
  private hardenWindow(win: BrowserWindow): void {
    const contents = win.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      if (!NAVIGATION_ALLOWLIST.test(url)) event.preventDefault()
    })
    const session = contents.session
    session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
    session.setPermissionCheckHandler(() => false)
  }

  private async seedCookies(win: BrowserWindow): Promise<void> {
    if (!this.cookies) return
    const pairs = this.cookies
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const idx = part.indexOf('=')
        return idx > 0 ? { name: part.slice(0, idx).trim(), value: part.slice(idx + 1).trim() } : null
      })
      .filter(Boolean) as { name: string; value: string }[]

    for (const url of ['https://chat.qwen.ai/', 'https://auth.qwen.ai/']) {
      for (const pair of pairs) {
        try {
          await win.webContents.session.cookies.set({ url, name: pair.name, value: pair.value })
        } catch {
          /* skip cookies Chromium refuses */
        }
      }
    }
  }

  /**
   * The baxia WAF answers suspicious API calls with RGV587 / FAIL_SYS_USER_VALIDATE
   * and a punish URL carrying a slider puzzle. Open it in the app's Qwen window
   * (shown to the user), wait until the puzzle is solved — proven only by a
   * fresh x5sec cookie — then reload the chat page and let the caller retry.
   */
  private async solveChallenge(win: BrowserWindow, challengeText: string): Promise<void> {
    let target = ''
    try {
      const parsed = JSON.parse(challengeText)
      target = String(parsed?.data?.url || '')
    } catch {
      /* keep empty */
    }
    this.reveal()
    // Snapshot before the punish page loads: a fast puzzle may set the cookie right away.
    const before = await this.readCookie(win, 'x5sec')
    if (target && NAVIGATION_ALLOWLIST.test(target)) {
      try {
        await win.loadURL(target)
      } catch {
        /* the challenge page may redirect */
      }
    }
    const deadline = Date.now() + this.challengeTimeoutMs
    let solved = false
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, this.pollMs))
      if (win.isDestroyed()) {
        throw new QwenAiWebError('NAV', '[QwenAI][web] Qwen window was closed before the challenge was solved')
      }
      const now = await this.readCookie(win, 'x5sec')
      // Only a fresh x5sec cookie proves the puzzle was solved; the page URL does not.
      if (now && now !== before) {
        solved = true
        break
      }
    }
    if (!solved) {
      throw new QwenAiWebError(
        'WAF_CHALLENGE',
        `[QwenAI][web] no fresh x5sec cookie after ${Math.round(this.challengeTimeoutMs / 1000)} s`
      )
    }
    try {
      await win.loadURL(QWEN_URL)
    } catch {
      /* ignore */
    } finally {
      // The window is an internal transport detail: always back to hidden after the challenge.
      if (!win.isDestroyed()) win.hide()
    }
  }

  private async readCookie(win: BrowserWindow, name: string): Promise<string> {
    try {
      const cookies = await win.webContents.session.cookies.get({ url: 'https://chat.qwen.ai/', name })
      return cookies?.[0]?.value || ''
    } catch {
      return ''
    }
  }

  private buildScript(method: string, path: string, bodyJson: string | null, fallbackToken: string | undefined, timeoutMs: number): string {
    return `(async () => {
  // A timeout aborts the fetch inside the page; the window is never reloaded for it.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ${Number(timeoutMs)});
  try {
    let token = '';
    let state = {};
    try {
      state = JSON.parse(localStorage.getItem('qwen_access_token_state') || '{}') || {};
      token = state.token || '';
    } catch (e) {}
    let expired = !token;
    if (token) {
      try {
        const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        expired = !p.exp || p.exp * 1000 < Date.now() + 30000;
      } catch (e) { expired = false; }
    }
    if (expired) {
      try {
        const rr = await fetch('https://auth.qwen.ai/api/v2/auths/refresh', {
          headers: { Accept: 'application/json', 'x-request-origin': 'https://chat.qwen.ai', source: 'web', Version: '0.3.82', Timezone: new Date().toString().split(' (')[0] },
          credentials: 'include',
        });
        const j = await rr.json();
        if (j && j.success && j.data && j.data.access_token) {
          token = j.data.access_token;
          try {
            state.token = token;
            if (j.data.refresh_token) state.refresh_token = j.data.refresh_token;
            localStorage.setItem('qwen_access_token_state', JSON.stringify(state));
          } catch (e) {}
        }
      } catch (e) {}
    }
    if (!token) token = ${JSON.stringify(fallbackToken || '')};
    if (!token) return JSON.stringify({ status: 0, needAuth: true });
    const headers = {
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json',
      source: 'web',
      Version: '0.3.82',
      'X-Request-Id': (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
      'X-Request-Origin': 'https://chat.qwen.ai',
      Timezone: new Date().toString().split(' (')[0],
    };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const body = ${bodyJson === null ? 'null' : JSON.stringify(bodyJson)};
    const res = await fetch(${JSON.stringify(path)}, {
      method: ${JSON.stringify(method)},
      headers,
      credentials: 'include',
      body: body === null ? undefined : body,
      signal: controller.signal,
    });
    const text = await res.text();
    if (res.status === 401) return JSON.stringify({ status: 401, needAuth: true });
    if (/FAIL_SYS_USER_VALIDATE|RGV587|_____tmd_____/.test(text)) return JSON.stringify({ status: 0, challenge: text });
    return JSON.stringify({ status: res.status, text });
  } catch (e) {
    if (e && e.name === 'AbortError') return JSON.stringify({ status: 0, aborted: true });
    return JSON.stringify({ status: 0, error: String((e && e.message) || e) });
  } finally {
    clearTimeout(timer);
  }
})()`
  }
}
