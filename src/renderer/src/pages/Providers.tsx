/**
 * Provider Management Page
 * Integrates all components for CRUD operations on providers and accounts
 */

import { useState, useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useToast } from '@/hooks/use-toast'
import { useProvidersStore } from '@/stores/providersStore'
import {
  ProviderCard,
  AddProviderDialog,
  CustomProviderForm,
  AccountList,
  AddAccountDialog,
  AccountDetail,
  ProviderFilter,
} from '@/components/providers'
import { ModelEditor } from '@/components/models/ModelEditor'
import { BatchImportDialog } from '@/components/providers/BatchImportDialog'
import type { 
  Provider, 
  ProviderStatus, 
  BuiltinProviderConfig,
  CustomProviderFormData,
  Account,
  ProviderVendor,
} from '@/types/electron'
import { isOAuthSupportedProvider, mapOAuthCredentials } from '@/lib/providerHelpers'
import { FilterType, StatusFilter } from '@/components/providers/ProviderFilter'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Server, ArrowLeft } from 'lucide-react'

type ViewMode = 'providers' | 'accounts' | 'account-detail'

export function Providers() {
  const { t } = useTranslation()
  const { toast } = useToast()
  const store = useProvidersStore()
  const hasLoadedRef = useRef(false)
  
  const [searchParams, setSearchParams] = useSearchParams()
  const providerParam = searchParams.get('provider')
  const accountParam = searchParams.get('account')

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (providerParam && accountParam) return 'account-detail'
    if (providerParam || useProvidersStore.getState().selectedProviderId) return 'accounts'
    return 'providers'
  })
  const [searchQuery, setSearchQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<FilterType>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isValidatingAllAccounts, setIsValidatingAllAccounts] = useState(false)
  const [validatingProviderId, setValidatingProviderId] = useState<string | null>(null)
  const [reLoggingInAccountId, setReLoggingInAccountId] = useState<string | null>(null)
  
  const [showAddProviderDialog, setShowAddProviderDialog] = useState(false)
  const [showCustomProviderForm, setShowCustomProviderForm] = useState(false)
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null)
  
  const [showAddAccountDialog, setShowAddAccountDialog] = useState(false)
  const [addAccountInitialTab, setAddAccountInitialTab] = useState<'oauth' | 'manual' | 'curl' | undefined>(undefined)
  const [showBatchImportDialog, setShowBatchImportDialog] = useState(false)
  const [editingAccount, setEditingAccount] = useState<Account | null>(null)
  
  const [showModelEditor, setShowModelEditor] = useState(false)
  const [modelEditorProvider, setModelEditorProvider] = useState<{ id: string; name: string } | null>(null)
  
  useEffect(() => {
    if (hasLoadedRef.current) return
    hasLoadedRef.current = true
    
    const loadInitialData = async () => {
      if (!window.electronAPI?.providers?.getAll) {
        console.log('electronAPI not available')
        useProvidersStore.getState().setIsLoading(false)
        useProvidersStore.getState().setProviders([])
        useProvidersStore.getState().setBuiltinProviders([])
        useProvidersStore.getState().setAccounts([])
        return
      }
      
      try {
        useProvidersStore.getState().setIsLoading(true)
        const [providersData, builtinData, accountsData] = await Promise.all([
          window.electronAPI.providers.getAll(),
          window.electronAPI.providers.getBuiltin(),
          window.electronAPI.accounts.getAll(),
        ])
        
        useProvidersStore.getState().setProviders(providersData)
        useProvidersStore.getState().setBuiltinProviders(builtinData)
        useProvidersStore.getState().setAccounts(accountsData)
        
        const existingStatuses = useProvidersStore.getState().providerStatuses
        const statusMap: Record<string, ProviderStatus> = { ...existingStatuses }
        const countMap: Record<string, { total: number; active: number }> = {}
        
        for (const provider of providersData) {
          if (provider.status) {
            statusMap[provider.id] = provider.status
          } else if (!statusMap[provider.id]) {
            statusMap[provider.id] = 'unknown'
          }
          const providerAccounts = accountsData.filter(a => a.providerId === provider.id)
          countMap[provider.id] = {
            total: providerAccounts.length,
            active: providerAccounts.filter(a => a.status === 'active').length,
          }
        }
        
        useProvidersStore.getState().setProviderStatuses(statusMap)
        useProvidersStore.getState().setAccountCounts(countMap)
      } catch (error) {
        console.error('Failed to load providers:', error)
      } finally {
        useProvidersStore.getState().setIsLoading(false)
      }
    }
    
    loadInitialData()
  }, [])

  useEffect(() => {
    if (providerParam) {
      const currentState = useProvidersStore.getState()
      if (currentState.selectedProviderId !== providerParam) {
        currentState.setSelectedProviderId(providerParam)
      }
      if (accountParam) {
        if (currentState.selectedAccountId !== accountParam) {
          currentState.setSelectedAccountId(accountParam)
        }
        setViewMode('account-detail')
      } else {
        setViewMode('accounts')
      }
    }
  }, [providerParam, accountParam])

  const syncAccountCounts = (accountsData: Account[], providersData?: Provider[]) => {
    const targetProviders = providersData || useProvidersStore.getState().providers
    const countMap: Record<string, { total: number; active: number }> = {}
    for (const provider of targetProviders) {
      const pAccounts = accountsData.filter(a => a.providerId === provider.id)
      countMap[provider.id] = {
        total: pAccounts.length,
        active: pAccounts.filter(a => a.status === 'active').length,
      }
    }
    useProvidersStore.getState().setAccountCounts(countMap)
  }

  const filteredProviders = store.providers.filter((provider) => {
    const matchesSearch = 
      provider.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      provider.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      provider.supportedModels?.some(model => 
        model.toLowerCase().includes(searchQuery.toLowerCase())
      )

    if (!matchesSearch) return false

    switch (typeFilter) {
      case 'builtin':
        if (provider.type !== 'builtin') return false
        break
      case 'custom':
        if (provider.type !== 'custom') return false
        break
      case 'enabled':
        if (!provider.enabled) return false
        break
      case 'disabled':
        if (provider.enabled) return false
        break
    }

    if (statusFilter !== 'all') {
      if (store.providerStatuses[provider.id] !== statusFilter) return false
    }

    return true
  })

  const handleUpdateAutoModel = async (
    id: string,
    updates: { autoModelEnabled?: boolean; autoModelIndex?: number }
  ) => {
    try {
      const updated = await window.electronAPI.providers.update(id, updates)
      if (updated) {
        store.updateProvider(id, updates)
      }
    } catch (error) {
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      })
    }
  }

  const handleToggleProvider = async (id: string, enabled: boolean) => {
    try {
      await window.electronAPI.providers.update(id, { enabled })
      store.updateProvider(id, { enabled })
      toast({
        title: enabled ? t('providers.enabled') : t('providers.disabled'),
        description: enabled ? t('providers.providerEnabled') : t('providers.providerDisabled'),
      })
    } catch (error) {
      toast({
        title: t('providers.operationFailed'),
        description: t('providers.cannotUpdateProviderStatus'),
        variant: 'destructive',
      })
    }
  }

  const handleEditProvider = (id: string) => {
    const provider = store.providers.find(p => p.id === id)
    if (provider) {
      setEditingProvider(provider)
      setShowCustomProviderForm(true)
    }
  }

  const handleDeleteProvider = async (id: string) => {
    try {
      const success = await window.electronAPI.providers.delete(id)
      if (success) {
        store.removeProvider(id)
        toast({
          title: t('providers.deleteSuccess'),
          description: t('providers.providerDeleted'),
        })
      }
    } catch (error) {
      toast({
        title: t('providers.deleteFailed'),
        description: error instanceof Error ? error.message : t('providers.cannotDeleteProvider'),
        variant: 'destructive',
      })
    }
  }

  const handleDuplicateProvider = async (id: string) => {
    try {
      const newProvider = await window.electronAPI.providers.duplicate(id)
      store.addProvider(newProvider)
      toast({
        title: t('providers.duplicateSuccess'),
        description: t('providers.providerDuplicated'),
      })
    } catch (error) {
      toast({
        title: t('providers.duplicateFailed'),
        description: t('providers.cannotDuplicateProvider'),
        variant: 'destructive',
      })
    }
  }

  const handleCheckProviderStatus = async (id: string) => {
    try {
      const result = await window.electronAPI.providers.checkStatus(id)
      store.updateProviderStatus(id, result.status)
      toast({
        title: result.status === 'online' ? t('providers.providerOnline') : t('providers.providerOffline'),
        description: result.error || `${t('providers.latency')}: ${result.latency}ms`,
        variant: result.status === 'online' ? 'default' : 'destructive',
      })
    } catch (error) {
      toast({
        title: t('providers.checkFailed'),
        description: t('providers.cannotCheckProviderStatus'),
        variant: 'destructive',
      })
    }
  }

  const handleCheckAllStatus = async () => {
    setIsRefreshing(true)
    try {
      const statuses = await window.electronAPI.providers.checkAllStatus()
      const newStatusMap: Record<string, ProviderStatus> = {}
      for (const [id, result] of Object.entries(statuses)) {
        newStatusMap[id] = result.status
      }
      store.setProviderStatuses(newStatusMap)
      toast({
        title: t('providers.statusRefreshed'),
        description: `${t('providers.onlineCount')}: ${Object.values(newStatusMap).filter(s => s === 'online').length} / ${store.providers.length}`,
      })
    } catch (error) {
      toast({
        title: t('providers.refreshFailed'),
        description: t('providers.cannotRefreshProviderStatus'),
        variant: 'destructive',
      })
    } finally {
      setIsRefreshing(false)
    }
  }

  const handleUpdateModels = async (providerId: string) => {
    try {
      toast({
        title: t('providers.updatingModels'),
        description: t('providers.updatingModels'),
      })
      
      const result = await window.electronAPI.providers.updateModels?.(providerId)
      
      if (result?.success) {
        const providers = await window.electronAPI.providers.getAll()
        useProvidersStore.getState().setProviders(providers)
        toast({
          title: t('providers.modelsUpdated'),
          description: t('providers.modelsUpdatedDesc'),
        })
      } else {
        toast({
          title: t('providers.updateModelsFailed'),
          description: result?.error || t('common.error'),
          variant: 'destructive',
        })
      }
    } catch (error) {
      toast({
        title: t('providers.updateModelsFailed'),
        description: t('common.error'),
        variant: 'destructive',
      })
    }
  }

  const handleManageModels = (providerId: string) => {
    const provider = store.providers.find(p => p.id === providerId)
    if (provider) {
      setModelEditorProvider({ id: provider.id, name: provider.name })
      setShowModelEditor(true)
    }
  }

  const handleManageAccounts = (providerId: string) => {
    store.setSelectedProviderId(providerId)
    store.setSelectedAccountId(null)
    setViewMode('accounts')
    setSearchParams({ provider: providerId }, { replace: true })
  }

  const handleSelectBuiltinProvider = async (provider: BuiltinProviderConfig, credentials: Record<string, string>) => {
    let targetProvider = store.providers.find(p => p.id === provider.id)
    
    if (!targetProvider) {
      const newProvider = await window.electronAPI.providers.add({
        id: provider.id,
        name: provider.name,
        type: 'builtin',
        authType: provider.authType,
        apiEndpoint: provider.apiEndpoint,
        headers: provider.headers,
        description: provider.description,
        supportedModels: provider.supportedModels,
        credentialFields: provider.credentialFields,
      })
      store.addProvider(newProvider)
      targetProvider = newProvider
    }
    
    if (credentials && Object.keys(credentials).length > 0) {
      const account = await window.electronAPI.accounts.add({
        providerId: targetProvider.id,
        name: `${provider.name} ${t('providers.accounts')}`,
        credentials: credentials,
      })
      store.addAccount(account)
      
      const providerAccounts = store.getAccountsByProvider(targetProvider.id)
      store.updateAccountCount(targetProvider.id, providerAccounts.length, providerAccounts.filter(a => a.status === 'active').length)
    }
    
    setShowAddProviderDialog(false)
    toast({
      title: t('providers.addSuccess'),
      description: `${provider.name} ${t('providers.accounts')} ${t('providers.accountAdded')}`,
    })
  }

  const handleCreateCustomProvider = () => {
    setShowAddProviderDialog(false)
    setShowCustomProviderForm(true)
  }

  const handleCustomProviderFormSubmit = async (data: CustomProviderFormData) => {
    try {
      if (editingProvider) {
        const updated = await window.electronAPI.providers.update(editingProvider.id, {
          name: data.name,
          authType: data.authType,
          apiEndpoint: data.apiEndpoint,
          headers: data.headers,
          description: data.description,
          supportedModels: data.supportedModels,
        })
        if (updated) {
          store.updateProvider(editingProvider.id, updated)
          toast({
            title: t('providers.updateSuccess'),
            description: t('providers.providerConfigUpdated'),
          })
        }
      } else {
        const newProvider = await window.electronAPI.providers.add({
          name: data.name,
          authType: data.authType,
          apiEndpoint: data.apiEndpoint,
          headers: data.headers,
          description: data.description,
          supportedModels: data.supportedModels,
          credentialFields: data.credentialFields,
        })
        store.addProvider(newProvider)
        toast({
          title: t('providers.createSuccess'),
          description: t('providers.customProviderCreated'),
        })
      }
      setShowCustomProviderForm(false)
      setEditingProvider(null)
    } catch (error) {
      toast({
        title: editingProvider ? t('providers.updateFailed') : t('providers.createFailed'),
        description: error instanceof Error ? error.message : t('providers.operationFailed'),
        variant: 'destructive',
      })
    }
  }

  const handleAddAccount = async (data: {
    name: string
    email?: string
    credentials: Record<string, string>
    dailyLimit?: number
  }) => {
    const targetProviderId = store.selectedProviderId || providerParam
    if (!targetProviderId) return
    
    try {
      const account = await window.electronAPI.accounts.add({
        providerId: targetProviderId,
        name: data.name,
        email: data.email,
        credentials: data.credentials,
        dailyLimit: data.dailyLimit,
      })
      store.addAccount(account)
      
      const updatedProviderAccounts = store.getAccountsByProvider(targetProviderId)
      store.updateAccountCount(
        targetProviderId,
        updatedProviderAccounts.length,
        updatedProviderAccounts.filter(a => a.status === 'active').length
      )
      
      // Explicitly stay on this provider's Accounts list after adding an account
      store.setSelectedProviderId(targetProviderId)
      setViewMode('accounts')
      setSearchParams({ provider: targetProviderId }, { replace: true })
      setShowAddAccountDialog(false)
      toast({
        title: t('providers.addSuccess'),
        description: t('providers.accountAdded'),
      })
    } catch (error) {
      toast({
        title: t('providers.addFailed'),
        description: error instanceof Error ? error.message : t('providers.cannotAddAccount'),
        variant: 'destructive',
      })
    }
  }

  const handleUpdateAccount = async (id: string, updates: Partial<Account>) => {
    try {
      const account = store.getAccountById(id)
      if (!account) return
      
      const updated = await window.electronAPI.accounts.update(id, updates)
      if (updated) {
        store.updateAccount(id, updates)
        
        if (store.selectedProviderId) {
          const providerAccounts = store.getAccountsByProvider(store.selectedProviderId)
          store.updateAccountCount(
            store.selectedProviderId,
            providerAccounts.length,
            providerAccounts.filter(a => a.status === 'active').length
          )
        }
        
        toast({
          title: t('providers.updateSuccess'),
          description: t('providers.accountUpdated'),
        })
      }
    } catch (error) {
      toast({
        title: t('providers.updateFailed'),
        description: error instanceof Error ? error.message : t('providers.operationFailed'),
        variant: 'destructive',
      })
    }
  }

  const handleDeleteAccount = async (id: string) => {
    try {
      const success = await window.electronAPI.accounts.delete(id)
      if (success) {
        const account = store.getAccountById(id)
        store.removeAccount(id)
        
        if (account && store.selectedProviderId) {
          const providerAccounts = store.getAccountsByProvider(store.selectedProviderId)
          store.updateAccountCount(
            store.selectedProviderId,
            providerAccounts.length,
            providerAccounts.filter(a => a.status === 'active').length
          )
        }
        
        toast({
          title: t('providers.deleteSuccess'),
          description: t('providers.accountDeleted'),
        })
      }
    } catch (error) {
      toast({
        title: t('providers.deleteFailed'),
        description: error instanceof Error ? error.message : t('providers.operationFailed'),
        variant: 'destructive',
      })
    }
  }

  const handleValidateAccount = async (id: string) => {
    try {
      const isValid = await window.electronAPI.accounts.validate(id)
      if (isValid) {
        store.updateAccount(id, { status: 'active', errorMessage: undefined })
        
        if (store.selectedProviderId) {
          const providerAccounts = store.getAccountsByProvider(store.selectedProviderId)
          store.updateAccountCount(
            store.selectedProviderId,
            providerAccounts.length,
            providerAccounts.filter(a => a.status === 'active').length
          )
        }
        
        toast({
          title: t('providers.validateSuccess'),
          description: t('providers.credentialsValid'),
        })
      } else {
        store.updateAccount(id, { status: 'error', errorMessage: t('providers.validateFailed') })
        
        if (store.selectedProviderId) {
          const providerAccounts = store.getAccountsByProvider(store.selectedProviderId)
          store.updateAccountCount(
            store.selectedProviderId,
            providerAccounts.length,
            providerAccounts.filter(a => a.status === 'active').length
          )
        }
        
        toast({
          title: t('providers.validateFailed'),
          description: t('providers.credentialsInvalid'),
          variant: 'destructive',
        })
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t('providers.operationFailed')
      store.updateAccount(id, { status: 'error', errorMessage })
      
      if (store.selectedProviderId) {
        const providerAccounts = store.getAccountsByProvider(store.selectedProviderId)
        store.updateAccountCount(
          store.selectedProviderId,
          providerAccounts.length,
          providerAccounts.filter(a => a.status === 'active').length
        )
      }
      
      toast({
        title: t('providers.validateFailed'),
        description: errorMessage,
        variant: 'destructive',
      })
    }
  }

  const handleValidateAllAccounts = async () => {
    if (isValidatingAllAccounts) return
    setIsValidatingAllAccounts(true)
    try {
      const result = await window.electronAPI.accounts.validateAll()
      const refreshedAccounts = await window.electronAPI.accounts.getAll()
      useProvidersStore.getState().setAccounts(refreshedAccounts)
      syncAccountCounts(refreshedAccounts)

      if (result.total === 0) {
        toast({
          title: t('providers.batchValidateComplete'),
          description: t('providers.noAccountsToValidate'),
        })
      } else {
        toast({
          title: t('providers.batchValidateComplete'),
          description: t('providers.batchValidateSummary', {
            valid: result.valid,
            invalid: result.invalid,
            total: result.total,
          }),
          variant: result.invalid > 0 ? 'destructive' : 'default',
        })
      }
    } catch (error) {
      toast({
        title: t('providers.validateFailed'),
        description: error instanceof Error ? error.message : t('providers.operationFailed'),
        variant: 'destructive',
      })
    } finally {
      setIsValidatingAllAccounts(false)
    }
  }

  const handleValidateProviderAccounts = async (providerId: string) => {
    if (validatingProviderId || isValidatingAllAccounts) return
    setValidatingProviderId(providerId)
    try {
      const result = await window.electronAPI.accounts.validateAll(providerId)
      const refreshedAccounts = await window.electronAPI.accounts.getAll()
      useProvidersStore.getState().setAccounts(refreshedAccounts)
      syncAccountCounts(refreshedAccounts)

      if (result.total === 0) {
        toast({
          title: t('providers.batchValidateComplete'),
          description: t('providers.noAccountsToValidate'),
        })
      } else {
        toast({
          title: t('providers.batchValidateComplete'),
          description: t('providers.batchValidateSummary', {
            valid: result.valid,
            invalid: result.invalid,
            total: result.total,
          }),
          variant: result.invalid > 0 ? 'destructive' : 'default',
        })
      }
    } catch (error) {
      toast({
        title: t('providers.validateFailed'),
        description: error instanceof Error ? error.message : t('providers.operationFailed'),
        variant: 'destructive',
      })
    } finally {
      setValidatingProviderId(null)
    }
  }

  const handleReOAuthLogin = async (account: Account) => {
    if (reLoggingInAccountId) return

    if (window.electronAPI?.isWeb) {
      const fullAccount = await window.electronAPI.accounts.getById(account.id, true)
      setEditingAccount(fullAccount || account)
      setAddAccountInitialTab('oauth')
      if (viewMode === 'account-detail') {
        setViewMode('accounts')
        setSearchParams({ provider: account.providerId }, { replace: true })
      }
      setShowAddAccountDialog(true)
      return
    }

    setReLoggingInAccountId(account.id)
    try {
      const result = await window.electronAPI.oauth.startInAppLogin(
        account.providerId,
        account.providerId as ProviderVendor
      )

      if (result?.success && result.credentials) {
        const mappedCredentials = mapOAuthCredentials(account.providerId, result.credentials)
        const updated = await window.electronAPI.accounts.update(account.id, {
          credentials: mappedCredentials,
          status: 'active',
          errorMessage: undefined,
        })
        if (updated) {
          store.updateAccount(account.id, {
            credentials: mappedCredentials,
            status: 'active',
            errorMessage: undefined,
            updatedAt: updated.updatedAt,
          })
          const updatedProviderAccounts = useProvidersStore
            .getState()
            .getAccountsByProvider(account.providerId)
          store.updateAccountCount(
            account.providerId,
            updatedProviderAccounts.length,
            updatedProviderAccounts.filter(a => a.status === 'active').length
          )
          toast({
            title: t('providers.loginSuccess'),
            description: t('providers.reOAuthSuccess'),
          })
        }
      } else {
        const errorMsg = result?.error || ''
        const translatedError = errorMsg === 'Login window was closed'
          ? t('providers.loginWindowClosed')
          : errorMsg === 'A login window is already open'
            ? t('providers.loginWindowAlreadyOpen')
            : errorMsg.includes('Guest account')
              ? t('providers.guestAccountNotAllowed')
              : errorMsg || t('providers.reOAuthFailed')
        toast({
          title: t('providers.reOAuthFailed'),
          description: translatedError,
          variant: 'destructive',
        })
      }
    } catch (error) {
      toast({
        title: t('providers.reOAuthFailed'),
        description: error instanceof Error ? error.message : t('providers.operationFailed'),
        variant: 'destructive',
      })
    } finally {
      setReLoggingInAccountId(null)
    }
  }

  const handleValidateToken = async (providerId: string, credentials: Record<string, string>) => {
    return await window.electronAPI.accounts.validateToken(providerId, credentials)
  }

  const handleViewAccountDetail = (account: Account) => {
    store.setSelectedAccountId(account.id)
    setViewMode('account-detail')
    const targetProviderId = store.selectedProviderId || account.providerId
    setSearchParams({ provider: targetProviderId, account: account.id }, { replace: true })
  }

  const handleBackToProviders = () => {
    setViewMode('providers')
    store.setSelectedProviderId(null)
    store.setSelectedAccountId(null)
    setSearchParams({}, { replace: true })
  }

  const handleBackToAccounts = () => {
    setViewMode('accounts')
    store.setSelectedAccountId(null)
    const targetProviderId = store.selectedProviderId || providerParam
    if (targetProviderId) {
      setSearchParams({ provider: targetProviderId }, { replace: true })
    }
  }

  const stats = {
    total: store.providers.length,
    builtin: store.providers.filter(p => p.type === 'builtin').length,
    custom: store.providers.filter(p => p.type === 'custom').length,
    enabled: store.providers.filter(p => p.enabled).length,
    online: Object.values(store.providerStatuses).filter(s => s === 'online').length,
  }

  if (store.isLoading) {
    return (
      <div className="flex items-center justify-center h-[50vh]">
        <div className="text-muted-foreground">{t('providers.loading')}</div>
      </div>
    )
  }

  const selectedProvider = store.selectedProviderId 
    ? store.getProviderById(store.selectedProviderId) 
    : null

  const selectedAccount = store.selectedAccountId 
    ? store.getAccountById(store.selectedAccountId) 
    : null

  const providerAccounts = store.selectedProviderId 
    ? store.getAccountsByProvider(store.selectedProviderId) 
    : []

  if (viewMode === 'account-detail' && selectedAccount && selectedProvider) {
    return (
      <div className="space-y-6">
        <AccountDetail
          account={selectedAccount}
          provider={selectedProvider}
          supportsOAuth={isOAuthSupportedProvider(selectedProvider.id)}
          isReLoggingIn={reLoggingInAccountId === selectedAccount.id}
          onBack={handleBackToAccounts}
          onEdit={async () => {
            const fullAccount = await window.electronAPI.accounts.getById(selectedAccount.id, true)
            setEditingAccount(fullAccount || selectedAccount)
            setAddAccountInitialTab('manual')
            setViewMode('accounts')
            setSearchParams({ provider: selectedProvider.id }, { replace: true })
            setShowAddAccountDialog(true)
          }}
          onDelete={() => handleDeleteAccount(selectedAccount.id)}
          onValidate={() => handleValidateAccount(selectedAccount.id)}
          onReOAuthLogin={() => handleReOAuthLogin(selectedAccount)}
        />
      </div>
    )
  }

  if (viewMode === 'accounts' && selectedProvider) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={handleBackToProviders}
            className="flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-5 w-5" />
            <span>{t('providers.backToProviderList')}</span>
          </button>
        </div>

        <div>
          <h2 className="text-2xl font-bold tracking-tight">
            {selectedProvider.name} - {t('providers.accountManagement')}
          </h2>
          <p className="text-muted-foreground">
            {t('providers.manageAllAccounts')}
          </p>
        </div>

        <AccountList
          accounts={providerAccounts}
          providerId={selectedProvider.id}
          supportsOAuth={isOAuthSupportedProvider(selectedProvider.id)}
          onAddAccount={() => {
            setEditingAccount(null)
            setAddAccountInitialTab(undefined)
            setShowAddAccountDialog(true)
          }}
          onBatchImport={() => setShowBatchImportDialog(true)}
          onValidateAll={() => handleValidateProviderAccounts(selectedProvider.id)}
          isValidatingAll={validatingProviderId === selectedProvider.id || isValidatingAllAccounts}
          onReOAuthLogin={handleReOAuthLogin}
          reLoggingInId={reLoggingInAccountId}
          onClearInvalid={async () => {
            try {
              const res = await window.electronAPI.accounts.clearInvalid({
                providerId: selectedProvider.id,
                mode: 'delete',
              })
              for (const id of res.affectedIds) {
                store.removeAccount(id)
              }
              const refreshed = await window.electronAPI.accounts.getAll()
              store.setAccounts(refreshed)
              syncAccountCounts(refreshed)
              toast({
                title: t('common.success'),
                description: t('providers.clearInvalidSuccess', { count: res.affectedCount }),
              })
            } catch (error) {
              toast({
                title: t('common.error'),
                description: error instanceof Error ? error.message : String(error),
                variant: 'destructive',
              })
            }
          }}
          onEditAccount={async (account) => {
            const fullAccount = await window.electronAPI.accounts.getById(account.id, true)
            setEditingAccount(fullAccount || account)
            setAddAccountInitialTab('manual')
            setShowAddAccountDialog(true)
          }}
          onDeleteAccount={handleDeleteAccount}
          onValidateAccount={handleValidateAccount}
          onViewDetail={handleViewAccountDetail}
        />

        <AddAccountDialog
          open={showAddAccountDialog}
          onOpenChange={(open) => {
            setShowAddAccountDialog(open)
            if (!open) {
              setEditingAccount(null)
              setAddAccountInitialTab(undefined)
            }
          }}
          provider={selectedProvider}
          onAddAccount={handleAddAccount}
          onValidateToken={handleValidateToken}
          editingAccount={editingAccount}
          onUpdateAccount={handleUpdateAccount}
          initialTab={addAccountInitialTab}
        />

        <BatchImportDialog
          open={showBatchImportDialog}
          onOpenChange={setShowBatchImportDialog}
          provider={selectedProvider}
          onImported={async (importedAccounts) => {
            for (const acc of importedAccounts) {
              store.addAccount(acc)
            }
            const refreshed = await window.electronAPI.accounts.getAll()
            store.setAccounts(refreshed)
            syncAccountCounts(refreshed)
          }}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{t('providers.title')}</h2>
          <p className="text-muted-foreground">{t('providers.subtitle')}</p>
        </div>
      </div>

      <ProviderFilter
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        typeFilter={typeFilter}
        onTypeFilterChange={setTypeFilter}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        onRefresh={handleCheckAllStatus}
        onAddProvider={() => setShowAddProviderDialog(true)}
        isRefreshing={isRefreshing}
        onValidateAllAccounts={handleValidateAllAccounts}
        isValidatingAllAccounts={isValidatingAllAccounts}
        totalAccountsCount={store.accounts.length}
        stats={stats}
      />

      {filteredProviders.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
          <Server className="h-12 w-12 mb-4 opacity-50" />
          <p className="text-lg font-medium">{t('providers.noProvidersFound')}</p>
          <p className="text-sm">
            {searchQuery || typeFilter !== 'all' || statusFilter !== 'all'
              ? t('providers.tryAdjustingFilters')
              : t('providers.clickToAddProvider')}
          </p>
        </div>
      ) : (
        <ScrollArea className="h-[calc(100vh-280px)]">
          <div className="grid gap-4 pr-4">
            {filteredProviders.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                status={store.providerStatuses[provider.id]}
                accountCount={store.accountCounts[provider.id]?.total || 0}
                activeAccountCount={store.accountCounts[provider.id]?.active || 0}
                onToggle={handleToggleProvider}
                onEdit={handleEditProvider}
                onDelete={handleDeleteProvider}
                onDuplicate={handleDuplicateProvider}
                onCheckStatus={handleCheckProviderStatus}
                onValidateAccounts={handleValidateProviderAccounts}
                isValidatingAccounts={validatingProviderId === provider.id || isValidatingAllAccounts}
                onManageAccounts={handleManageAccounts}
                onUpdateModels={handleUpdateModels}
                onManageModels={handleManageModels}
                onUpdateAutoModel={handleUpdateAutoModel}
              />
            ))}
          </div>
        </ScrollArea>
      )}

      <AddProviderDialog
        open={showAddProviderDialog}
        onOpenChange={setShowAddProviderDialog}
        builtinProviders={store.builtinProviders}
        onSelectBuiltin={handleSelectBuiltinProvider}
        onCreateCustom={handleCreateCustomProvider}
        onValidateToken={handleValidateToken}
      />

      <CustomProviderForm
        open={showCustomProviderForm}
        onOpenChange={(open) => {
          setShowCustomProviderForm(open)
          if (!open) setEditingProvider(null)
        }}
        onSubmit={handleCustomProviderFormSubmit}
        initialData={editingProvider ? {
          name: editingProvider.name,
          authType: editingProvider.authType,
          apiEndpoint: editingProvider.apiEndpoint,
          headers: editingProvider.headers,
          description: editingProvider.description || '',
          supportedModels: editingProvider.supportedModels || [],
        } : undefined}
      />

      {modelEditorProvider && (
        <ModelEditor
          open={showModelEditor}
          onOpenChange={(open) => {
            setShowModelEditor(open)
            if (!open) setModelEditorProvider(null)
          }}
          providerId={modelEditorProvider.id}
          providerName={modelEditorProvider.name}
        />
      )}
    </div>
  )
}

export default Providers
