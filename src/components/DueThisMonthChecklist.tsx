import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ActionEmoji } from '../lib/actionEmoji'
import { showAppToast } from '../lib/appToast'
import { areAllCollapseOpen } from '../lib/collapseState'
import { formatDateLabel, formatRupiah, noteOrDefault, todayIso } from '../lib/format'
import {
  getRecurringBillDisplayParts,
  sortRecurringOccurrencesForChecklist,
  type RecurringChecklistOccurrence,
} from '../lib/recurringBillDisplay'
import {
  currentMonthCursor,
  monthCursorKey,
  monthCursorRange,
  type MonthCursor,
} from '../lib/monthCursor'
import { getStoredProfile } from '../lib/profile'
import {
  effectiveDueDay,
  isOccurrenceSkipped,
  markBillPaid,
  occurrenceLogKey,
  occurrencesInMonth,
  plannedAmountForUpcomingOccurrence,
  dueBillIdByTxIdFromLogs,
  setRecurringBillOccurrenceSkipped,
  unmarkBillPaid,
  upsertRecurringBillMonthOverride,
  hasOccurrenceLog,
  indexLogsByOccurrenceKey,
  type RecurringBill,
  type RecurringBillLog,
  type RecurringBillMonthOverride,
} from '../lib/recurringBillsApi'
import { createTransaction, deleteTransaction } from '../lib/transactionsApi'
import {
  resolveExpenseFromBucketId,
  sinkingLinkedCategoryIds,
} from '../lib/bucketsApi'
import {
  efLoanConfirmMessage,
  evaluateExpenseEfLoan,
  evaluateSinkingFundEfLoan,
  resolveMonthWritePolicy,
} from '../lib/budgetSaveGate'
import { useBuckets } from '../hooks/useBuckets'
import { useCategories } from '../hooks/useCategories'
import { useFreeGuiltyProgress } from '../hooks/useFreeGuiltyProgress'
import { usePyfSettings } from '../hooks/usePyfSettings'
import { useTransactions } from '../hooks/useTransactions'
import {
  isPyfAutoAmountTransfer,
  resolveEstimateAmount,
  sumMonthRegularIncome,
} from '../lib/moneyPlan'
import { isBlankSearch, matchesRecurringBillSearch } from '../lib/listSearch'
import { PlanTitle } from '../lib/planSections'
import { estimatePlanTag } from '../lib/freeWants'
import type { EfLoanSource, NewTransactionInput } from '../lib/types'
import { ConfirmDialog } from './ConfirmDialog'
import { GroupedListFrame } from './GroupedListFrame'
import { CollapsibleDayGroup } from './CollapsibleDayGroup'
import { RecurringBillRowContent } from './RecurringBillRowContent'
import { RecurringMonthOverrideSheet } from './RecurringMonthOverrideSheet'
import { SearchField } from './SearchField'
import { SwipeDeleteRow } from './SwipeDeleteRow'

const EMPTY_OVERRIDE_BY_BILL_ID = new Map<string, RecurringBillMonthOverride>()
const EMPTY_LOG_BY_OCCURRENCE = new Map<string, RecurringBillLog>()
const EMPTY_SKIPPED_OCCURRENCE_KEYS = new Set<string>()

type ChecklistStatus = 'due' | 'unchecked' | 'checked' | 'skipped'

/** plan = upcoming + skipped; dueInbox = due/overdue only (Transactions). */
export type RecurringChecklistVariant = 'plan' | 'dueInbox'

interface DueThisMonthChecklistProps {
  cursor: MonthCursor
  bills: RecurringBill[]
  /** Preferred: one log entry per bill occurrence date. */
  logByOccurrenceKey?: Map<string, RecurringBillLog>
  /** @deprecated Prefer logByOccurrenceKey. */
  logByBillId?: Map<string, RecurringBillLog>
  overrideByBillId?: Map<string, RecurringBillMonthOverride>
  /** Occurrence keys (`billId:occurredOn`) soft-skipped this month. */
  skippedOccurrenceKeys?: Set<string>
  /** Bills already checked in the calendar current month (for "X left"). */
  currentMonthDoneByBillId?: Set<string>
  loading: boolean
  available: boolean
  onChanged: () => void
  variant?: RecurringChecklistVariant
  /** Partial-match filter across name, category, amount, owner, etc. */
  searchQuery?: string
  /**
   * When set (typically Transactions dueInbox + active search), shown if the
   * filtered checklist has no rows instead of returning null.
   */
  emptySearchMessage?: string
  /**
   * When true (Plan Upcoming & Skipped), render the search field inside the
   * grouped frame, below the section legend.
   * Parent-owned search via `searchQuery` / `onSearchQueryChange` can omit this.
   */
  showSearchField?: boolean
  onSearchQueryChange?: (value: string) => void
  /**
   * Parent expand/collapse-all (Transactions outer frame). Version bump forces
   * Due section + day groups open/closed together.
   */
  expandAll?: { expanded: boolean; version: number }
  /** Fired when a Due day group is toggled (parent syncs outer chevron). */
  onDayOpenChange?: () => void
}

function dayPersistKey(status: ChecklistStatus, date: string): string {
  if (status === 'due') return `transactions:due:day:${date}`
  return `plan:recurring:${status}:day:${date}`
}

function groupOccurrencesByDate(
  items: RecurringChecklistOccurrence[],
  dateOrder: 'asc' | 'desc' = 'desc',
): Array<[string, RecurringChecklistOccurrence[]]> {
  const map = new Map<string, RecurringChecklistOccurrence[]>()
  for (const item of items) {
    const list = map.get(item.occurredOn) ?? []
    list.push(item)
    map.set(item.occurredOn, list)
  }
  return [...map.entries()].sort(([a], [b]) =>
    dateOrder === 'asc' ? (a < b ? -1 : 1) : a < b ? 1 : -1,
  )
}

function resolveLogMap(
  logByOccurrenceKey: Map<string, RecurringBillLog> | undefined,
  logByBillId: Map<string, RecurringBillLog> | undefined,
  bills: RecurringBill[],
  yearMonth: string,
  overrideByBillId: Map<string, RecurringBillMonthOverride>,
): Map<string, RecurringBillLog> {
  if (logByOccurrenceKey) {
    return indexLogsByOccurrenceKey([...logByOccurrenceKey.values()], {
      bills,
      yearMonth,
      overrideByBillId,
    })
  }
  if (!logByBillId) return EMPTY_LOG_BY_OCCURRENCE
  const logs: RecurringBillLog[] = []
  for (const bill of bills) {
    const log = logByBillId.get(bill.id)
    if (!log) continue
    logs.push(log)
  }
  return indexLogsByOccurrenceKey(logs, {
    bills,
    yearMonth,
    overrideByBillId,
  })
}

export function DueThisMonthChecklist({
  cursor,
  bills,
  logByOccurrenceKey: logByOccurrenceKeyProp,
  logByBillId,
  overrideByBillId: overrideByBillIdProp,
  skippedOccurrenceKeys: skippedOccurrenceKeysProp,
  currentMonthDoneByBillId,
  loading,
  available,
  onChanged,
  variant = 'plan',
  searchQuery: searchQueryProp,
  emptySearchMessage,
  showSearchField = false,
  onSearchQueryChange,
  expandAll,
  onDayOpenChange,
}: DueThisMonthChecklistProps) {
  const navigate = useNavigate()
  const [internalSearchQuery, setInternalSearchQuery] = useState('')
  const searchQuery = searchQueryProp ?? internalSearchQuery
  const searchActive = !isBlankSearch(searchQuery)

  function handleSearchChange(value: string) {
    if (onSearchQueryChange) onSearchQueryChange(value)
    if (searchQueryProp === undefined) setInternalSearchQuery(value)
  }
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [justCheckedKey, setJustCheckedKey] = useState<string | null>(null)
  /** Per-status expand-all for date groups inside Due / Unchecked / Checked / Skipped. */
  const [sectionDayForce, setSectionDayForce] = useState<
    Record<ChecklistStatus, { expanded: boolean; version: number }>
  >({
    due: { expanded: true, version: 0 },
    unchecked: { expanded: true, version: 0 },
    checked: { expanded: true, version: 0 },
    skipped: { expanded: true, version: 0 },
  })
  const [allExpanded, setAllExpanded] = useState(true)
  /** Bumps when a single day group toggles so section chevrons re-sync. */
  const [collapseTick, setCollapseTick] = useState(0)
  const [editingBill, setEditingBill] = useState<RecurringBill | null>(null)
  const [editingOccurredOn, setEditingOccurredOn] = useState<string | null>(null)
  const [autoFocusAmount, setAutoFocusAmount] = useState(false)
  const [checkAfterEdit, setCheckAfterEdit] = useState(false)
  const [pendingAmountConfirm, setPendingAmountConfirm] = useState<{
    bill: RecurringBill
    occurredOn: string
  } | null>(null)
  const [pendingDoneConfirm, setPendingDoneConfirm] = useState<{
    bill: RecurringBill
    occurredOn: string
  } | null>(null)
  const [pendingEfConfirm, setPendingEfConfirm] = useState<{
    bill: RecurringBill
    occurredOn: string
    draft: NewTransactionInput
    borrowAmount: number
    source: EfLoanSource
    yearMonth: string
    amountOverride?: number
  } | null>(null)
  const [savingOverride, setSavingOverride] = useState(false)
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null)
  const [pendingSkip, setPendingSkip] = useState<{
    bill: RecurringBill
    occurredOn: string
  } | null>(null)
  const [pendingRestore, setPendingRestore] = useState<{
    bill: RecurringBill
    occurredOn: string
  } | null>(null)
  const [skipping, setSkipping] = useState(false)
  const [restoring, setRestoring] = useState(false)
  /** Local check state while the server catch-up reload is in flight. */
  const [pendingDone, setPendingDone] = useState<Map<string, boolean>>(
    () => new Map(),
  )
  /** Local skip state while reload catches up (occurrence keys). */
  const [pendingSkipped, setPendingSkipped] = useState<Map<string, boolean>>(
    () => new Map(),
  )
  const yearMonth = monthCursorKey(cursor)
  const overrideByBillId = overrideByBillIdProp ?? EMPTY_OVERRIDE_BY_BILL_ID
  const skippedOccurrenceKeys =
    skippedOccurrenceKeysProp ?? EMPTY_SKIPPED_OCCURRENCE_KEYS
  const baseLogByOccurrenceKey = useMemo(
    () =>
      resolveLogMap(
        logByOccurrenceKeyProp,
        logByBillId,
        bills,
        yearMonth,
        overrideByBillId,
      ),
    [logByOccurrenceKeyProp, logByBillId, bills, yearMonth, overrideByBillId],
  )
  const dueBillIdByTxId = useMemo(
    () => dueBillIdByTxIdFromLogs(baseLogByOccurrenceKey.values()),
    [baseLogByOccurrenceKey],
  )
  const { byId } = useCategories(undefined, { includeInactive: true })
  const { buckets, movements, loading: bucketsLoading } = useBuckets()
  const bucketsById = useMemo(
    () => new Map(buckets.map((b) => [b.id, b])),
    [buckets],
  )
  const sinkingCategoryIds = useMemo(
    () => sinkingLinkedCategoryIds(buckets),
    [buckets],
  )
  const { settings: pyfSettings, loading: pyfLoading } = usePyfSettings()
  const monthRange = useMemo(() => monthCursorRange(cursor), [cursor])
  const { transactions: monthTransactions, loading: monthTxLoading } =
    useTransactions(monthRange)
  const {
    allocation,
    progress,
    categoriesById: expenseCatsById,
    bucketsById: progressBucketsById,
    buckets: progressBuckets,
  } = useFreeGuiltyProgress(yearMonth, monthTransactions)
  const monthIncome = useMemo(
    () => sumMonthRegularIncome(monthTransactions),
    [monthTransactions],
  )
  // Buckets + income + Money Plan % must be ready before PYF
  // transfer rows show note/amount — otherwise users see Main Account / stored
  // placeholder flash into the real destination + computed amount.
  const amountDepsReady =
    !bucketsLoading && !pyfLoading && !monthTxLoading
  const displayLoading = loading || !amountDepsReady
  const amountCtx = useMemo(
    () => ({
      monthIncome,
      emergencyPct: pyfSettings?.emergency_fund_pct ?? 10,
      investmentPct: pyfSettings?.investment_pct ?? 15,
      bucketsById,
    }),
    [monthIncome, pyfSettings, bucketsById],
  )

  function resolvedAmount(
    bill: RecurringBill,
    override?: RecurringBillMonthOverride | null,
  ) {
    return resolveEstimateAmount(bill, override, amountCtx)
  }

  function isAutoAmount(bill: RecurringBill) {
    return isPyfAutoAmountTransfer(bill, bucketsById)
  }

  /** Unchecked weekly dates keep the estimate; monthly can use this-month override. */
  function planAmountForOccurrence(
    bill: RecurringBill,
    override: RecurringBillMonthOverride | null | undefined,
  ) {
    if (isAutoAmount(bill)) return resolvedAmount(bill, override)
    if (bill.is_recurring && bill.interval_unit === 'week') {
      return plannedAmountForUpcomingOccurrence(bill, override)
    }
    return resolvedAmount(bill, override)
  }

  // Drop optimistic entries once props match (silent reload finished).
  useEffect(() => {
    setPendingDone((prev) => {
      if (prev.size === 0) return prev
      const next = new Map(prev)
      let changed = false
      for (const [key, done] of prev) {
        if (baseLogByOccurrenceKey.has(key) === done) {
          next.delete(key)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [baseLogByOccurrenceKey])

  useEffect(() => {
    setPendingSkipped((prev) => {
      if (prev.size === 0) return prev
      const next = new Map(prev)
      let changed = false
      for (const [key, skipped] of prev) {
        const sep = key.indexOf(':')
        if (sep < 0) continue
        const billId = key.slice(0, sep)
        const occurredOn = key.slice(sep + 1)
        const serverSkipped = isOccurrenceSkipped(
          billId,
          occurredOn,
          skippedOccurrenceKeys,
          overrideByBillId.get(billId),
          bills.find((row) => row.id === billId)?.interval_unit,
        )
        if (serverSkipped === skipped) {
          next.delete(key)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [bills, overrideByBillId, skippedOccurrenceKeys])

  const effectiveLogByOccurrenceKey = useMemo(() => {
    if (pendingDone.size === 0) return baseLogByOccurrenceKey
    const map = new Map(baseLogByOccurrenceKey)
    for (const [key, done] of pendingDone) {
      if (done) {
        if (!map.has(key)) {
          const occurredOn = key.includes(':') ? key.slice(key.indexOf(':') + 1) : key
          const billId = key.includes(':') ? key.slice(0, key.indexOf(':')) : key
          map.set(key, {
            id: `pending-${key}`,
            bill_id: billId,
            year_month: yearMonth,
            occurred_on: occurredOn,
            transaction_id: 'pending',
            completed_at: new Date().toISOString(),
          })
        }
      } else {
        map.delete(key)
      }
    }
    return map
  }, [baseLogByOccurrenceKey, pendingDone, yearMonth])

  function isSkipped(billId: string, occurredOn: string): boolean {
    const key = occurrenceLogKey(billId, occurredOn)
    if (pendingSkipped.has(key)) return pendingSkipped.get(key) === true
    const bill = bills.find((row) => row.id === billId)
    return isOccurrenceSkipped(
      billId,
      occurredOn,
      skippedOccurrenceKeys,
      overrideByBillId.get(billId),
      bill?.interval_unit,
    )
  }

  const occurrenceItems = useMemo(() => {
    const items: RecurringChecklistOccurrence[] = []
    for (const bill of bills) {
      const override = overrideByBillId.get(bill.id)
      for (const occurredOn of occurrencesInMonth(bill, yearMonth, override)) {
        items.push({
          bill,
          occurredOn,
          key: occurrenceLogKey(bill.id, occurredOn),
        })
      }
    }
    return sortRecurringOccurrencesForChecklist(
      items,
      effectiveLogByOccurrenceKey,
      byId,
      bucketsById,
    )
  }, [bills, yearMonth, overrideByBillId, effectiveLogByOccurrenceKey, byId, bucketsById])

  const filteredOccurrenceItems = useMemo(() => {
    if (!searchActive) return occurrenceItems
    return occurrenceItems.filter((item) => {
      const display = getRecurringBillDisplayParts(
        item.bill,
        byId,
        bucketsById,
      )
      const amount = hasOccurrenceLog(
        item.bill,
        item.occurredOn,
        effectiveLogByOccurrenceKey,
      )
        ? resolvedAmount(item.bill, overrideByBillId.get(item.bill.id))
        : planAmountForOccurrence(
            item.bill,
            overrideByBillId.get(item.bill.id),
          )
      let statusLabel: string | null = null
      if (isSkipped(item.bill.id, item.occurredOn)) statusLabel = 'skipped'
      else if (
        hasOccurrenceLog(
          item.bill,
          item.occurredOn,
          effectiveLogByOccurrenceKey,
        )
      )
        statusLabel = 'checked'
      else if (item.occurredOn <= todayIso()) statusLabel = 'due'
      else statusLabel = 'unchecked'

      const toBucket = item.bill.to_bucket_id
        ? bucketsById.get(item.bill.to_bucket_id)
        : undefined
      const fromBucket = item.bill.from_bucket_id
        ? bucketsById.get(item.bill.from_bucket_id)
        : undefined
      return matchesRecurringBillSearch(searchQuery, item.bill, display, {
        amount,
        planTag: estimatePlanTag(item.bill, byId, bucketsById),
        occurredOn: item.occurredOn,
        statusLabel,
        sinkingFund:
          Boolean(
            item.bill.category_id &&
              sinkingCategoryIds.has(item.bill.category_id),
          ) ||
          toBucket?.kind === 'sinking' ||
          fromBucket?.kind === 'sinking',
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isSkipped/pendingSkipped via deps below
  }, [
    occurrenceItems,
    searchActive,
    searchQuery,
    byId,
    bucketsById,
    sinkingCategoryIds,
    overrideByBillId,
    amountCtx,
    effectiveLogByOccurrenceKey,
    pendingSkipped,
    skippedOccurrenceKeys,
  ])

  const statusSections = useMemo(() => {
    const due: RecurringChecklistOccurrence[] = []
    const unchecked: RecurringChecklistOccurrence[] = []
    const skipped: RecurringChecklistOccurrence[] = []
    const today = todayIso()
    for (const item of filteredOccurrenceItems) {
      if (isSkipped(item.bill.id, item.occurredOn)) {
        skipped.push(item)
        continue
      }
      if (hasOccurrenceLog(item.bill, item.occurredOn, effectiveLogByOccurrenceKey))
        continue
      if (item.occurredOn <= today) due.push(item)
      else unchecked.push(item)
    }
    const sections: Array<{
      status: ChecklistStatus
      label: string
      groups: Array<[string, RecurringChecklistOccurrence[]]>
    }> = []
    if (variant === 'dueInbox') {
      if (due.length > 0) {
        sections.push({
          status: 'due',
          label: 'Due',
          groups: groupOccurrencesByDate(due, 'asc'),
        })
      }
      return sections
    }
    // Plan: upcoming + skipped (due lives on Transactions).
    if (unchecked.length > 0) {
      sections.push({
        status: 'unchecked',
        label: 'Upcoming',
        groups: groupOccurrencesByDate(unchecked, 'asc'),
      })
    }
    if (skipped.length > 0) {
      sections.push({
        status: 'skipped',
        label: 'Skipped',
        groups: groupOccurrencesByDate(skipped),
      })
    }
    return sections
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pendingSkipped intentional
  }, [
    filteredOccurrenceItems,
    effectiveLogByOccurrenceKey,
    overrideByBillId,
    pendingSkipped,
    skippedOccurrenceKeys,
    variant,
  ])

  const dayPersistKeysByStatus = useMemo(() => {
    const map: Record<ChecklistStatus, string[]> = {
      due: [],
      unchecked: [],
      checked: [],
      skipped: [],
    }
    for (const section of statusSections) {
      map[section.status] = section.groups.map(([date]) =>
        dayPersistKey(section.status, date),
      )
    }
    return map
  }, [statusSections])

  const dayPersistKeys = useMemo(
    () => [
      ...dayPersistKeysByStatus.due,
      ...dayPersistKeysByStatus.unchecked,
      ...dayPersistKeysByStatus.checked,
      ...dayPersistKeysByStatus.skipped,
    ],
    [dayPersistKeysByStatus],
  )

  const sectionDayForceKey = `${sectionDayForce.due.version}:${sectionDayForce.unchecked.version}:${sectionDayForce.checked.version}:${sectionDayForce.skipped.version}`

  useEffect(() => {
    setSectionDayForce((prev) => {
      let changed = false
      const next = { ...prev }
      for (const status of [
        'due',
        'unchecked',
        'checked',
        'skipped',
      ] as const) {
        const expanded = areAllCollapseOpen(
          dayPersistKeysByStatus[status],
          true,
        )
        if (prev[status].expanded !== expanded) {
          next[status] = { ...prev[status], expanded }
          changed = true
        }
      }
      return changed ? next : prev
    })
    setAllExpanded(areAllCollapseOpen(dayPersistKeys, true))
  }, [
    dayPersistKeys,
    dayPersistKeysByStatus,
    sectionDayForceKey,
    collapseTick,
  ])

  useEffect(() => {
    if (!justCheckedKey) return
    const t = window.setTimeout(() => setJustCheckedKey(null), 1600)
    return () => window.clearTimeout(t)
  }, [justCheckedKey])

  function toggleSectionDays(status: ChecklistStatus, expanded: boolean) {
    setSectionDayForce((prev) => ({
      ...prev,
      [status]: { expanded, version: prev[status].version + 1 },
    }))
  }

  function toggleAllExpanded(expanded: boolean) {
    setAllExpanded(expanded)
    setSectionDayForce((prev) => ({
      due: { expanded, version: prev.due.version + 1 },
      unchecked: { expanded, version: prev.unchecked.version + 1 },
      checked: { expanded, version: prev.checked.version + 1 },
      skipped: { expanded, version: prev.skipped.version + 1 },
    }))
  }

  // Parent Transactions outer frame → expand/collapse Due days.
  useEffect(() => {
    if (variant !== 'dueInbox') return
    if (!expandAll || expandAll.version === 0) return
    setSectionDayForce((prev) => ({
      ...prev,
      due: {
        expanded: expandAll.expanded,
        version: prev.due.version + 1,
      },
    }))
  }, [variant, expandAll?.version, expandAll?.expanded])

  // After Due section/day force settles, let parent re-sync outer chevron.
  useEffect(() => {
    if (variant !== 'dueInbox') return
    if (sectionDayForce.due.version === 0) return
    onDayOpenChange?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the intentional trigger
  }, [variant, sectionDayForce.due.version])

  async function handleToggle(
    bill: RecurringBill,
    occurredOn: string,
    done: boolean,
    amountOverride?: number,
  ) {
    const key = occurrenceLogKey(bill.id, occurredOn)
    if (busyKey) return
    if (isSkipped(bill.id, occurredOn)) return
    setBusyKey(key)
    setPendingDone((prev) => {
      const next = new Map(prev)
      next.set(key, !done)
      return next
    })
    try {
      if (done) {
        const { transactionId } = await unmarkBillPaid(
          bill.id,
          yearMonth,
          occurredOn,
        )
        if (transactionId) {
          try {
            await deleteTransaction(transactionId)
          } catch {
            // Log cleared even if tx already gone
          }
        }
        showAppToast('Marked undone')
      } else {
        if (bill.type === 'transfer') {
          if (
            bill.from_bucket_id === bill.to_bucket_id ||
            (!bill.from_bucket_id && !bill.to_bucket_id)
          ) {
            showAppToast('Fix From/To for this transfer in Settings')
            setPendingDone((prev) => {
              const next = new Map(prev)
              next.delete(key)
              return next
            })
            return
          }
        } else if (!bill.category_id) {
          showAppToast('Set a category for this item in Settings')
          setPendingDone((prev) => {
            const next = new Map(prev)
            next.delete(key)
            return next
          })
          return
        }

        const override = overrideByBillId.get(bill.id)
        const amount =
          amountOverride != null && amountOverride > 0 && !isAutoAmount(bill)
            ? amountOverride
            : planAmountForOccurrence(bill, override)
        if (amount <= 0) {
          showAppToast(
            isAutoAmount(bill)
              ? 'No income this month'
              : 'Enter an amount greater than zero',
          )
          setPendingDone((prev) => {
            const next = new Map(prev)
            next.delete(key)
            return next
          })
          return
        }
        const owner = bill.owner ?? getStoredProfile() ?? 'suami'
        const circle = bill.type === 'income' ? 'hd_family' : bill.circle
        const draft: NewTransactionInput =
          bill.type === 'transfer'
            ? {
                type: 'transfer',
                category_id: null,
                from_bucket_id: bill.from_bucket_id,
                to_bucket_id: bill.to_bucket_id,
                amount,
                description: noteOrDefault(bill.name),
                owner,
                circle,
                occurred_on: occurredOn,
                is_recurring: true,
                recurring_bill_id: bill.id,
                complete_later: false,
              }
            : {
                type: bill.type,
                category_id: bill.category_id,
                from_bucket_id:
                  bill.type === 'expense'
                    ? resolveExpenseFromBucketId(bill.category_id, buckets)
                    : null,
                to_bucket_id: null,
                amount,
                description: noteOrDefault(bill.name),
                owner,
                circle,
                occurred_on: occurredOn,
                is_recurring: true,
                recurring_bill_id: bill.id,
                complete_later: false,
              }

        const policy = await resolveMonthWritePolicy(occurredOn)
        if (!policy.allowed) {
          showAppToast(policy.message)
          navigate('/rencana/close-month')
          setPendingDone((prev) => {
            const next = new Map(prev)
            next.delete(key)
            return next
          })
          return
        }

        if (draft.type === 'expense') {
          const sinkingEval = evaluateSinkingFundEfLoan({
            draft,
            buckets,
            movements,
            unplannedAllowance: allocation?.unplanned,
            unplannedUsedBefore: progress?.unplanned.used ?? 0,
            monthClosed: policy.monthClosed,
          })
          if (sinkingEval.borrowAmount > 0 && sinkingEval.source) {
            setPendingDone((prev) => {
              const next = new Map(prev)
              next.delete(key)
              return next
            })
            setPendingEfConfirm({
              bill,
              occurredOn,
              draft,
              borrowAmount: sinkingEval.borrowAmount,
              source: sinkingEval.source,
              yearMonth: policy.yearMonth,
              amountOverride,
            })
            return
          }
        }

        if (
          (draft.type === 'expense' || draft.type === 'transfer') &&
          allocation
        ) {
          const evalResult = evaluateExpenseEfLoan({
            draft,
            monthClosed: policy.monthClosed,
            transactions: monthTransactions,
            bills,
            overridesByBillId: overrideByBillId,
            skippedOccurrenceKeys,
            categoriesById: expenseCatsById,
            bucketsById: progressBucketsById,
            buckets: progressBuckets,
            yearMonth: policy.yearMonth,
            unplannedAllowance: allocation.unplanned,
            dueBillIdByTxId,
          })
          if (evalResult.borrowAmount > 0 && evalResult.source) {
            setPendingDone((prev) => {
              const next = new Map(prev)
              next.delete(key)
              return next
            })
            setPendingEfConfirm({
              bill,
              occurredOn,
              draft,
              borrowAmount: evalResult.borrowAmount,
              source: evalResult.source,
              yearMonth: policy.yearMonth,
              amountOverride,
            })
            return
          }
        }

        const txId = await createTransaction(draft)
        await markBillPaid({
          billId: bill.id,
          yearMonth,
          occurredOn,
          transactionId: txId,
        })
        setJustCheckedKey(key)
        showAppToast(`Saved ${ActionEmoji.save}`)
      }
      onChanged()
    } catch (err) {
      setPendingDone((prev) => {
        const next = new Map(prev)
        next.delete(key)
        return next
      })
      showAppToast(err instanceof Error ? err.message : 'Failed to update')
    } finally {
      setBusyKey(null)
    }
  }

  function proceedCheck(bill: RecurringBill, occurredOn: string) {
    if (bill.variable_amount && !isAutoAmount(bill)) {
      setPendingAmountConfirm({ bill, occurredOn })
      return
    }
    void handleToggle(bill, occurredOn, false)
  }

  async function confirmEfBorrow() {
    if (!pendingEfConfirm) return
    const { bill, occurredOn, draft } = pendingEfConfirm
    const key = occurrenceLogKey(bill.id, occurredOn)
    setPendingEfConfirm(null)
    setBusyKey(key)
    setPendingDone((prev) => {
      const next = new Map(prev)
      next.set(key, true)
      return next
    })
    try {
      const txId = await createTransaction(draft)
      await markBillPaid({
        billId: bill.id,
        yearMonth,
        occurredOn,
        transactionId: txId,
      })
      setJustCheckedKey(key)
      showAppToast(`Saved ${ActionEmoji.save}`)
      onChanged()
    } catch (err) {
      setPendingDone((prev) => {
        const next = new Map(prev)
        next.delete(key)
        return next
      })
      showAppToast(err instanceof Error ? err.message : 'Failed to update')
    } finally {
      setBusyKey(null)
    }
  }

  function requestCheck(bill: RecurringBill, occurredOn: string) {
    if (variant === 'plan') return
    if (variant === 'dueInbox') {
      setPendingDoneConfirm({ bill, occurredOn })
      return
    }
    proceedCheck(bill, occurredOn)
  }

  function openAmountEdit(
    bill: RecurringBill,
    occurredOn: string,
    options?: { checkAfterSave?: boolean; focusAmount?: boolean },
  ) {
    setPendingAmountConfirm(null)
    setEditingBill(bill)
    setEditingOccurredOn(occurredOn)
    setCheckAfterEdit(options?.checkAfterSave === true)
    setAutoFocusAmount(
      options?.focusAmount === true && !isAutoAmount(bill),
    )
    setOpenSwipeId(null)
  }

  async function handleSaveOverride(input: {
    amount: number
    dueDay: number
  }) {
    if (!editingBill || savingOverride) return
    const bill = editingBill
    const occurredOn = editingOccurredOn
    const shouldCheck = checkAfterEdit && occurredOn != null
    const amount = isAutoAmount(bill)
      ? resolvedAmount(bill, overrideByBillId.get(bill.id))
      : input.amount
    setSavingOverride(true)
    try {
      // Checking this date at a custom amount must not rewrite remaining
      // weekly/biweekly dates this month (those stay on the estimate).
      if (!shouldCheck) {
        await upsertRecurringBillMonthOverride({
          billId: bill.id,
          yearMonth,
          amount,
          dueDay: input.dueDay,
          templateAmount: bill.amount,
          templateDueDay: bill.due_day,
        })
      }
      setEditingBill(null)
      setEditingOccurredOn(null)
      setAutoFocusAmount(false)
      setCheckAfterEdit(false)
      showAppToast(`Saved ${ActionEmoji.save}`)
      if (shouldCheck && occurredOn) {
        await handleToggle(bill, occurredOn, false, amount)
      } else {
        onChanged()
      }
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setSavingOverride(false)
    }
  }

  async function confirmSkip() {
    const pending = pendingSkip
    if (!pending || skipping) return
    const { bill, occurredOn } = pending
    const key = occurrenceLogKey(bill.id, occurredOn)
    const monthDates = occurrencesInMonth(
      bill,
      yearMonth,
      overrideByBillId.get(bill.id),
    )
    setSkipping(true)
    setPendingSkipped((prev) => {
      const next = new Map(prev)
      next.set(key, true)
      return next
    })
    try {
      await setRecurringBillOccurrenceSkipped(
        bill.id,
        yearMonth,
        occurredOn,
        true,
        monthDates,
      )
      setPendingSkip(null)
      setOpenSwipeId(null)
      showAppToast(`Skipped ${ActionEmoji.delete}`)
      onChanged()
    } catch (err) {
      setPendingSkipped((prev) => {
        const next = new Map(prev)
        next.delete(key)
        return next
      })
      showAppToast(err instanceof Error ? err.message : 'Failed to skip')
    } finally {
      setSkipping(false)
    }
  }

  async function confirmRestore() {
    const pending = pendingRestore
    if (!pending || restoring) return
    const { bill, occurredOn } = pending
    const key = occurrenceLogKey(bill.id, occurredOn)
    const monthDates = occurrencesInMonth(
      bill,
      yearMonth,
      overrideByBillId.get(bill.id),
    )
    setRestoring(true)
    setPendingSkipped((prev) => {
      const next = new Map(prev)
      next.set(key, false)
      return next
    })
    try {
      await setRecurringBillOccurrenceSkipped(
        bill.id,
        yearMonth,
        occurredOn,
        false,
        monthDates,
      )
      setPendingRestore(null)
      showAppToast(`Restored ${ActionEmoji.restore}`)
      onChanged()
    } catch (err) {
      setPendingSkipped((prev) => {
        const next = new Map(prev)
        next.delete(key)
        return next
      })
      showAppToast(err instanceof Error ? err.message : 'Failed to restore')
    } finally {
      setRestoring(false)
    }
  }

  function renderPlanGroupedFrame(body: ReactNode) {
    if (variant !== 'plan') return <>{body}</>
    return (
      <GroupedListFrame
        label={PlanTitle.recurring}
        expanded={allExpanded}
        onToggle={toggleAllExpanded}
      >
        {showSearchField ? (
          <SearchField
            value={searchQuery}
            onChange={handleSearchChange}
            placeholder="Search upcoming and skipped…"
            aria-label="Search upcoming and skipped"
            className="mb-3 min-w-0"
          />
        ) : null}
        {body}
      </GroupedListFrame>
    )
  }

  if (!available) {
    if (variant === 'dueInbox') return null
    return renderPlanGroupedFrame(
      <p className="rounded-xl bg-white p-3 text-sm text-neutral-500 shadow-sm dark:bg-neutral-800 dark:text-neutral-400">
        Run migration{' '}
        <code className="text-xs">migrate_recurring_bills.sql</code> in
        Supabase, then add items in Settings → Cashflow Estimates.
      </p>,
    )
  }

  if (displayLoading && (bills.length === 0 || !amountDepsReady)) {
    if (variant === 'dueInbox') return null
    return renderPlanGroupedFrame(
      <p className="text-sm text-neutral-400">Loading…</p>,
    )
  }

  if (occurrenceItems.length === 0 || statusSections.length === 0) {
    if (variant === 'dueInbox') {
      if (emptySearchMessage && searchActive) {
        return (
          <p className="rounded-xl bg-white p-3 text-center text-sm text-neutral-500 shadow-sm dark:bg-neutral-800 dark:text-neutral-400">
            {emptySearchMessage}
          </p>
        )
      }
      return null
    }

    if (occurrenceItems.length === 0) {
      return renderPlanGroupedFrame(
        <p className="rounded-xl bg-white p-3 text-sm text-neutral-500 shadow-sm dark:bg-neutral-800 dark:text-neutral-400">
          No due items yet. Add recurring estimates in Settings → Monthly
          Estimates.
        </p>,
      )
    }

    if (searchActive) {
      return renderPlanGroupedFrame(
        <p className="rounded-xl bg-white p-3 text-center text-sm text-neutral-500 shadow-sm dark:bg-neutral-800 dark:text-neutral-400">
          No matches.
        </p>,
      )
    }

    return renderPlanGroupedFrame(
      <p className="rounded-xl bg-white p-3 text-sm text-neutral-500 shadow-sm dark:bg-neutral-800 dark:text-neutral-400">
        No upcoming or skipped items. Due bills are on Transactions.
      </p>,
    )
  }

  const editingOverride = editingBill
    ? overrideByBillId.get(editingBill.id)
    : undefined
  const editingOccurrenceDone =
    editingBill != null &&
    editingOccurredOn != null &&
    hasOccurrenceLog(
      editingBill,
      editingOccurredOn,
      effectiveLogByOccurrenceKey,
    )
  const editingInitialAmount = editingBill
    ? editingOccurrenceDone
      ? resolvedAmount(editingBill, editingOverride)
      : planAmountForOccurrence(editingBill, editingOverride)
    : 0

  function renderStatusSections() {
    return statusSections.map((section) => {
      const force = sectionDayForce[section.status]
      const dayGroups = (
        <div className="space-y-5">
          {section.groups.map(([date, items]) => (
            <CollapsibleDayGroup
              key={`${section.status}-${date}`}
              title={formatDateLabel(date)}
              persistKey={dayPersistKey(section.status, date)}
              forceOpen={force.version > 0 ? force.expanded : undefined}
              forceVersion={force.version}
              onOpenChange={() => {
                setCollapseTick((n) => n + 1)
                onDayOpenChange?.()
              }}
            >
              <div className="space-y-2">
                {items.map((item) => {
                  const { bill, occurredOn, key } = item
                  const skipped = section.status === 'skipped'
                  const done =
                    !skipped &&
                    hasOccurrenceLog(
                      bill,
                      occurredOn,
                      effectiveLogByOccurrenceKey,
                    )
                  const busy = busyKey === key
                  const override = overrideByBillId.get(bill.id)
                  const amount = done
                    ? resolvedAmount(bill, override)
                    : planAmountForOccurrence(bill, override)
                  const dueDay = effectiveDueDay(bill, override)
                  const dueOrOverdue =
                    (section.status === 'due' ||
                      section.status === 'unchecked') &&
                    occurredOn <= todayIso()
                  const autoAmount = isAutoAmount(bill)
                  const variableDue =
                    dueOrOverdue &&
                    bill.variable_amount === true &&
                    !autoAmount
                  const justChecked = justCheckedKey === key
                  const displayBill = {
                    ...bill,
                    amount,
                    due_day: dueDay,
                  }
                  const display = getRecurringBillDisplayParts(
                    bill,
                    byId,
                    bucketsById,
                  )
                  const label =
                    bill.name.trim() ||
                    display.parentName ||
                    'recurring item'
                  const currentMonthDone =
                    yearMonth === monthCursorKey(currentMonthCursor())
                      ? done
                      : (currentMonthDoneByBillId?.has(bill.id) ?? false)
                  const rowId = `recurring-bill-${key}`
                  const canToggleCheck = variant !== 'plan'
                  const showOccurrenceMeta =
                    variant !== 'plan' || section.status === 'unchecked'
                  const showEdit =
                    !done &&
                    (section.status === 'unchecked' ||
                      section.status === 'due')
                  const endAction = skipped ? (
                    <button
                      type="button"
                      disabled={busy || restoring}
                      onClick={() => setPendingRestore({ bill, occurredOn })}
                      aria-label={`Restore ${label}`}
                      title="Restore"
                      className="rounded-lg text-base leading-none disabled:opacity-60"
                    >
                      {ActionEmoji.restore}
                    </button>
                  ) : showEdit ? (
                    <button
                      type="button"
                      disabled={busy || savingOverride}
                      onClick={() => {
                        openAmountEdit(bill, occurredOn, {
                          focusAmount: false,
                          checkAfterSave: false,
                        })
                      }}
                      aria-label={`Edit ${label} for this month`}
                      title="Edit This Month"
                      className="rounded-lg text-base leading-none disabled:opacity-60"
                    >
                      {ActionEmoji.edit}
                    </button>
                  ) : undefined
                  const rowInner = (
                    <RecurringBillRowContent
                      bill={displayBill}
                      display={display}
                      displayAmount={amount}
                      done={done}
                      inactive={skipped}
                      linkedToSinkingFund={
                        display.isTransfer
                          ? Boolean(
                              bill.to_bucket_id &&
                                bucketsById.get(bill.to_bucket_id)?.kind ===
                                  'sinking',
                            )
                          : Boolean(
                              display.childName &&
                                bill.category_id &&
                                sinkingCategoryIds.has(bill.category_id),
                            )
                      }
                      showMeta={showOccurrenceMeta}
                      monthCursor={
                        showOccurrenceMeta ? cursor : undefined
                      }
                      occurredOn={
                        showOccurrenceMeta ? occurredOn : undefined
                      }
                      currentMonthDone={currentMonthDone}
                      endAction={endAction}
                    />
                  )

                  if (skipped) {
                    return (
                      <div
                        key={key}
                        id={rowId}
                        className="relative flex w-full items-start rounded-xl border-2 border-transparent bg-white shadow-sm dark:bg-neutral-800"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2.5">
                          {rowInner}
                        </div>
                      </div>
                    )
                  }

                  if (
                    section.status === 'unchecked' ||
                    section.status === 'due'
                  ) {
                    return (
                      <div
                        key={key}
                        id={rowId}
                        className={`rounded-xl border-2 transition-colors ${
                          justChecked
                            ? 'border-transparent'
                            : variableDue
                              ? 'recurring-variable-highlight'
                              : dueOrOverdue
                                ? 'recurring-due-highlight'
                                : 'border-transparent'
                        }`}
                      >
                        <SwipeDeleteRow
                          open={openSwipeId === key}
                          onOpenChange={(open) =>
                            setOpenSwipeId(open ? key : null)
                          }
                          onDelete={() => {
                            setOpenSwipeId(key)
                            setPendingSkip({ bill, occurredOn })
                          }}
                          deleteAriaLabel={`Skip ${label} for this month`}
                          highlighted={justChecked}
                          onContentClick={() => {
                            if (busy || !canToggleCheck) return
                            if (done) {
                              void handleToggle(bill, occurredOn, true)
                            } else {
                              requestCheck(bill, occurredOn)
                            }
                          }}
                        >
                          {rowInner}
                        </SwipeDeleteRow>
                      </div>
                    )
                  }

                  if (!canToggleCheck) {
                    return (
                      <div
                        key={key}
                        id={rowId}
                        className="relative flex w-full items-start rounded-xl border-2 border-transparent bg-white shadow-sm dark:bg-neutral-800"
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2.5">
                          {rowInner}
                        </div>
                      </div>
                    )
                  }

                  return (
                    <div
                      key={key}
                      id={rowId}
                      className={`relative flex w-full items-start rounded-xl border-2 shadow-sm transition-colors ${
                        justChecked
                          ? 'border-transparent tx-row-highlight'
                          : 'border-transparent bg-white dark:bg-neutral-800'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (done) {
                            void handleToggle(bill, occurredOn, true)
                          } else {
                            requestCheck(bill, occurredOn)
                          }
                        }}
                        aria-label={
                          done ? `Uncheck ${label}` : `Check ${label}`
                        }
                        className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2.5 text-left disabled:opacity-60"
                      >
                        {rowInner}
                      </button>
                    </div>
                  )
                })}
              </div>
            </CollapsibleDayGroup>
          ))}
        </div>
      )

      return (
        <GroupedListFrame
          key={section.status}
          label={section.label}
          expanded={force.expanded}
          onToggle={(expanded) => toggleSectionDays(section.status, expanded)}
        >
          {dayGroups}
        </GroupedListFrame>
      )
    })
  }

  const dialogs = (
    <>
      <RecurringMonthOverrideSheet
        open={editingBill != null}
        bill={editingBill}
        cursor={cursor}
        initialAmount={editingInitialAmount}
        initialDueDay={
          editingBill ? effectiveDueDay(editingBill, editingOverride) : 1
        }
        amountLocked={editingBill ? isAutoAmount(editingBill) : false}
        busy={savingOverride}
        autoFocusAmount={autoFocusAmount}
        onClose={() => {
          if (savingOverride) return
          setEditingBill(null)
          setEditingOccurredOn(null)
          setAutoFocusAmount(false)
          setCheckAfterEdit(false)
        }}
        onSave={(input) => void handleSaveOverride(input)}
      />

      <ConfirmDialog
        open={pendingEfConfirm != null}
        title="Borrow from Emergency Fund?"
        message={
          pendingEfConfirm
            ? efLoanConfirmMessage(
                pendingEfConfirm.borrowAmount,
                pendingEfConfirm.source,
              )
            : ''
        }
        confirmLabel="Borrow & Save"
        cancelLabel="Cancel"
        busyLabel="Saving…"
        danger={false}
        busy={
          pendingEfConfirm != null &&
          busyKey ===
            occurrenceLogKey(
              pendingEfConfirm.bill.id,
              pendingEfConfirm.occurredOn,
            )
        }
        onCancel={() => {
          if (busyKey) return
          setPendingEfConfirm(null)
        }}
        onConfirm={() => void confirmEfBorrow()}
      />

      <ConfirmDialog
        open={pendingDoneConfirm != null}
        title="Has This Transaction Been Done?"
        message={
          pendingDoneConfirm
            ? `Confirm that ${
                pendingDoneConfirm.bill.name.trim() || 'this item'
              } has already been completed.`
            : ''
        }
        confirmLabel="Yes"
        cancelLabel="Cancel"
        busyLabel="Logging…"
        danger={false}
        busy={
          pendingDoneConfirm != null &&
          busyKey ===
            occurrenceLogKey(
              pendingDoneConfirm.bill.id,
              pendingDoneConfirm.occurredOn,
            )
        }
        onCancel={() => {
          if (
            pendingDoneConfirm != null &&
            busyKey ===
              occurrenceLogKey(
                pendingDoneConfirm.bill.id,
                pendingDoneConfirm.occurredOn,
              )
          ) {
            return
          }
          setPendingDoneConfirm(null)
        }}
        onConfirm={() => {
          if (!pendingDoneConfirm) return
          const { bill, occurredOn } = pendingDoneConfirm
          setPendingDoneConfirm(null)
          proceedCheck(bill, occurredOn)
        }}
      />

      <ConfirmDialog
        open={pendingAmountConfirm != null}
        title="Confirm Amount?"
        message={
          pendingAmountConfirm
            ? `Is ${formatRupiah(
                planAmountForOccurrence(
                  pendingAmountConfirm.bill,
                  overrideByBillId.get(pendingAmountConfirm.bill.id),
                ),
              )} correct for this bill?`
            : ''
        }
        confirmLabel="Yes"
        alternateLabel="Edit Amount"
        busyLabel="Logging…"
        danger={false}
        busy={
          pendingAmountConfirm != null &&
          busyKey ===
            occurrenceLogKey(
              pendingAmountConfirm.bill.id,
              pendingAmountConfirm.occurredOn,
            )
        }
        onCancel={() => setPendingAmountConfirm(null)}
        onAlternate={() => {
          if (!pendingAmountConfirm) return
          openAmountEdit(
            pendingAmountConfirm.bill,
            pendingAmountConfirm.occurredOn,
            { checkAfterSave: true, focusAmount: true },
          )
        }}
        onConfirm={() => {
          if (!pendingAmountConfirm) return
          const { bill, occurredOn } = pendingAmountConfirm
          setPendingAmountConfirm(null)
          void handleToggle(bill, occurredOn, false)
        }}
      />

      <ConfirmDialog
        open={pendingSkip != null}
        title="Skip This Occurrence?"
        message="Only this date moves to Skipped. Other dates for this bill stay on the checklist."
        confirmLabel="Skip"
        cancelLabel="Cancel"
        busyLabel="Skipping…"
        busy={skipping}
        onCancel={() => {
          if (skipping) return
          setPendingSkip(null)
        }}
        onConfirm={() => void confirmSkip()}
      />

      <ConfirmDialog
        open={pendingRestore != null}
        title="Restore This Occurrence?"
        message="It returns to Upcoming or Due on Transactions when applicable."
        confirmLabel="Restore"
        cancelLabel="Cancel"
        busyLabel="Restoring…"
        danger={false}
        busy={restoring}
        onCancel={() => {
          if (restoring) return
          setPendingRestore(null)
        }}
        onConfirm={() => void confirmRestore()}
      />
    </>
  )

  if (variant === 'dueInbox') {
    if (statusSections.length === 0) return null
    return (
      <>
        {renderStatusSections()}
        {dialogs}
      </>
    )
  }

  return (
    <>
      {renderPlanGroupedFrame(
        <div className="space-y-5">{renderStatusSections()}</div>,
      )}
      {dialogs}
    </>
  )
}
