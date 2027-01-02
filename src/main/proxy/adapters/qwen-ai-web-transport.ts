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
 * so the user can log in / solve it once, inside the app.
 */
import { BrowserWindow } from 'electron'
import { PassThrough } from 'stream'

const QWEN_URL = 'https://chat.qwen.ai/'
const DEFAULT_PARTITION = 'persist:qwen-web'
const DEFAULT_TIMEOUT_MS = 120000
const CHALLENGE_TIMEOUT_MS = 300000

export interface QwenAiWebTransportOptions {
  partition?: string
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
}

// One window per provider/account pair: adapters are created per request, the
// window (and its cookie jar) must survive across them.
const registry = new Map<string, QwenAiWebTransport>()

export function getQwenAiWebTransport(key: string, options: QwenAiWebTransportOptions = {}): QwenAiWebTransport {
  let transport = registry.get(key)
  if (!transport) {
    transport = new QwenAiWebTransport(options)
    registry.set(key, transport)
  }
  return transport
}

export class QwenAiWebTransport {
  private partition: string
  private timeoutMs: number
  private win: BrowserWindow | null = null
  private creating: Promise<BrowserWindow> | null = null
  private cookies = ''
  private token = ''

  constructor(options: QwenAiWebTransportOptions = {}) {
    this.partition = options.partition || DEFAULT_PARTITION
    this.timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS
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
  async request(method: string, path: string, body?: unknown, fallbackToken?: string): Promise<QwenAiWebFetchResult> {
    const res = await this.evalFetch(
      method,
      path,
      body === undefined ? null : JSON.stringify(body),
      fallbackToken || this.token
    )

    if (res.needAuth) {
      this.reveal()
      throw new Error('[QwenAI][web] not signed in — sign in to chat.qwen.ai in the Quota2API window')
    }
    if (res.status === 0) {
      throw new Error(`[QwenAI][web] request failed: ${res.error || 'unknown error'}`)
    }

    const text = res.text || ''
    if (text.trimStart().startsWith('<')) {
      this.reveal()
      throw new Error('[QwenAI][web] WAF challenge — solve it in the Quota2API Qwen window, then retry')
    }

    let data: any = null
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }

    return { status: res.status, headers: { 'content-type': 'application/json' }, data, text }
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

  private async ensureWindow(): Promise<BrowserWindow> {
    if (this.win && !this.win.isDestroyed()) return this.win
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

  private withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout after ${ms} ms`)), ms)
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

  private async evalFetch(
    method: string,
    path: string,
    bodyJson: string | null,
    fallbackToken: string
  ): Promise<PageFetchState> {
    let lastError = ''
    let lastChallenge = ''
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const win = await this.ensureWindow()
      let state: PageFetchState
      try {
        const raw = await this.withTimeout(
          win.webContents.executeJavaScript(this.buildScript(method, path, bodyJson, fallbackToken), true),
          this.timeoutMs
        )
        state = JSON.parse(String(raw)) as PageFetchState
      } catch (error: any) {
        lastError = String(error?.message || error)
        // The page navigated (WAF challenge / re-auth) — reload and retry.
        try {
          await win.loadURL(QWEN_URL)
        } catch {
          /* ignore */
        }
        continue
      }
      if (state.challenge) {
        lastChallenge = state.challenge
        await this.solveChallenge(win, state.challenge)
        continue
      }
      return state
    }
    if (lastChallenge) {
      throw new Error('[QwenAI][web] WAF challenge was not solved in the Quota2API Qwen window')
    }
    throw new Error(`[QwenAI][web] page fetch failed: ${lastError}`)
  }

  /**
   * The baxia WAF answers suspicious API calls with RGV587 / FAIL_SYS_USER_VALIDATE
   * and a punish URL carrying a slider puzzle. Open it in the app's Qwen window
   * (shown to the user), wait until the puzzle is solved (a fresh x5sec cookie
   * appears), then reload the chat page and let the caller retry.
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
    if (target) {
      try {
        await win.loadURL(target)
      } catch {
        /* the challenge page may redirect */
      }
    }
    const before = await this.readCookie(win, 'x5sec')
    const deadline = Date.now() + CHALLENGE_TIMEOUT_MS
    let solved = false
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      if (win.isDestroyed()) throw new Error('[QwenAI][web] Qwen window was closed before the challenge was solved')
      const now = await this.readCookie(win, 'x5sec')
      const currentUrl = win.webContents.getURL()
      if ((now && now !== before) || !/_____tmd_____|punish/.test(currentUrl)) {
        solved = true
        break
      }
    }
    if (!solved) {
      throw new Error(`[QwenAI][web] no fresh x5sec cookie after ${Math.round(CHALLENGE_TIMEOUT_MS / 1000)} s`)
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

  private buildScript(method: string, path: string, bodyJson: string | null, fallbackToken: string): string {
    return `(async () => {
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
    });
    const text = await res.text();
    if (res.status === 401) return JSON.stringify({ status: 401, needAuth: true });
    if (/FAIL_SYS_USER_VALIDATE|RGV587|_____tmd_____/.test(text)) return JSON.stringify({ status: 0, challenge: text });
    return JSON.stringify({ status: res.status, text });
  } catch (e) {
    return JSON.stringify({ status: 0, error: String((e && e.message) || e) });
  }
})()`
  }
}
