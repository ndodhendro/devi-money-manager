import {
  borrowAmountsExceedingTrackAllowance,
  monthBudgetFlexibleTrackDemandByTxId,
  type EstimateBucketRef,
} from './estimateProgress'
import { outsideEstimateTransactionIds } from './freeGuiltyProgress'
import type {
  RecurringBill,
  RecurringBillMonthOverride,
} from './recurringBillsApi'
import type { Category, TransactionWithCategory } from './types'

/**
 * `upcoming` / `unscheduled` list estimate lines (projections, no transaction
 * yet). `planned` / `unplanned` list the transactions behind each header.
 * `planned-overspend` / `unplanned-overspend` list the overspend portion.
 */
export type MonthBudgetDetailKind =
  | 'upcoming'
  | 'unscheduled'
  | 'planned'
  | 'unplanned'
  | 'planned-overspend'
  | 'unplanned-overspend'

export const MONTH_BUDGET_DETAIL_BASE_PATH = '/rencana/month-budget'

export const MONTH_BUDGET_DETAIL_ROUTE = `${MONTH_BUDGET_DETAIL_BASE_PATH}/:kind`

export function monthBudgetDetailPath(kind: MonthBudgetDetailKind): string {
  return `${MONTH_BUDGET_DETAIL_BASE_PATH}/${kind}`
}

export function isMonthBudgetDetailKind(
  value: string | undefined,
): value is MonthBudgetDetailKind {
  return (
    value === 'upcoming' ||
    value === 'unscheduled' ||
    value === 'planned' ||
    value === 'unplanned' ||
    value === 'planned-overspend' ||
    value === 'unplanned-overspend'
  )
}

/** Title Case page title. */
export function monthBudgetDetailTitle(kind: MonthBudgetDetailKind): string {
  switch (kind) {
    case 'upcoming':
      return 'Planned Upcoming'
    case 'unscheduled':
      return 'Planned Unscheduled'
    case 'planned':
      return 'Planned'
    case 'unplanned':
      return 'Unplanned'
    case 'planned-overspend':
      return 'Planned Overspend'
    case 'unplanned-overspend':
      return 'Unplanned Overspend'
  }
}

export function monthBudgetDetailIcon(kind: MonthBudgetDetailKind): string {
  switch (kind) {
    case 'upcoming':
      return '📆'
    case 'unscheduled':
      return '🗓️'
    case 'planned':
    case 'unplanned':
      return '🧾'
    case 'planned-overspend':
    case 'unplanned-overspend':
      return '⚠️'
  }
}

export function monthBudgetDetailDescription(
  kind: MonthBudgetDetailKind,
): string {
  switch (kind) {
    case 'upcoming':
      return 'Due and upcoming estimates that are not submitted yet and still fit on Planned.'
    case 'unscheduled':
      return 'Remaining room on estimates without a due date.'
    case 'planned':
      return 'Transactions counted toward Planned. A line that goes over its estimate shows only the part that still fits.'
    case 'unplanned':
      return 'Transactions counted toward Unplanned: spend outside estimates, plus the part above each estimate line.'
    case 'planned-overspend':
      return 'Amounts above each Monthly Estimate line. This also reduces Unplanned.'
    case 'unplanned-overspend':
      return 'The part of Unplanned spend that is past its allowance. Oldest spending uses the allowance first.'
  }
}

/**
 * Amount each transaction adds to a Month Budget header (Planned / Unplanned
 * used). Parts of one transaction can land on both maps when it crosses an
 * estimate line. Sums match the header used figures.
 */
export function monthBudgetHeaderAmountByTxId(input: {
  bills: RecurringBill[]
  overridesByBillId: Map<string, RecurringBillMonthOverride>
  skippedOccurrenceKeys?: Set<string>
  categoriesById: Map<string, Category>
  bucketsById: Map<string, EstimateBucketRef>
  yearMonth: string
  transactions: TransactionWithCategory[]
  checkingBucketIds: Set<string>
  estimateCoverageKeys: Set<string>
  dueBillIdByTxId?: Map<string, string>
}): {
  plannedByTxId: Map<string, number>
  unplannedByTxId: Map<string, number>
} {
  const { plannedByTxId, lineExcessByTxId } =
    monthBudgetFlexibleTrackDemandByTxId({
      bills: input.bills,
      overridesByBillId: input.overridesByBillId,
      skippedOccurrenceKeys: input.skippedOccurrenceKeys,
      categoriesById: input.categoriesById,
      bucketsById: input.bucketsById,
      yearMonth: input.yearMonth,
      transactions: input.transactions,
      checkingBucketIds: input.checkingBucketIds,
      dueBillIdByTxId: input.dueBillIdByTxId,
    })

  const unplannedByTxId = new Map(lineExcessByTxId)
  const txsById = new Map(input.transactions.map((tx) => [tx.id, tx]))
  for (const id of outsideEstimateTransactionIds({
    transactions: input.transactions,
    estimateCoverageKeys: input.estimateCoverageKeys,
    checkingBucketIds: input.checkingBucketIds,
    dueBillIdByTxId: input.dueBillIdByTxId,
    bucketsById: input.bucketsById,
    categoriesById: input.categoriesById,
  })) {
    const tx = txsById.get(id)
    if (!tx) continue
    unplannedByTxId.set(id, (unplannedByTxId.get(id) ?? 0) + tx.amount)
  }

  return { plannedByTxId, unplannedByTxId }
}

/**
 * Amount each transaction adds to an Overspend detail list.
 * - planned-overspend: only the part above its estimate line.
 * - unplanned-overspend: the part of that demand past the Unplanned allowance.
 */
export function monthBudgetOverspendAmountByTxId(input: {
  kind: 'planned-overspend' | 'unplanned-overspend'
  /** Required for unplanned-overspend so the list sums to the card amount. */
  unplannedAllowance?: number
  bills: RecurringBill[]
  overridesByBillId: Map<string, RecurringBillMonthOverride>
  skippedOccurrenceKeys?: Set<string>
  categoriesById: Map<string, Category>
  bucketsById: Map<string, EstimateBucketRef>
  yearMonth: string
  transactions: TransactionWithCategory[]
  checkingBucketIds: Set<string>
  estimateCoverageKeys: Set<string>
  dueBillIdByTxId?: Map<string, string>
}): Map<string, number> {
  const { lineExcessByTxId } = monthBudgetFlexibleTrackDemandByTxId({
    bills: input.bills,
    overridesByBillId: input.overridesByBillId,
    skippedOccurrenceKeys: input.skippedOccurrenceKeys,
    categoriesById: input.categoriesById,
    bucketsById: input.bucketsById,
    yearMonth: input.yearMonth,
    transactions: input.transactions,
    checkingBucketIds: input.checkingBucketIds,
    dueBillIdByTxId: input.dueBillIdByTxId,
  })
  if (input.kind === 'planned-overspend') return lineExcessByTxId

  const demandByTxId = new Map(lineExcessByTxId)
  const outside = outsideEstimateTransactionIds({
    transactions: input.transactions,
    estimateCoverageKeys: input.estimateCoverageKeys,
    checkingBucketIds: input.checkingBucketIds,
    dueBillIdByTxId: input.dueBillIdByTxId,
    bucketsById: input.bucketsById,
    categoriesById: input.categoriesById,
  })
  for (const tx of input.transactions) {
    if (!outside.has(tx.id)) continue
    demandByTxId.set(tx.id, (demandByTxId.get(tx.id) ?? 0) + tx.amount)
  }
  return borrowAmountsExceedingTrackAllowance({
    demandByTxId,
    transactionsById: new Map(input.transactions.map((tx) => [tx.id, tx])),
    allowance: input.unplannedAllowance ?? 0,
  })
}
