import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

test('Issue 1: Providers page preserves selected provider in URL search params and stays on Accounts view after adding an account', () => {
  const providersPage = readFileSync(resolve('src/renderer/src/pages/Providers.tsx'), 'utf8')

  assert.match(providersPage, /useSearchParams/)
  assert.match(providersPage, /searchParams\.get\('provider'\)/)
  assert.match(providersPage, /setSearchParams\(\{\s*provider:\s*providerId\s*\},\s*\{\s*replace:\s*true\s*\}\)/)
  assert.match(providersPage, /setSearchParams\(\{\s*provider:\s*targetProviderId\s*\},\s*\{\s*replace:\s*true\s*\}\)/)
  assert.match(providersPage, /type="button"\s+onClick=\{handleBackToProviders\}/)
})

test('Issue 2: AddAccountDialog and AddProviderDialog default to OAuth Login tab when provider supports OAuth', () => {
  const addAccount = readFileSync(resolve('src/renderer/src/components/providers/AddAccountDialog.tsx'), 'utf8')
  const addProvider = readFileSync(resolve('src/renderer/src/components/providers/AddProviderDialog.tsx'), 'utf8')

  assert.match(addAccount, /supportsOAuthInitial\s*\?\s*'oauth'\s*:\s*'manual'/)
  assert.match(addAccount, /setActiveTab\(supportsOAuth\s*\?\s*'oauth'\s*:\s*'manual'\)/)
  assert.match(addProvider, /setActiveTab\(isOAuthSupportedProvider\(selectedProvider\)\s*\?\s*'oauth'\s*:\s*'manual'\)/)

  // OAuth Login trigger is placed first in AddAccountDialog TabsList
  const oauthIdx = addAccount.indexOf('<TabsTrigger value="oauth">')
  const manualIdx = addAccount.indexOf('<TabsTrigger value="manual">')
  assert.ok(oauthIdx > 0 && manualIdx > 0 && oauthIdx < manualIdx, 'OAuth tab should appear before Manual tab')
})

test('Issue 3: AddAccountDialog preserves user-entered Account Name when OAuth or token validation returns a name', () => {
  const addAccount = readFileSync(resolve('src/renderer/src/components/providers/AddAccountDialog.tsx'), 'utf8')

  // Must never unconditionally overwrite name with result.accountInfo.name
  assert.doesNotMatch(addAccount, /setName\(result\.accountInfo\.name\)/)
  // Functional updater checks prev.trim() before filling returned name
  const functionalNameGuards = addAccount.match(/setName\(prev\s*=>\s*\(prev\.trim\(\)\s*\?\s*prev\s*:/g) || []
  assert.ok(
    functionalNameGuards.length >= 3,
    `Expected >= 3 guarded setName updaters (validate, Electron OAuth, Web OAuth), found ${functionalNameGuards.length}`
  )
})

test('Issue 4: Batch account validation IPC, backend handler, bridge, and UI triggers for all providers and single provider', () => {
  const ipcChannels = readFileSync(resolve('src/shared/ipcChannels.ts'), 'utf8')
  const sharedTypes = readFileSync(resolve('src/shared/types.ts'), 'utf8')
  const bridgeFactory = readFileSync(resolve('src/shared/bridgeFactory.ts'), 'utf8')
  const electronDts = readFileSync(resolve('src/renderer/src/types/electron.d.ts'), 'utf8')
  const handlers = readFileSync(resolve('src/main/ipc/handlers.ts'), 'utf8')
  const accountsManager = readFileSync(resolve('src/main/store/accounts.ts'), 'utf8')
  const providersPage = readFileSync(resolve('src/renderer/src/pages/Providers.tsx'), 'utf8')
  const providerFilter = readFileSync(resolve('src/renderer/src/components/providers/ProviderFilter.tsx'), 'utf8')
  const providerCard = readFileSync(resolve('src/renderer/src/components/providers/ProviderCard.tsx'), 'utf8')
  const accountList = readFileSync(resolve('src/renderer/src/components/providers/AccountList.tsx'), 'utf8')

  assert.match(ipcChannels, /ACCOUNTS_VALIDATE_ALL:\s*'accounts:validateAll'/)
  assert.match(sharedTypes, /export interface BatchAccountValidationResult/)
  assert.match(bridgeFactory, /validateAll:\s*\(providerId\?:\s*string\):\s*Promise<BatchAccountValidationResult>/)
  assert.match(electronDts, /validateAll:\s*\(providerId\?:\s*string\)\s*=>\s*Promise</)
  assert.match(handlers, /IpcChannels\.ACCOUNTS_VALIDATE_ALL/)
  assert.match(accountsManager, /static async validateBatch\(/)

  assert.match(providersPage, /handleValidateAllAccounts/)
  assert.match(providersPage, /handleValidateProviderAccounts/)
  assert.match(providerFilter, /onValidateAllAccounts/)
  assert.match(providerCard, /onValidateAccounts/)
  assert.match(accountList, /onValidateAll/)
})

test('Issue 5: Re-OAuth login directly on expired/error or existing accounts in AccountList, AccountDetail, and AddAccountDialog', () => {
  const addAccount = readFileSync(resolve('src/renderer/src/components/providers/AddAccountDialog.tsx'), 'utf8')
  const accountList = readFileSync(resolve('src/renderer/src/components/providers/AccountList.tsx'), 'utf8')
  const accountDetail = readFileSync(resolve('src/renderer/src/components/providers/AccountDetail.tsx'), 'utf8')
  const providersPage = readFileSync(resolve('src/renderer/src/pages/Providers.tsx'), 'utf8')
  const store = readFileSync(resolve('src/main/store/store.ts'), 'utf8')

  // AddAccountDialog exposes OAuth tabs even when editing an existing account
  assert.doesNotMatch(addAccount, /\{supportsOAuth && !isEditing && \(/)
  assert.match(addAccount, /initialTab\?:\s*'oauth' \| 'manual' \| 'curl'/)

  // Inline re-login button on expired/error accounts + dropdown menu item + detail view button
  assert.match(accountList, /onReOAuthLogin/)
  assert.match(accountList, /account\.status === 'expired' \|\| account\.status === 'error'/)
  assert.match(accountDetail, /onReOAuthLogin/)
  assert.match(providersPage, /handleReOAuthLogin/)

  // Store explicitly clears stale errorMessage when account transitions back to active
  assert.match(store, /updates\.status === 'active' && updates\.errorMessage === undefined/)
  assert.match(store, /delete updatedAccount\.errorMessage/)
})

test('i18n locales include all new batch validation and re-OAuth keys in both en-US and zh-CN', () => {
  const en = JSON.parse(readFileSync(resolve('src/renderer/src/i18n/locales/en-US.json'), 'utf8'))
  const zh = JSON.parse(readFileSync(resolve('src/renderer/src/i18n/locales/zh-CN.json'), 'utf8'))

  const requiredKeys = [
    'validateAllAccounts',
    'validateProviderAccounts',
    'validatingAccounts',
    'batchValidateComplete',
    'batchValidateSummary',
    'noAccountsToValidate',
    'reOAuthLogin',
    'reLoginShort',
    'reLoggingIn',
    'reOAuthSuccess',
    'reOAuthFailed',
  ]

  for (const key of requiredKeys) {
    assert.ok(typeof en.providers?.[key] === 'string' && en.providers[key].length > 0, `Missing en-US providers.${key}`)
    assert.ok(typeof zh.providers?.[key] === 'string' && zh.providers[key].length > 0, `Missing zh-CN providers.${key}`)
  }
})
