/**
 * Optional CDP transport for the Qwen AI adapter.
 *
 * chat.qwen.ai is behind Alibaba's baxia WAF: once the x5sec cookie (issued
 * only by the page's own JS challenge, ~30 min TTL) expires, plain HTTP
 * requests receive a "punish" page. This transport executes the same requests
 * with fetch() inside a live chat.qwen.ai tab of a Chromium browser started
 * with --remote-debugging-port, so the browser context solves the WAF
 * challenge by itself.
 *
 * Opt-in: provider.transport = 'cdp' (provider.cdpEndpoint optional,
 * default http://127.0.0.1:9333). Fails fast when CDP is unreachable —
 * there is no silent fallback to HTTP.
 */
import axios from 'axios'
import { PassThrough } from 'stream'

export interface QwenAiCdpTransportOptions {
  cdpEndpoint?: string
  tabUrlPrefix?: string
  timeoutMs?: number
}

export interface CdpFetchResult {
  status: number
  headers: Record<string, string>
  data: any
  text: string
}

const DEFAULT_CDP_ENDPOINT = 'http://127.0.0.1:9333'
const DEFAULT_TAB_PREFIX = 'https://chat.qwen.ai'
const DEFAULT_TIMEOUT_MS = 120000
const POLL_INTERVAL_MS = 150

interface CdpTarget {
  type?: string
  url?: string
  webSocketDebuggerUrl?: string
}

interface CdpFetchState {
  done: boolean
  status: number
  text: string
  error?: string
}

export class QwenAiCdpTransport {
  private endpoint: string
  private tabUrlPrefix: string
  private timeoutMs: number
  private counter = 0

  constructor(options: QwenAiCdpTransportOptions = {}) {
    this.endpoint = (options.cdpEndpoint || DEFAULT_CDP_ENDPOINT).replace(/\/+$/, '')
    this.tabUrlPrefix = options.tabUrlPrefix || DEFAULT_TAB_PREFIX
    this.timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS
  }

  /** JSON request executed as fetch() inside the chat.qwen.ai tab. */
  async request(method: string, path: string, body?: unknown, fallbackToken?: string): Promise<CdpFetchResult> {
    const res = await this.evalFetch(method, path, body === undefined ? null : JSON.stringify(body), fallbackToken)
    if (res.status === 0) {
      throw new Error(`[QwenAI][cdp] request failed: ${res.error || 'unknown error'}`)
    }

    const text = res.text || ''
    const trimmed = text.trimStart()
    if (trimmed.startsWith('<')) {
      throw new Error(
        '[QwenAI][cdp] WAF challenge detected (html/punish response). Open chat.qwen.ai in the browser tab and solve the challenge, then retry.'
      )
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
   * POST whose response is an SSE stream. The tab collects the whole body via
   * fetch().text() and hands it back as a PassThrough, so downstream
   * QwenAiStreamHandler parses it exactly like the axios stream.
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

  private async resolveTarget(): Promise<string> {
    let targets: CdpTarget[]
    try {
      const response = await axios.get(`${this.endpoint}/json/list`, { timeout: 5000 })
      targets = Array.isArray(response.data) ? response.data : []
    } catch (error: any) {
      throw new Error(
        `[QwenAI][cdp] CDP endpoint ${this.endpoint} is not reachable (${error?.message || error}). ` +
          `Start the browser with --remote-debugging-port and keep a ${this.tabUrlPrefix} tab open.`
      )
    }

    const target = targets.find(
      (t) => t.type === 'page' && typeof t.url === 'string' && t.url.startsWith(this.tabUrlPrefix) && t.webSocketDebuggerUrl
    )
    if (!target?.webSocketDebuggerUrl) {
      throw new Error(`[QwenAI][cdp] no open ${this.tabUrlPrefix} tab found on ${this.endpoint}`)
    }
    return target.webSocketDebuggerUrl
  }

  private openSocket(url: string): Promise<any> {
    const WS = (globalThis as any).WebSocket
    if (!WS) {
      throw new Error('[QwenAI][cdp] global WebSocket is not available in this runtime')
    }
    return new Promise((resolve, reject) => {
      const ws = new WS(url)
      const timer = setTimeout(() => {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
        reject(new Error('[QwenAI][cdp] websocket open timeout'))
      }, 10000)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve(ws)
      })
      ws.addEventListener('error', (event: any) => {
        clearTimeout(timer)
        reject(new Error(`[QwenAI][cdp] websocket error: ${event?.message || 'connect failed'}`))
      })
    })
  }

  private call(ws: any, method: string, params: Record<string, unknown>): Promise<any> {
    this.counter += 1
    const id = this.counter
    return new Promise((resolve, reject) => {
      const onMessage = (event: any) => {
        let message: any
        try {
          message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
        } catch {
          return
        }
        if (message.id !== id) return
        ws.removeEventListener('message', onMessage)
        if (message.error) {
          reject(new Error(`[QwenAI][cdp] ${method}: ${message.error.message || JSON.stringify(message.error)}`))
        } else {
          resolve(message.result)
        }
      }
      ws.addEventListener('message', onMessage)
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  private async evalFetch(
    method: string,
    path: string,
    bodyJson: string | null,
    fallbackToken?: string
  ): Promise<CdpFetchState> {
    const wsUrl = await this.resolveTarget()
    const ws = await this.openSocket(wsUrl)
    try {
      // Background tabs are throttled/frozen in Chromium: bring the tab to front
      // so fetch() is not starved while the user works in another tab.
      try {
        await this.call(ws, 'Page.bringToFront', {})
      } catch {
        /* non-fatal */
      }

      const key = `__q2a_cdp_${Date.now()}_${Math.random().toString(36).slice(2)}`
      const expression = `(() => {
  const key = ${JSON.stringify(key)};
  const st = (window.__q2aCdp = window.__q2aCdp || {});
  st[key] = { done: false, status: 0, text: '' };
  (async () => {
    try {
      let token = '';
      let state = {};
      try {
        state = JSON.parse(localStorage.getItem('qwen_access_token_state') || '{}') || {};
        token = state.token || '';
      } catch (e) {}
      // Refresh through auth.qwen.ai when the token is expired (the tab may be idle
      // in the background and the SPA never refreshes it by itself).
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
      st[key] = { done: true, status: res.status, text };
    } catch (e) {
      st[key] = { done: true, status: 0, text: '', error: String((e && e.message) || e) };
    }
  })();
  return key;
})()`

      await this.call(ws, 'Runtime.evaluate', { expression, returnByValue: true })

      const deadline = Date.now() + this.timeoutMs
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
        const result = await this.call(ws, 'Runtime.evaluate', {
          expression: `JSON.stringify(window.__q2aCdp && window.__q2aCdp[${JSON.stringify(key)}])`,
          returnByValue: true,
        })
        const raw = result?.result?.value
        if (!raw) continue
        let state: CdpFetchState
        try {
          state = JSON.parse(raw)
        } catch {
          continue
        }
        if (state.done) {
          try {
            await this.call(ws, 'Runtime.evaluate', {
              expression: `delete window.__q2aCdp[${JSON.stringify(key)}]; 1`,
              returnByValue: true,
            })
          } catch {
            /* ignore cleanup failure */
          }
          return state
        }
      }

      throw new Error(`[QwenAI][cdp] request timeout after ${this.timeoutMs} ms`)
    } finally {
      try {
        ws.close()
      } catch {
        /* ignore */
      }
    }
  }
}
