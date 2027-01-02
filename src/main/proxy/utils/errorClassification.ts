/**
 * Proxy Error Classification Utilities
 * Pure helpers for extracting HTTP status codes and classifying auth vs retryable errors
 */

const AUTH_ERROR_PATTERNS = [
  /authorization failed/i,
  /token invalid/i,
  /token expired/i,
  /invalid or expired/i,
  /invalid token/i,
  /expired token/i,
  /token not configured/i,
  /ticket not configured/i,
  /credentials not configured/i,
  /\bunauthorized\b/i,
  /\bhttp\s*401\b/i,
]

const FORBIDDEN_ERROR_PATTERNS = [
  /\bhttp\s*403\b/i,
  /\bforbidden\b/i,
]

export interface HttpStatusError extends Error {
  status?: number
  statusCode?: number
  isAuthError?: boolean
}

export function createAuthError(message: string, status: number = 401): HttpStatusError {
  const error: HttpStatusError = new Error(message)
  error.status = status
  error.isAuthError = true
  return error
}

export function extractErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error
  }
  if (error instanceof Error) {
    return error.message
  }
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message
  }
  return 'Unknown error'
}

export function extractMessageFromPayload(payload: unknown, fallback: string): string {
  if (typeof payload === 'string') {
    const trimmed = payload.trim()
    if (!trimmed) return fallback
    try {
      const parsed = JSON.parse(trimmed)
      return extractMessageFromPayload(parsed, trimmed.slice(0, 500))
    } catch {
      return trimmed.slice(0, 500)
    }
  }

  if (payload && typeof payload === 'object') {
    const data = payload as Record<string, any>
    const candidate =
      data.error?.message ||
      data.msg ||
      data.message ||
      data.errorMsg ||
      data.data?.biz_msg ||
      data.biz_msg ||
      data.base_resp?.status_msg ||
      data.statusInfo?.message ||
      data.detail

    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }

  return fallback
}

const MAX_ERROR_STREAM_BYTES = 16 * 1024
const ERROR_STREAM_READ_TIMEOUT_MS = 2000

function isReadableStream(value: unknown): value is NodeJS.ReadableStream & { destroy?: () => void } {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as NodeJS.ReadableStream).on === 'function' &&
    typeof (value as NodeJS.ReadableStream).read === 'function'
  )
}

async function readStreamPreview(
  stream: NodeJS.ReadableStream & { destroy?: () => void }
): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let totalBytes = 0
    let settled = false

    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        stream.destroy?.()
      } catch {
        // Ignore stream destroy errors
      }
      resolve(Buffer.concat(chunks).toString('utf8'))
    }

    const timer = setTimeout(finish, ERROR_STREAM_READ_TIMEOUT_MS)

    stream.on('data', (chunk: Buffer | string) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const remaining = MAX_ERROR_STREAM_BYTES - totalBytes
      if (remaining > 0) {
        chunks.push(buf.subarray(0, remaining))
        totalBytes += Math.min(buf.length, remaining)
      }
      if (totalBytes >= MAX_ERROR_STREAM_BYTES) {
        finish()
      }
    })

    stream.on('end', finish)
    stream.on('error', finish)
  })
}

export async function extractResponseErrorMessage(response: {
  status: number
  data?: unknown
}): Promise<string> {
  const fallback = `HTTP ${response.status}`
  if (!response.data) {
    return fallback
  }

  if (Buffer.isBuffer(response.data)) {
    return extractMessageFromPayload(response.data.toString('utf8'), fallback)
  }

  if (isReadableStream(response.data)) {
    const bodyText = await readStreamPreview(response.data)
    return extractMessageFromPayload(bodyText, fallback)
  }

  return extractMessageFromPayload(response.data, fallback)
}

export function extractErrorStatus(error: unknown): number | undefined {
  if (error && typeof error === 'object') {
    const errObj = error as {
      status?: unknown
      statusCode?: unknown
      response?: { status?: unknown }
    }

    if (typeof errObj.status === 'number' && Number.isFinite(errObj.status)) {
      return errObj.status
    }
    if (typeof errObj.statusCode === 'number' && Number.isFinite(errObj.statusCode)) {
      return errObj.statusCode
    }
    if (typeof errObj.response?.status === 'number' && Number.isFinite(errObj.response.status)) {
      return errObj.response.status
    }
  }

  const message = extractErrorMessage(error)
  if (AUTH_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
    return 401
  }
  if (FORBIDDEN_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
    return 403
  }

  return undefined
}

const CONFIRMED_403_AUTH_PATTERNS = [
  ...AUTH_ERROR_PATTERNS,
  /invalid.*(?:api[_\s-]?key|credential|cookie|session)/i,
  /(?:session|cookie|login).*expired/i,
  /login\s*required/i,
  /authentication\s*(?:failed|required|error)/i,
  /account.*(?:suspended|banned|disabled|locked)/i,
]

export function isAuthFailure(status?: number, error?: unknown): boolean {
  if (error && typeof error === 'object' && (error as HttpStatusError).isAuthError === true) {
    return true
  }

  if (status === 401) {
    return true
  }

  const message = extractErrorMessage(error)
  if (status === 403) {
    return CONFIRMED_403_AUTH_PATTERNS.some((pattern) => pattern.test(message))
  }

  const inferredStatus = extractErrorStatus(error)
  if (inferredStatus === 401) {
    return true
  }
  if (inferredStatus === 403) {
    return CONFIRMED_403_AUTH_PATTERNS.some((pattern) => pattern.test(message))
  }

  return false
}

export function isRetryableFailure(status?: number, error?: unknown): boolean {
  const effectiveStatus = status ?? extractErrorStatus(error)

  // Transports that know a repeat is unsafe (a POST already sent, a WAF slider, an aborted
  // request) say so explicitly; their status alone would look retryable.
  if (error && typeof error === 'object' && (error as { retryable?: unknown }).retryable === false) {
    return false
  }

  if (effectiveStatus !== undefined) {
    return effectiveStatus === 429 || effectiveStatus >= 500
  }

  return !isAuthFailure(effectiveStatus, error)
}
