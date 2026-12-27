/**
 * Account List Component
 * Displays all accounts under a provider with status and actions
 */

import { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuSeparator, 
  DropdownMenuTrigger 
} from '@/components/ui/dropdown-menu'
import { 
  MoreVertical, 
  Edit, 
  Trash2, 
  Check, 
  X, 
  Clock,
  User,
  RefreshCw,
  AlertCircle,
  Activity,
  Plus,
  Trash,
  CalendarCheck,
  Upload,
  Timer,
  LogIn,
  Loader2,
  ShieldCheck
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { Account, AccountStatus } from '@/types/electron'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'

interface AccountListProps {
  accounts: Account[]
  providerId: string
  supportsOAuth?: boolean
  onAddAccount: () => void
  onBatchImport?: () => void
  onClearInvalid?: () => Promise<void>
  onValidateAll?: () => Promise<void>
  isValidatingAll?: boolean
  onReOAuthLogin?: (account: Account) => Promise<void>
  reLoggingInId?: string | null
  onEditAccount: (account: Account) => void
  onDeleteAccount: (id: string) => void
  onValidateAccount: (id: string) => void
  onViewDetail: (account: Account) => void
}

export function AccountList({
  accounts,
  providerId,
  supportsOAuth = false,
  onAddAccount,
  onBatchImport,
  onClearInvalid,
  onValidateAll,
  isValidatingAll = false,
  onReOAuthLogin,
  reLoggingInId = null,
  onEditAccount,
  onDeleteAccount,
  onValidateAccount,
  onViewDetail,
}: AccountListProps) {
  const { t, i18n } = useTranslation()
  const { toast } = useToast()
  const [validatingIds, setValidatingIds] = useState<Set<string>>(new Set())
  const [clearingChatsId, setClearingChatsId] = useState<string | null>(null)
  const [checkingInId, setCheckingInId] = useState<string | null>(null)
  const [showClearChatsDialog, setShowClearChatsDialog] = useState(false)
  const [selectedAccountForClear, setSelectedAccountForClear] = useState<Account | null>(null)
  const [accountToDelete, setAccountToDelete] = useState<Account | null>(null)
  const [showClearInvalidDialog, setShowClearInvalidDialog] = useState(false)

  const statusConfig: Record<AccountStatus, { 
    labelKey: string
    color: string
    bgColor: string
    icon: typeof Check
  }> = {
    active: {
      labelKey: 'providers.active',
      color: 'text-green-600 dark:text-green-400',
      bgColor: 'bg-green-100 dark:bg-green-950/40',
      icon: Check,
    },
    inactive: {
      labelKey: 'providers.inactive',
      color: 'text-gray-600 dark:text-gray-400',
      bgColor: 'bg-gray-100 dark:bg-gray-800/60',
      icon: Clock,
    },
    expired: {
      labelKey: 'providers.expired',
      color: 'text-orange-600 dark:text-orange-400',
      bgColor: 'bg-orange-100 dark:bg-orange-950/40',
      icon: AlertCircle,
    },
    error: {
      labelKey: 'common.error',
      color: 'text-red-600 dark:text-red-400',
      bgColor: 'bg-red-100 dark:bg-red-950/40',
      icon: X,
    },
  }

  const handleValidate = async (id: string) => {
    setValidatingIds(prev => new Set(prev).add(id))
    try {
      await onValidateAccount(id)
    } finally {
      setValidatingIds(prev => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  const checkinSupportedProviders = new Set(['minimax', 'workbuddy', 'trae', 'qoder', 'quwork', 'doubao', 'modelscope', 'longcat'])

  const handleCheckinAccount = async (account: Account) => {
    setCheckingInId(account.id)
    try {
      const result = await window.electronAPI?.checkin?.runAccount(account.id)
      if (result && 'status' in result && (result.status === 'failed' || result.status === 'error')) {
        toast({
          title: t('common.error'),
          description: result.message || t('providers.operationFailed'),
          variant: 'destructive',
        })
      } else {
        toast({
          title: t('common.success'),
          description: result?.message || t('settings.checkin.checkinAccount'),
        })
      }
      await Promise.resolve(onValidateAccount(account.id)).catch(() => undefined)
    } catch (error) {
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('providers.operationFailed'),
        variant: 'destructive',
      })
    } finally {
      setCheckingInId(null)
    }
  }

  const handleClearChats = (account: Account) => {
    setSelectedAccountForClear(account)
    setShowClearChatsDialog(true)
  }

  const confirmClearChats = async () => {
    if (!selectedAccountForClear) return
    
    setClearingChatsId(selectedAccountForClear.id)
    try {
      const result = await window.electronAPI.accounts.clearChats(selectedAccountForClear.id)
      if (result.success) {
        toast({
          title: t('common.success'),
          description: t('providers.clearChatsSuccess'),
        })
      } else {
        toast({
          title: t('common.error'),
          description: result.error || t('providers.clearChatsFailed'),
          variant: 'destructive',
        })
      }
    } catch (error) {
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('providers.clearChatsFailed'),
        variant: 'destructive',
      })
    } finally {
      setClearingChatsId(null)
      setShowClearChatsDialog(false)
      setSelectedAccountForClear(null)
    }
  }

  const [cooldowns, setCooldowns] = useState<Array<{
    accountId: string
    model: string
    remainingSeconds: number
  }>>([])
  const [isClearingInvalid, setIsClearingInvalid] = useState(false)

  const fetchCooldowns = useCallback(async () => {
    if (!window.electronAPI?.accounts?.getCooldowns) return
    try {
      const list = await window.electronAPI.accounts.getCooldowns()
      setCooldowns(Array.isArray(list) ? list : [])
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    void fetchCooldowns()
    const timer = setInterval(() => void fetchCooldowns(), 5000)
    return () => clearInterval(timer)
  }, [fetchCooldowns])

  const handleClearModelCooldown = async (e: React.MouseEvent, accountId: string, model: string) => {
    e.stopPropagation()
    try {
      await window.electronAPI?.accounts?.clearCooldown?.(accountId, model)
      await fetchCooldowns()
    } catch {
      // ignore
    }
  }

  const invalidCount = accounts.filter(a => a.status === 'expired' || a.status === 'error').length
  const activeCount = accounts.filter(a => a.status === 'active').length
  const totalCount = accounts.length

  const handleClearInvalidClick = () => {
    if (!onClearInvalid || invalidCount === 0) return
    setShowClearInvalidDialog(true)
  }

  const confirmClearInvalid = async () => {
    if (!onClearInvalid || invalidCount === 0) return
    setIsClearingInvalid(true)
    try {
      await onClearInvalid()
    } catch (error) {
      toast({
        title: t('common.error'),
        description: error instanceof Error ? error.message : t('providers.operationFailed'),
        variant: 'destructive',
      })
    } finally {
      setIsClearingInvalid(false)
      setShowClearInvalidDialog(false)
    }
  }

  const formatDate = (timestamp?: number) => {
    if (!timestamp) return '-'
    return new Date(timestamp).toLocaleString(i18n.language, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  const formatUsage = (account: Account) => {
    if (account.dailyLimit) {
      return `${account.todayUsed || 0} / ${account.dailyLimit}`
    }
    return account.todayUsed || 0
  }

  if (accounts.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12">
          <User className="h-12 w-12 text-muted-foreground opacity-50 mb-4" />
          <p className="text-lg font-medium text-muted-foreground">{t('common.noData')}</p>
          <p className="text-sm text-muted-foreground mb-4">
            {t('providers.clickToAddAccount')}
          </p>
          <div className="flex items-center gap-2">
            {onBatchImport && (
              <Button variant="outline" onClick={onBatchImport}>
                <Upload className="mr-2 h-4 w-4" />
                {t('providers.batchImport')}
              </Button>
            )}
            <Button onClick={onAddAccount}>
              <Plus className="mr-2 h-4 w-4" />
              {t('providers.addAccount')}
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>{t('providers.total')}: {totalCount}</span>
          <span>•</span>
          <span className="text-green-600">{activeCount} {t('providers.onlineCount')}</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {onValidateAll && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void onValidateAll()}
              disabled={isValidatingAll || accounts.length === 0}
            >
              {isValidatingAll ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
              )}
              {isValidatingAll ? t('providers.validatingAccounts') : t('providers.validateProviderAccounts')}
            </Button>
          )}
          {onClearInvalid && invalidCount > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={handleClearInvalidClick}
              disabled={isClearingInvalid}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              {t('providers.clearInvalidAccounts')} ({invalidCount})
            </Button>
          )}
          {onBatchImport && (
            <Button size="sm" variant="outline" onClick={onBatchImport}>
              <Upload className="mr-1.5 h-3.5 w-3.5" />
              {t('providers.batchImport')}
            </Button>
          )}
          <Button size="sm" onClick={onAddAccount}>
            <Plus className="mr-2 h-4 w-4" />
            {t('providers.addAccount')}
          </Button>
        </div>
      </div>

      <ScrollArea className="h-[calc(100vh-400px)]">
        <div className="space-y-3 pr-4">
          {accounts.map((account) => {
            const config = statusConfig[account.status]
            const StatusIcon = config.icon
            const isValidating = validatingIds.has(account.id)

            return (
              <Card
                key={account.id}
                role="button"
                tabIndex={0}
                className="hover:shadow-sm transition-shadow cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onViewDetail(account)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onViewDetail(account)
                  }
                }}
              >
                <CardContent className="p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className={cn(
                        'h-10 w-10 rounded-full flex items-center justify-center',
                        config.bgColor
                      )}>
                        <User className={cn('h-5 w-5', config.color)} />
                      </div>
                      
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium truncate">{account.name}</span>
                          <Badge 
                            variant="outline" 
                            className={cn('text-xs', config.color, config.bgColor)}
                          >
                            <StatusIcon className="mr-1 h-3 w-3" />
                            {t(config.labelKey)}
                          </Badge>
                        </div>
                        
                        <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
                          {account.email && (
                            <span className="truncate">{account.email}</span>
                          )}
                          <span>{t('dashboard.totalRequests')}: {account.requestCount || 0}</span>
                          <span>{t('providers.usedToday')}: {formatUsage(account)}</span>
                          {account.lastCheckin && (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                              <CalendarCheck className="h-3 w-3" />
                              {t(`settings.checkin.status.${account.lastCheckin.status}`, {
                                defaultValue: account.lastCheckin.status,
                              })}
                              {account.lastCheckin.claimedAmount ? ` (+${account.lastCheckin.claimedAmount})` : ''}
                            </span>
                          )}
                        </div>
                        
                        {cooldowns.filter(c => c.accountId === account.id).length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {cooldowns
                              .filter(c => c.accountId === account.id)
                              .map((cd) => (
                                <Badge
                                  key={`${cd.accountId}-${cd.model}`}
                                  variant="outline"
                                  className="text-[11px] bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 cursor-pointer"
                                  title={t('providers.clearCooldownTitle')}
                                  onClick={(e) => handleClearModelCooldown(e, cd.accountId, cd.model)}
                                >
                                  <Timer className="mr-1 h-3 w-3" />
                                  {t('providers.modelCooldownBadge', {
                                    model: cd.model,
                                    seconds: cd.remainingSeconds,
                                  })}
                                </Badge>
                              ))}
                          </div>
                        )}

                        {account.status === 'error' && account.errorMessage && (
                          <p className="text-xs text-red-500 mt-1 truncate">
                            {account.errorMessage}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {supportsOAuth && onReOAuthLogin && (account.status === 'expired' || account.status === 'error') && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs border-orange-300 text-orange-700 hover:bg-orange-50 dark:border-orange-800 dark:text-orange-300 dark:hover:bg-orange-950/40"
                          onClick={(e) => {
                            e.stopPropagation()
                            void onReOAuthLogin(account)
                          }}
                          disabled={reLoggingInId === account.id}
                        >
                          {reLoggingInId === account.id ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <LogIn className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          {reLoggingInId === account.id ? t('providers.reLoggingIn') : t('providers.reLoginShort')}
                        </Button>
                      )}
                      <div className="text-right text-xs text-muted-foreground">
                        <div>{t('providers.lastCheck')}</div>
                        <div>{formatDate(account.lastUsed)}</div>
                      </div>
                      
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button 
                            variant="ghost" 
                            size="icon"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem 
                            onClick={(e) => {
                              e.stopPropagation()
                              onViewDetail(account)
                            }}
                          >
                            <Activity className="mr-2 h-4 w-4" />
                            {t('common.details')}
                          </DropdownMenuItem>
                          <DropdownMenuItem 
                            onClick={(e) => {
                              e.stopPropagation()
                              handleValidate(account.id)
                            }}
                            disabled={isValidating}
                          >
                            <RefreshCw className={cn(
                              'mr-2 h-4 w-4',
                              isValidating && 'animate-spin'
                            )} />
                            {isValidating ? t('oauth.validating') : t('providers.validateCredentials')}
                          </DropdownMenuItem>
                          {supportsOAuth && onReOAuthLogin && (
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation()
                                void onReOAuthLogin(account)
                              }}
                              disabled={reLoggingInId === account.id}
                            >
                              {reLoggingInId === account.id ? (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              ) : (
                                <LogIn className="mr-2 h-4 w-4" />
                              )}
                              {reLoggingInId === account.id ? t('providers.reLoggingIn') : t('providers.reOAuthLogin')}
                            </DropdownMenuItem>
                          )}
                          {checkinSupportedProviders.has(providerId) && (
                            <DropdownMenuItem
                              onClick={(e) => {
                                e.stopPropagation()
                                void handleCheckinAccount(account)
                              }}
                              disabled={checkingInId === account.id}
                            >
                              <CalendarCheck className={cn(
                                'mr-2 h-4 w-4',
                                checkingInId === account.id && 'animate-spin'
                              )} />
                              {checkingInId === account.id ? t('settings.checkin.running') : t('settings.checkin.checkinAccount')}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem 
                            onClick={(e) => {
                              e.stopPropagation()
                              onEditAccount(account)
                            }}
                          >
                            <Edit className="mr-2 h-4 w-4" />
                            {t('providers.editAccount')}
                          </DropdownMenuItem>
                          {/* Show Clear Chats for supported web providers */}
                          {(providerId === 'kimi' || providerId === 'qwen' || providerId === 'qwen-ai' || providerId === 'minimax' || providerId === 'zai' || providerId === 'perplexity' || providerId === 'deepseek' || providerId === 'glm' || providerId === 'mimo') && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem 
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleClearChats(account)
                                }}
                                disabled={clearingChatsId === account.id}
                                className="text-amber-600"
                              >
                                <Trash className="mr-2 h-4 w-4" />
                                {clearingChatsId === account.id ? t('common.loading') : t('providers.clearChats')}
                              </DropdownMenuItem>
                            </>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem 
                            onClick={(e) => {
                              e.stopPropagation()
                              setAccountToDelete(account)
                            }}
                            className="text-destructive"
                          >
                            <Trash2 className="mr-2 h-4 w-4" />
                            {t('providers.deleteAccount')}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </ScrollArea>

      {/* Delete Account Confirmation Dialog */}
      <Dialog open={!!accountToDelete} onOpenChange={(open) => { if (!open) setAccountToDelete(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('providers.deleteAccount')}</DialogTitle>
            <DialogDescription>
              {t('providers.confirmDeleteAccount')}
              {accountToDelete ? ` (${accountToDelete.name})` : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAccountToDelete(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (accountToDelete) {
                  onDeleteAccount(accountToDelete.id)
                }
                setAccountToDelete(null)
              }}
            >
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Clear Invalid Accounts Confirmation Dialog */}
      <Dialog open={showClearInvalidDialog} onOpenChange={setShowClearInvalidDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('providers.clearInvalid')}</DialogTitle>
            <DialogDescription>
              {t('providers.clearInvalidConfirm', { count: invalidCount })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowClearInvalidDialog(false)} disabled={isClearingInvalid}>
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" onClick={confirmClearInvalid} disabled={isClearingInvalid}>
              {t('common.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Clear Chats Confirmation Dialog */}
      <Dialog open={showClearChatsDialog} onOpenChange={setShowClearChatsDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('providers.clearChats')}</DialogTitle>
            <DialogDescription>
              <div className="space-y-2">
                <p>{t('providers.clearChatsConfirm')}</p>
                <p className="text-amber-600 font-medium">{t('providers.clearChatsWarning')}</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setShowClearChatsDialog(false)
              setSelectedAccountForClear(null)
            }}>
              {t('common.cancel')}
            </Button>
            <Button 
              onClick={confirmClearChats}
              className="bg-amber-600 hover:bg-amber-700"
            >
              {t('common.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default AccountList
