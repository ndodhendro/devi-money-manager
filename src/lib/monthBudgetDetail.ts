import { walkBucketLedger, type BucketMovement } from './bucketsApi'
import {
  borrowAmountsExceedingTrackAllowance,
  compareHistoryDayDisplay,
  monthBudgetFlexibleTrackDemandByTxId,
  type EstimateBucketRef,
} from './estimateProgress'
import {
  addSinkingShortfallDemand,
  outsideEstimateTransactionIds,
} from './freeGuiltyProgress'
import type {
  RecurringBill,
  RecurringBillMonthOverride,
} from './recurringBillsApi'
import type { Bucket, Category, TransactionWithCategory } from './types'

/**
 * `upcoming` / `unscheduled` list estimate lines (projections, no transaction
 * yet). `planned` / `unplanned` list the transactions behind each header.
 * `planned-overspend` / `unplanned-overspend` list the overspend portion.
 * `sinking-overspend` lists sinking-fund shortfalls, grouped by fund.
 */
export type MonthBudgetDetailKind =
  | 'upcoming'
  | 'unscheduled'
  | 'planned'
  | 'unplanned'
  | 'planned-overspend'
  | 'unplanned-overspend'
  | 'sinking-overspend'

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
    value === 'unplanned-overspend' ||
    value === 'sinking-overspend'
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
      return 'Planned Over Estimate'
    case 'unplanned-overspend':
      return 'Unplanned Overspend'
    case 'sinking-overspend':
      return 'Sinking Fund Overspend'
  }
}

/** Planned line excess. Distinct from Unplanned Overspend (red, Emergency Fund debt). */
export const OVER_ESTIMATE_TONE_CLASS =
  'text-orange-600 dark:text-orange-400'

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
    case 'sinking-overspend':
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
      return 'Transactions counted toward Unplanned: spend outside estimates, the part above each estimate line, and sinking-fund shortfalls.'
    case 'planned-overspend':
      return 'Amounts above each Cashflow Estimate line. Already included in Unplanned.'
    case 'unplanned-overspend':
      return 'The part of Unplanned spend that is past its allowance, including sinking-fund shortfalls that did not fit. Oldest spending uses the allowance first.'
    case 'sinking-overspend':
      return 'Spending from a sinking fund that the fund could not cover. This uses Unplanned first. Only the part past that allowance is an Emergency Fund debt.'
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
  sinkingBorrowByTxId?: Map<string, number>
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
  addSinkingShortfallDemand(
    unplannedByTxId,
    input.transactions,
    input.sinkingBorrowByTxId,
  )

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
  sinkingBorrowByTxId?: Map<string, number>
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
  addSinkingShortfallDemand(
    demandByTxId,
    input.transactions,
    input.sinkingBorrowByTxId,
  )
  return borrowAmountsExceedingTrackAllowance({
    demandByTxId,
    transactionsById: new Map(input.transactions.map((tx) => [tx.id, tx])),
    allowance: input.unplannedAllowance ?? 0,
  })
}

export type SinkingOverspendFund = {
  bucketId: string
  name: string
  icon: string
  amount: number
  rows: Array<{ tx: TransactionWithCategory; amount: number }>
}

/**
 * Sinking-fund shortfall in one month, grouped by fund.
 * The amount is the part the fund could not pay, even when a later transfer
 * into Emergency Fund could cover it.
 */
export function sinkingOverspendForMonth(input: {
  buckets: Array<
    Pick<Bucket, 'id' | 'name' | 'icon' | 'kind' | 'opening_balance'>
  >
  movements: BucketMovement[]
  transactions: TransactionWithCategory[]
  yearMonth: string
}): { total: number; funds: SinkingOverspendFund[] } {
  const { sinkingBorrowByTxId } = walkBucketLedger(
    input.buckets,
    input.movements,
  )
  const bucketsById = new Map(input.buckets.map((bucket) => [bucket.id, bucket]))
  const byFund = new Map<string, SinkingOverspendFund>()

  for (const tx of input.transactions) {
    if (tx.complete_later) continue
    if (String(tx.occurred_on ?? '').slice(0, 7) !== input.yearMonth) continue
    const amount = Math.max(0, Math.round(sinkingBorrowByTxId.get(tx.id) ?? 0))
    if (amount <= 0) continue
    const bucketId = tx.from_bucket_id ?? ''
    const bucket = bucketId ? bucketsById.get(bucketId) : undefined
    let fund = byFund.get(bucketId)
    if (!fund) {
      fund = {
        bucketId: bucketId || 'unknown',
        name: bucket?.name?.trim() || 'Sinking Fund',
        icon: bucket?.icon?.trim() || '🪣',
        amount: 0,
        rows: [],
      }
      byFund.set(bucketId, fund)
    }
    fund.amount += amount
    fund.rows.push({ tx, amount })
  }

  const funds = [...byFund.values()]
  for (const fund of funds) {
    fund.rows.sort((a, b) => compareHistoryDayDisplay(a.tx, b.tx))
  }
  funds.sort(
    (a, b) => b.amount - a.amount || a.name.localeCompare(b.name),
  )
  const total = funds.reduce((sum, fund) => sum + fund.amount, 0)
  return { total, funds }
}
