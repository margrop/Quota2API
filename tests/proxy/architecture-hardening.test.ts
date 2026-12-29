import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { MANUAL_TOKEN_CONFIGS } from '../../src/main/oauth/types.ts'

const root = process.cwd()

test('MANUAL_TOKEN_CONFIGS includes all built-in OAuth providers including mimo and zai', () => {
  const requiredProviders = [
    'deepseek',
    'glm',
    'kimi',
    'minimax',
    'qwen',
    'qwen-ai',
    'perplexity',
    'mimo',
    'zai',
  ] as const

  for (const provider of requiredProviders) {
    assert.ok(
      Array.isArray(MANUAL_TOKEN_CONFIGS[provider]) && MANUAL_TOKEN_CONFIGS[provider].length > 0,
      `Expected MANUAL_TOKEN_CONFIGS to define manual token config for ${provider}`
    )
  }
})

test('ProxyServer enforces fail-closed API key auth, timingSafeEqual, CORS headers, and debounced usage writes', () => {
  const source = readFileSync(resolve(root, 'src/main/proxy/server.ts'), 'utf8')

  assert.match(source, /import\s+\{\s*timingSafeEqual\s*\}\s+from\s+'crypto'/)
  assert.doesNotMatch(source, /if\s*\(\s*config\.enableApiKey\s*&&\s*config\.apiKeys\s*&&\s*config\.apiKeys\.length\s*>\s*0\s*\)/)
  assert.match(source, /if\s*\(\s*config\.enableApiKey\s*\)/)
  assert.match(source, /X-API-Key/)
  assert.match(source, /X-Management-Secret/)
  assert.match(source, /X-Web-Search/)
  assert.match(source, /X-Reasoning-Effort/)
  assert.match(source, /X-Deep-Research/)
  assert.match(source, /recordApiKeyUsage/)
  assert.match(source, /flushApiKeyUsage/)
  assert.doesNotMatch(source, /version:\s*'1\.1\.2'/)
  assert.doesNotMatch(source, /publicPaths\s*=\s*\[[^\]]*'\/stats'/)

  const storeTypes = readFileSync(resolve(root, 'src/main/store/types.ts'), 'utf8')
  assert.match(storeTypes, /enableApiKey:\s*true/)
})

test('Management auth middleware uses constant-time secret comparison', () => {
  const source = readFileSync(resolve(root, 'src/main/proxy/middleware/managementAuth.ts'), 'utf8')
  assert.match(source, /timingSafeEqual/)
})

test('Chat completions route guards against null or non-object request bodies', () => {
  const source = readFileSync(resolve(root, 'src/main/proxy/routes/chat.ts'), 'utf8')
  assert.match(source, /!request\s*\|\|\s*typeof request !== 'object'\s*\|\|\s*Array\.isArray\(request\)/)
})

test('PerplexityAdapter parses stored cookie strings safely instead of indexing characters', () => {
  const source = readFileSync(resolve(root, 'src/main/proxy/adapters/perplexity.ts'), 'utf8')
  assert.match(source, /parseStoredCookies/)
  assert.match(source, /from '\.\.\/\.\.\/store\/types'/)
  assert.match(source, /randomUUID/)
})

test('Store entry imports storeManager before initializeStore and ToolCallingPanel preserves advanced settings', () => {
  const storeIndex = readFileSync(resolve(root, 'src/main/store/index.ts'), 'utf8')
  assert.match(storeIndex, /import\s+\{\s*storeManager\s*\}\s+from\s+'\.\/store'/)

  const panelSource = readFileSync(
    resolve(root, 'src/renderer/src/components/models/ToolCallingPanel.tsx'),
    'utf8'
  )
  assert.match(panelSource, /\.\.\.config\.advanced/)
})
