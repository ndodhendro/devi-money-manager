import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBuckets } from './useBuckets'
import { useCategories } from './useCategories'
import { usePyfSettings } from './usePyfSettings'
import { useRecurringBills } from './useRecurringBills'
import { buildMonthBudgetEstimateRows } from '../lib/estimateProgress'
import {
  buildMonthBudgetProgress,
  checkingBucketIdSet,
  computeMonthBudgetSpend,
  computeMonthBudgetUpcoming,
  estimateExpenseCoverageKeys,
  splitUnplannedOverspendBySource,
  type MonthBudgetProgress,
} from '../lib/freeGuiltyProgress'
import { todayIso } from '../lib/format'
import { isPlannedCashNeedsOrWantsExpense } from '../lib/freeWants'
import { sumMonthIncomeParts } from '../lib/moneyPlan'
import { fetchOpeningCarryForMonth } from '../lib/monthClosesApi'
import {
  buildPaydayAllocation,
  type PaydayAllocation,
} from '../lib/paydayAllocation'
import type { RecurringBill } from '../lib/recurringBillsApi'
import type { Category, TransactionWithCategory } from '../lib/types'

/**
 * Payday allocation + month budget tracks (Needs, Buffer, Wants, Guilt-Free).
 */
export function useFreeGuiltyProgress(
  yearMonth: string,
  transactions: TransactionWithCategory[],
): {
  allocation: PaydayAllocation | null
  progress: MonthBudgetProgress | null
  skippedOccurrenceKeys: Set<string>
  bills: RecurringBill[]
  logByOccurrenceKey: Map<
    string,
    import('../lib/recurringBillsApi').RecurringBillLog
  >
  dueBillIdByTxId: Map<string, string>
  overrideByBillId: Map<string, import('../lib/recurringBillsApi').RecurringBillMonthOverride>
  categoriesById: Map<string, Category>
  bucketsById: ReturnType<typeof useBuckets>['byId']
  buckets: ReturnType<typeof useBuckets>['buckets']
  loading: boolean
  error: string | null
  available: boolean
  reload: () => void
} {
  const {
    settings,
    loading: planLoading,
    error: planError,
    reload: reloadPlan,
  } = usePyfSettings()
  const {
    bills,
    allActiveBills,
    logByOccurrenceKey,
    dueBillIdByTxId,
    overrideByBillId,
    skippedOccurrenceKeys,
    loading: billsLoading,
    available: billsAvailable,
    error: billsError,
    reload: reloadBills,
  } = useRecurringBills(yearMonth)
  const {
    byId: categoriesById,
    loading: categoriesLoading,
    error: categoriesError,
    reload: reloadCategories,
  } = useCategories('expense', { includeInactive: true })
  const {
    buckets,
    byId: bucketsById,
    sinkingBorrowByTxId,
    loading: bucketsLoading,
    error: bucketsError,
    reload: reloadBuckets,
  } = useBuckets({ includeInactive: true })

  const [openingCarry, setOpeningCarry] = useState({
    openingBufferCarry: 0,
    openingGuiltFreeCarry: 0,
  })
  const carryReq = useRef(0)

  const loadOpeningCarry = useCallback(async () => {
    const req = ++carryReq.current
    try {
      const carry = await fetchOpeningCarryForMonth(yearMonth)
      if (req !== carryReq.current) return
      setOpeningCarry(carry)
    } catch {
      if (req !== carryReq.current) return
      setOpeningCarry({
        openingBufferCarry: 0,
        openingGuiltFreeCarry: 0,
      })
    }
  }, [yearMonth])

  useEffect(() => {
    void loadOpeningCarry()
    return () => {
      carryReq.current += 1
    }
  }, [loadOpeningCarry])

  const reload = useCallback(() => {
    void reloadPlan({ silent: true })
    void reloadBills({ silent: true })
    void reloadCategories()
    void reloadBuckets({ silent: true })
    void loadOpeningCarry()
  }, [
    reloadPlan,
    reloadBills,
    reloadCategories,
    reloadBuckets,
    loadOpeningCarry,
  ])

  const incomeParts = useMemo(
    () => sumMonthIncomeParts(transactions),
    [transactions],
  )

  const allocation = useMemo(() => {
    if (!settings || !billsAvailable) return null
    return buildPaydayAllocation({
      income: incomeParts.regular,
      bonusIncome: incomeParts.bonus,
      bills: allActiveBills,
      overridesByBillId: overrideByBillId,
      skippedOccurrenceKeys,
      categoriesById,
      bucketsById,
      yearMonth,
      emergencyPct: settings.emergency_fund_pct,
      investmentPct: settings.investment_pct,
      openingBufferCarry: openingCarry.openingBufferCarry,
      openingGuiltFreeCarry: openingCarry.openingGuiltFreeCarry,
    })
  }, [
    settings,
    billsAvailable,
    incomeParts,
    allActiveBills,
    overrideByBillId,
    skippedOccurrenceKeys,
    categoriesById,
    bucketsById,
    yearMonth,
    openingCarry,
  ])

  const estimateRows = useMemo(() => {
    if (!billsAvailable) return []
    return buildMonthBudgetEstimateRows({
      bills,
      overridesByBillId: overrideByBillId,
      skippedOccurrenceKeys,
      categoriesById,
      bucketsById,
      yearMonth,
      transactions,
      checkingBucketIds: checkingBucketIdSet(buckets),
      dueBillIdByTxId,
    })
  }, [
    billsAvailable,
    bills,
    overrideByBillId,
    skippedOccurrenceKeys,
    categoriesById,
    bucketsById,
    yearMonth,
    transactions,
    buckets,
    dueBillIdByTxId,
  ])

  const progress = useMemo(() => {
    if (!allocation) return null
    const estimateCoverageKeys = estimateExpenseCoverageKeys(
      bills,
      categoriesById,
      (bill) =>
        isPlannedCashNeedsOrWantsExpense(
          bill,
          categoriesById,
          bucketsById.values(),
        ),
      bucketsById,
    )
    let sinkingShortfall = 0
    for (const tx of transactions) {
      sinkingShortfall += Math.max(
        0,
        Math.round(sinkingBorrowByTxId.get(tx.id) ?? 0),
      )
    }
    const spend = computeMonthBudgetSpend({
      estimateRows,
      transactions,
      estimateCoverageKeys,
      checkingBucketIds: checkingBucketIdSet(buckets),
      dueBillIdByTxId,
      bucketsById,
      categoriesById,
      sinkingShortfall,
    })
    const upcoming = computeMonthBudgetUpcoming({
      estimateRows,
      bills,
      overridesByBillId: overrideByBillId,
      skippedOccurrenceKeys,
      logByOccurrenceKey,
      categoriesById,
      bucketsById,
      yearMonth,
      today: todayIso(),
    })
    const unplannedOverspendSplit = splitUnplannedOverspendBySource({
      bills,
      overridesByBillId: overrideByBillId,
      skippedOccurrenceKeys,
      categoriesById,
      bucketsById,
      yearMonth,
      transactions,
      checkingBucketIds: checkingBucketIdSet(buckets),
      estimateCoverageKeys,
      unplannedAllowance: allocation.unplanned,
      dueBillIdByTxId,
      sinkingBorrowByTxId,
    })
    return buildMonthBudgetProgress({
      plannedAllowance: allocation.planned,
      plannedUsed: spend.plannedUsed,
      unplannedAllowance: allocation.unplanned,
      unplannedUsed: spend.unplannedUsed,
      lineOverspend: spend.lineOverspend,
      upcoming: upcoming.upcoming,
      unscheduled: upcoming.unscheduled,
      unplannedOverspendSplit,
    })
  }, [
    allocation,
    estimateRows,
    bills,
    overrideByBillId,
    skippedOccurrenceKeys,
    logByOccurrenceKey,
    categoriesById,
    bucketsById,
    buckets,
    sinkingBorrowByTxId,
    transactions,
    dueBillIdByTxId,
    yearMonth,
  ])

  const loading =
    planLoading || billsLoading || categoriesLoading || bucketsLoading
  const error = planError || billsError || categoriesError || bucketsError

  return {
    allocation,
    progress,
    skippedOccurrenceKeys,
    bills,
    logByOccurrenceKey,
    dueBillIdByTxId,
    overrideByBillId,
    categoriesById,
    bucketsById,
    buckets,
    loading,
    error,
    available: billsAvailable,
    reload,
  }
}
