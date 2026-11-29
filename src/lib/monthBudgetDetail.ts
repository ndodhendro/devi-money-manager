import {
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
 * yet). `planned-overspend` / `unplanned-overspend` list transactions.
 */
export type MonthBudgetDetailKind =
  | 'upcoming'
  | 'unscheduled'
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
    case 'planned-overspend':
      return 'Amounts above each Monthly Estimate line. This also reduces Unplanned.'
    case 'unplanned-overspend':
      return 'Estimate-line excess plus spending that is not on a Monthly Estimate.'
  }
}

/**
 * Amount each transaction adds to an Overspend detail list.
 * - planned-overspend: only the part above its estimate line.
 * - unplanned-overspend: that excess plus the full amount of spend outside estimates.
 */
export function monthBudgetOverspendAmountByTxId(input: {
  kind: 'planned-overspend' | 'unplanned-overspend'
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

  const amountById = new Map(lineExcessByTxId)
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
    amountById.set(tx.id, (amountById.get(tx.id) ?? 0) + tx.amount)
  }
  return amountById
}
