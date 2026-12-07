import {
  compareTransactionsChrono,
  idsExceedingTrackAllowance,
  monthBudgetFlexibleTrackDemandByTxId,
  sumCappedEstimateActual,
  sumCappedUpcomingOnRows,
  sumEstimateOverspend,
  sumUnscheduledEstimateRemaining,
  upcomingExpenseAmountByBillId,
  type EstimateBucketRef,
  type EstimateProgressRow,
} from './estimateProgress'
import type {
  RecurringBill,
  RecurringBillLog,
  RecurringBillMonthOverride,
} from './recurringBillsApi'
import {
  categoryHasActiveSinkingFund,
  isPlannedSinkingTransfer,
  isSinkingFundedExpenseEstimate,
  type BucketBudgetRef,
} from './freeWants'
import {
  CIRCLE_TEXT_CLASS,
  type Bucket,
  type Category,
  type TransactionWithCategory,
} from './types'

export type CheckingBucketRef = Pick<Bucket, 'id' | 'name' | 'kind'>

/** Title Case labels for payday budget tracks. */
export const BUDGET_TRACK_LABELS = {
  planned: 'Planned',
  unplanned: 'Unplanned',
} as const

function isFromMainOrChecking(
  tx: Pick<TransactionWithCategory, 'from_bucket_id' | 'complete_later'>,
  checkingBucketIds: Set<string>,
): boolean {
  if (tx.complete_later) return false
  const from = tx.from_bucket_id
  return from == null || checkingBucketIds.has(from)
}

function isMainOrCheckingExpense(
  tx: TransactionWithCategory,
  checkingBucketIds: Set<string>,
): boolean {
  if (tx.type !== 'expense') return false
  return isFromMainOrChecking(tx, checkingBucketIds)
}

function transferCoverageKey(toBucketId: string): string {
  return `transfer:${toBucketId}`
}

type UnplannedSpendInput = {
  transactions: TransactionWithCategory[]
  estimateCoverageKeys: Set<string>
  checkingBucketIds: Set<string>
  dueBillIdByTxId?: Map<string, string>
  bucketsById?: Map<string, BucketBudgetRef>
  categoriesById?: Map<string, Category>
  /**
   * Non-recurring sinking-funded expense estimates. History labels only —
   * not Buffer / Guilt-Free (those envelopes already hold the cash).
   */
  sinkingExpenseCoverageKeys?: Set<string>
}

function isUnplannedSinkingTransfer(
  tx: TransactionWithCategory,
  input: UnplannedSpendInput,
): boolean {
  if (tx.type !== 'transfer' || tx.complete_later) return false
  if (!tx.to_bucket_id) return false
  if (!isFromMainOrChecking(tx, input.checkingBucketIds)) return false
  if (isDueItemTx(tx, input.dueBillIdByTxId)) return false
  if (!input.bucketsById) return false
  if (!isPlannedSinkingTransfer(tx.to_bucket_id, input.bucketsById)) return false
  if (input.estimateCoverageKeys.has(transferCoverageKey(tx.to_bucket_id))) {
    return false
  }
  return true
}

/** Due-item check (FK, checklist log, or legacy is_recurring). Not Quick Add. */
function isDueItemTx(
  tx: TransactionWithCategory,
  dueBillIdByTxId?: Map<string, string>,
): boolean {
  return (
    tx.recurring_bill_id != null ||
    tx.is_recurring === true ||
    (dueBillIdByTxId?.has(tx.id) ?? false)
  )
}

/**
 * Due items fill Planned cash lines — except sinking-linked categories,
 * whose envelopes already hold the budget. Main/checking spend there is
 * unplanned Buffer / Guilt-Free.
 */
function skipDueItemAsPlanned(
  tx: TransactionWithCategory,
  input: UnplannedSpendInput,
): boolean {
  if (!isDueItemTx(tx, input.dueBillIdByTxId)) return false
  return !categoryHasActiveSinkingFund(
    tx.category_id,
    input.bucketsById?.values(),
  )
}

/**
 * Outflows outside non-recurring Cashflow Estimate coverage (Main/checking):
 * expenses plus Quick Add transfers into sinking funds.
 * Due-item checks on Planned cash lines are excluded; sinking-linked
 * categories count as unplanned (those envelopes already hold the budget).
 */
export function sumOutsideEstimateSpent(input: UnplannedSpendInput): number {
  let sum = 0
  for (const id of outsideEstimateTransactionIds(input)) {
    const tx = input.transactions.find((row) => row.id === id)
    if (tx) sum += tx.amount
  }
  return sum
}

/** Transaction ids outside non-recurring estimates (full amount uses Unplanned). */
export function outsideEstimateTransactionIds(
  input: UnplannedSpendInput,
): Set<string> {
  const ids = new Set<string>()
  for (const tx of input.transactions) {
    if (isUnplannedSinkingTransfer(tx, input)) {
      ids.add(tx.id)
      continue
    }
    if (!isMainOrCheckingExpense(tx, input.checkingBucketIds)) continue
    if (skipDueItemAsPlanned(tx, input)) continue
    if (!tx.category_id) continue
    if (input.estimateCoverageKeys.has(tx.category_id)) continue
    ids.add(tx.id)
  }
  return ids
}

/** @deprecated Use outsideEstimateTransactionIds. */
export function unplannedNeedsTransactionIds(
  input: UnplannedSpendInput,
): Set<string> {
  return outsideEstimateTransactionIds(input)
}

/** @deprecated Use outsideEstimateTransactionIds. */
export function unplannedWantsTransactionIds(
  input: UnplannedSpendInput,
): Set<string> {
  return outsideEstimateTransactionIds(input)
}

export const HISTORY_PLAN_KIND_LABELS = {
  planned: 'Planned',
  unplanned: 'Unplanned',
} as const

export type HistoryPlanKind = keyof typeof HISTORY_PLAN_KIND_LABELS

/** Same tones as the Planned / Unplanned labels on a transaction row. */
export const HISTORY_PLAN_KIND_TEXT_CLASS: Record<HistoryPlanKind, string> = {
  planned: CIRCLE_TEXT_CLASS.hd_family,
  unplanned: 'text-amber-600 dark:text-amber-400',
}

/** Visible History Overspend badge (Buffer / Guilt-Free / sinking fund). */
export const HISTORY_OVERSPEND_LABEL = 'Overspend'

function isSinkingEnvelopeExpense(
  tx: TransactionWithCategory,
  bucketsById?: Map<string, BucketBudgetRef>,
): boolean {
  if (tx.type !== 'expense' || tx.complete_later) return false
  if (!tx.from_bucket_id || !bucketsById) {
    return tx.from_bucket?.kind === 'sinking'
  }
  return (
    bucketsById.get(tx.from_bucket_id)?.kind === 'sinking' ||
    tx.from_bucket?.kind === 'sinking'
  )
}

function isExpenseCandidate(tx: TransactionWithCategory): boolean {
  return tx.type === 'expense' && Boolean(tx.category_id)
}

function isHistorySinkingDest(
  tx: TransactionWithCategory,
  input: UnplannedSpendInput,
): boolean {
  if (tx.to_bucket_id && input.bucketsById) {
    return isPlannedSinkingTransfer(tx.to_bucket_id, input.bucketsById, {
      includeBonusFunded: true,
    })
  }
  return tx.to_bucket?.kind === 'sinking'
}

function destBucketKind(
  tx: TransactionWithCategory,
  bucketsById?: Map<string, BucketBudgetRef>,
): Bucket['kind'] | undefined {
  if (tx.to_bucket_id && bucketsById) {
    const kind = bucketsById.get(tx.to_bucket_id)?.kind
    if (kind) return kind
  }
  return tx.to_bucket?.kind
}

/**
 * Main/checking → Emergency Fund or Investment. History Planned/Unplanned
 * only — due-item PYF is Planned; extra Quick Add / Close Month is Unplanned.
 */
function isMainToPyfBucketTransfer(
  tx: TransactionWithCategory,
  input: UnplannedSpendInput,
): boolean {
  if (tx.complete_later) return false
  if (tx.type !== 'transfer' || !tx.to_bucket_id) return false
  if (!isFromMainOrChecking(tx, input.checkingBucketIds)) return false
  const kind = destBucketKind(tx, input.bucketsById)
  return kind === 'emergency' || kind === 'investment'
}

function isMonthBudgetPlanCandidate(
  tx: TransactionWithCategory,
  input: UnplannedSpendInput,
): boolean {
  if (tx.complete_later) return false
  if (tx.type === 'expense') {
    if (isSinkingEnvelopeExpense(tx, input.bucketsById)) {
      return isExpenseCandidate(tx)
    }
    if (!isMainOrCheckingExpense(tx, input.checkingBucketIds)) return false
    return isExpenseCandidate(tx)
  }
  if (tx.type !== 'transfer' || !tx.to_bucket_id) return false
  if (isMainToPyfBucketTransfer(tx, input)) return true
  return isHistorySinkingDest(tx, input)
}

function historyRowIsUnplanned(
  tx: TransactionWithCategory,
  input: UnplannedSpendInput,
  cashUnplanned: Set<string>,
): boolean {
  if (isSinkingEnvelopeExpense(tx, input.bucketsById)) {
    if (isDueItemTx(tx, input.dueBillIdByTxId)) return false
    if (!tx.category_id) return true
    return !input.sinkingExpenseCoverageKeys?.has(tx.category_id)
  }
  if (isMainToPyfBucketTransfer(tx, input)) {
    return !isDueItemTx(tx, input.dueBillIdByTxId)
  }
  if (
    tx.type === 'transfer' &&
    !isFromMainOrChecking(tx, input.checkingBucketIds)
  ) {
    if (isDueItemTx(tx, input.dueBillIdByTxId)) return false
    if (!isHistorySinkingDest(tx, input) || !tx.to_bucket_id) return true
    return !input.estimateCoverageKeys.has(transferCoverageKey(tx.to_bucket_id))
  }
  return cashUnplanned.has(tx.id)
}

/**
 * History row kind under the amount: due-item / estimate coverage = Planned,
 * otherwise Unplanned. Applies to Main/checking Needs/Wants, sinking-envelope
 * expenses, transfers into Needs/Wants sinking (any source, including
 * bonus-funded), and Main/checking → Emergency Fund / Investment (PYF due
 * item = Planned; extra savings = Unplanned). Cash Buffer / Guilt-Free math
 * is unchanged. Income and other outflows are omitted.
 */
export function historyPlanKindByTxId(
  input: UnplannedSpendInput,
): Map<string, HistoryPlanKind> {
  const cashUnplanned = outsideEstimateTransactionIds(input)
  const byId = new Map<string, HistoryPlanKind>()
  for (const tx of input.transactions) {
    if (!isMonthBudgetPlanCandidate(tx, input)) continue
    byId.set(
      tx.id,
      historyRowIsUnplanned(tx, input, cashUnplanned)
        ? 'unplanned'
        : 'planned',
    )
  }
  return byId
}

/**
 * Wants outflows outside non-recurring Cashflow Estimate coverage (Main/checking):
 * expenses plus Quick Add transfers into Wants sinking funds.
 * Due-item checks on Planned cash lines are excluded; sinking-linked
 * categories count as unplanned (those envelopes already hold the budget).
 * Full amount uses Guilt-Free Fund (not Planned Wants).
 */
export function sumUnplannedWantsSpent(input: UnplannedSpendInput): number {
  return sumOutsideEstimateSpent(input)
}

/**
 * Guilt-Free Fund: Wants outside estimates only.
 * Estimate-line Wants overspend is added separately in computeMonthBudgetSpend.
 */
export function sumGuiltFreeSpent(input: {
  transactions: TransactionWithCategory[]
  estimateCoverageKeys: Set<string>
  checkingBucketIds: Set<string>
}): number {
  return sumUnplannedWantsSpent(input)
}

/** @deprecated Use sumGuiltFreeSpent. */
export const sumFreeGuiltySpent = sumGuiltFreeSpent

/**
 * History "Overspend" badge (Buffer / Guilt-Free): txs that chronologically
 * push Buffer (Needs flexible demand) or Guilt-Free (Wants flexible demand)
 * past their payday plafond. Flexible demand = estimate-line overage + unplanned
 * + sinking-fund shortfall. The shortfall uses the allowance before it is Overspend.
 */
export function monthBudgetTrackDemandByTxId(input: {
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
  /** Part of a sinking expense the fund could not pay. Charged to Unplanned. */
  sinkingBorrowByTxId?: Map<string, number>
}): {
  unplannedByTxId: Map<string, number>
} {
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

  const txsById = new Map(
    input.transactions.map((tx) => [tx.id, tx] as const),
  )
  const unplannedByTxId = new Map(lineExcessByTxId)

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

  return { unplannedByTxId }
}

/**
 * Part of Unplanned demand past the allowance, split by source.
 * Sums to `max(0, demand − allowance)`.
 */
export function splitUnplannedOverspendBySource(input: {
  bills: RecurringBill[]
  overridesByBillId: Map<string, RecurringBillMonthOverride>
  skippedOccurrenceKeys?: Set<string>
  categoriesById: Map<string, Category>
  bucketsById: Map<string, EstimateBucketRef>
  yearMonth: string
  transactions: TransactionWithCategory[]
  checkingBucketIds: Set<string>
  estimateCoverageKeys: Set<string>
  unplannedAllowance: number
  dueBillIdByTxId?: Map<string, string>
  sinkingBorrowByTxId?: Map<string, number>
}): UnplannedOverspendSplit {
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
  const outsideIds = outsideEstimateTransactionIds({
    transactions: input.transactions,
    estimateCoverageKeys: input.estimateCoverageKeys,
    checkingBucketIds: input.checkingBucketIds,
    dueBillIdByTxId: input.dueBillIdByTxId,
    bucketsById: input.bucketsById,
    categoriesById: input.categoriesById,
  })
  const txsById = new Map(input.transactions.map((tx) => [tx.id, tx]))
  const ids = new Set<string>([
    ...lineExcessByTxId.keys(),
    ...outsideIds,
    ...(input.sinkingBorrowByTxId?.keys() ?? []),
  ])
  const entries: Array<{
    tx: TransactionWithCategory
    planned: number
    unplanned: number
    sinking: number
  }> = []
  for (const id of ids) {
    const tx = txsById.get(id)
    if (!tx) continue
    const planned = Math.max(0, Math.round(lineExcessByTxId.get(id) ?? 0))
    const unplanned = outsideIds.has(id)
      ? Math.max(0, Math.round(tx.amount))
      : 0
    const sinking = Math.max(
      0,
      Math.round(input.sinkingBorrowByTxId?.get(id) ?? 0),
    )
    if (planned + unplanned + sinking <= 0) continue
    entries.push({ tx, planned, unplanned, sinking })
  }
  entries.sort((a, b) => compareTransactionsChrono(a.tx, b.tx))

  let remaining = Math.max(0, Math.round(input.unplannedAllowance))
  const split: UnplannedOverspendSplit = {
    planned: 0,
    unplanned: 0,
    sinking: 0,
  }
  for (const entry of entries) {
    const parts: Array<keyof UnplannedOverspendSplit> = [
      'planned',
      'unplanned',
      'sinking',
    ]
    for (const key of parts) {
      const part = entry[key]
      if (part <= 0) continue
      if (remaining <= 0) {
        split[key] += part
        continue
      }
      if (part > remaining) {
        split[key] += part - remaining
        remaining = 0
        continue
      }
      remaining -= part
    }
  }
  return split
}

/**
 * Sinking-fund cash shortfall uses Unplanned before Emergency Fund.
 * Only the part of this demand past the Unplanned allowance becomes a loan.
 */
export function addSinkingShortfallDemand(
  demandByTxId: Map<string, number>,
  transactions: Array<{ id: string }>,
  sinkingBorrowByTxId?: Map<string, number>,
): void {
  if (!sinkingBorrowByTxId) return
  for (const tx of transactions) {
    const add = Math.max(0, Math.round(sinkingBorrowByTxId.get(tx.id) ?? 0))
    if (add <= 0) continue
    demandByTxId.set(tx.id, (demandByTxId.get(tx.id) ?? 0) + add)
  }
}

export function monthBudgetCeilingOverspendTransactionIds(input: {
  bills: RecurringBill[]
  overridesByBillId: Map<string, RecurringBillMonthOverride>
  skippedOccurrenceKeys?: Set<string>
  categoriesById: Map<string, Category>
  bucketsById: Map<string, EstimateBucketRef>
  yearMonth: string
  transactions: TransactionWithCategory[]
  checkingBucketIds: Set<string>
  estimateCoverageKeys: Set<string>
  unplannedAllowance: number
  dueBillIdByTxId?: Map<string, string>
  sinkingBorrowByTxId?: Map<string, number>
}): Set<string> {
  const { unplannedByTxId } = monthBudgetTrackDemandByTxId({
    ...input,
  })
  const txsById = new Map(
    input.transactions.map((tx) => [tx.id, tx] as const),
  )
  return idsExceedingTrackAllowance({
    demandByTxId: unplannedByTxId,
    transactionsById: txsById,
    allowance: input.unplannedAllowance,
  })
}

/**
 * Category+group keys covered by active non-recurring Needs/Wants expense
 * estimates (incl. children), plus `transfer:{bucketId}:{group}` for
 * non-recurring sinking-fund transfer estimates. Recurring estimate
 * categories / destinations are omitted so Quick Add uses Buffer / Guilt-Free
 * instead of Planned.
 */
export function estimateExpenseCoverageKeys(
  bills: RecurringBill[],
  categoriesById: Map<string, Category>,
  isNeedsOrWantsEstimate: (bill: RecurringBill) => boolean,
  bucketsById?: Map<string, BucketBudgetRef>,
): Set<string> {
  const keys = new Set<string>()
  for (const bill of bills) {
    if (!bill.is_active || bill.type !== 'expense' || !bill.category_id) {
      continue
    }
    if (bill.is_recurring) continue
    if (!isNeedsOrWantsEstimate(bill)) continue
    keys.add(bill.category_id)
    for (const cat of categoriesById.values()) {
      if (cat.parent_id === bill.category_id) keys.add(cat.id)
    }
  }
  if (bucketsById) {
    for (const bill of bills) {
      if (!bill.is_active || bill.type !== 'transfer' || !bill.to_bucket_id) {
        continue
      }
      if (bill.is_recurring) continue
      if (!isPlannedSinkingTransfer(bill.to_bucket_id, bucketsById)) continue
      keys.add(transferCoverageKey(bill.to_bucket_id))
    }
  }
  return keys
}

/**
 * Non-recurring expense estimates on sinking-linked categories. Used only
 * for History Planned / Unplanned on envelope spends — not payday cash.
 */
export function estimateSinkingExpenseCoverageKeys(
  bills: RecurringBill[],
  categoriesById: Map<string, Category>,
  buckets?: Iterable<BucketBudgetRef>,
): Set<string> {
  const keys = new Set<string>()
  // Copy once. A Map iterator is spent after the first bill, which dropped
  // every later sinking-fund estimate (Quick Add then showed Unplanned).
  const bucketList = buckets ? [...buckets] : undefined
  for (const bill of bills) {
    if (!bill.is_active || bill.type !== 'expense' || !bill.category_id) {
      continue
    }
    if (bill.is_recurring) continue
    if (!isSinkingFundedExpenseEstimate(bill, bucketList)) continue
    keys.add(bill.category_id)
    for (const cat of categoriesById.values()) {
      if (cat.parent_id === bill.category_id) keys.add(cat.id)
    }
  }
  return keys
}

export function checkingBucketIdSet(
  buckets: CheckingBucketRef[],
): Set<string> {
  const ids = new Set<string>()
  for (const b of buckets) {
    if (b.kind === 'checking') ids.add(b.id)
  }
  return ids
}

export interface BudgetTrackProgress {
  label: string
  allowance: number
  used: number
  remaining: number
  /**
   * Unchecked estimate occurrences still not submitted (Upcoming), including
   * dates that are already due. Capped to remaining room on each Planned
   * line. 0 on Buffer / Guilt-Free.
   */
  upcoming: number
  /**
   * Remaining room on non-recurring Cashflow Estimate lines (no checklist
   * date). 0 on Buffer / Guilt-Free.
   */
  unscheduled: number
  /** Inset + lighter gray surface (Buffer, Guilt-Free Fund). */
  emphasize: boolean
  barClass: string
  /**
   * Planned: amount above estimate lines.
   * Unplanned: used past the Unplanned allowance (0 when still inside it).
   */
  overspendAmount: number
}

export interface MonthBudgetProgress {
  planned: BudgetTrackProgress
  unplanned: BudgetTrackProgress
  /** Per-line estimate overspend (also charged to Unplanned). */
  lineOverspend: number
  /** Unplanned used beyond its allowance (Emergency Fund loan). */
  unplannedOverAllowance: number
  /**
   * That loan split by source. The three parts sum to
   * `unplannedOverAllowance`. Oldest spending uses the allowance first;
   * within one transaction the allowance covers line excess, then spend
   * outside estimates, then the sinking-fund shortfall.
   */
  unplannedOverspendSplit: UnplannedOverspendSplit
}

export interface UnplannedOverspendSplit {
  /** Line excess that did not fit in the Unplanned allowance. */
  planned: number
  /** Spend outside estimates that did not fit. */
  unplanned: number
  /** Sinking-fund shortfall that did not fit. */
  sinking: number
}

export const EMPTY_UNPLANNED_OVERSPEND_SPLIT: UnplannedOverspendSplit = {
  planned: 0,
  unplanned: 0,
  sinking: 0,
}

export type MonthBudgetSpend = {
  /** Per-line min(actual, planned). */
  plannedUsed: number
  /** Actual above each estimate line. */
  lineOverspend: number
  /** Spend with no non-recurring estimate coverage. */
  outsideEstimate: number
  /** Line excess + outside estimate + sinking-fund shortfall. */
  unplannedUsed: number
}

/**
 * Split History spend across the four Month Budget tracks.
 * Planned used is capped per estimate line (due items + Quick Add on
 * non-recurring estimates, including sinking transfers). Leftover Needs
 * and Quick Add on recurring-only lines → Buffer; leftover Wants / same
 * for Wants → Guilt-Free.
 */
export function computeMonthBudgetSpend(input: {
  estimateRows: EstimateProgressRow[]
  transactions: TransactionWithCategory[]
  estimateCoverageKeys: Set<string>
  checkingBucketIds: Set<string>
  dueBillIdByTxId?: Map<string, string>
  bucketsById?: Map<string, BucketBudgetRef>
  categoriesById?: Map<string, Category>
  /** Sinking-fund shortfall already limited to this month's transactions. */
  sinkingShortfall?: number
}): MonthBudgetSpend {
  const plannedUsed = sumCappedEstimateActual(input.estimateRows)
  const lineOverspend = sumEstimateOverspend(input.estimateRows)
  const outsideEstimate = sumOutsideEstimateSpent(input)
  const sinkingShortfall = Math.max(0, Math.round(input.sinkingShortfall ?? 0))
  return {
    plannedUsed,
    lineOverspend,
    outsideEstimate,
    unplannedUsed: lineOverspend + outsideEstimate + sinkingShortfall,
  }
}

function emptyTrackUpcoming(): {
  upcoming: number
  unscheduled: number
} {
  return { upcoming: 0, unscheduled: 0 }
}

/**
 * Dated Upcoming plus remaining unscheduled (non-recurring) estimate room
 * on Planned Needs / Planned Wants. Upcoming includes future dates and
 * today/past dates that are not submitted yet. Skipped and checked dates
 * are excluded. A partial submit leaves Upcoming; the unspent gap stays in
 * Underspend.
 */
export function computeMonthBudgetUpcoming(input: {
  estimateRows: EstimateProgressRow[]
  bills: RecurringBill[]
  overridesByBillId: Map<string, RecurringBillMonthOverride>
  skippedOccurrenceKeys?: Set<string>
  logByOccurrenceKey: Map<string, RecurringBillLog>
  categoriesById: Map<string, Category>
  bucketsById: Map<string, EstimateBucketRef>
  yearMonth: string
  today: string
}): {
  upcoming: number
  unscheduled: number
} {
  if (input.estimateRows.length === 0) return emptyTrackUpcoming()
  const upcomingByBillId = upcomingExpenseAmountByBillId(input)
  return {
    upcoming: sumCappedUpcomingOnRows(input.estimateRows, upcomingByBillId),
    unscheduled: sumUnscheduledEstimateRemaining(
      input.estimateRows,
      input.bills,
    ),
  }
}

function capUpcomingToRoom(upcoming: number, allowance: number, used: number): number {
  return Math.min(Math.max(0, Math.round(upcoming)), Math.max(0, allowance - used))
}

/**
 * Planned then Unplanned.
 *
 * Planned used = per-line min(actual, planned).
 * Unplanned used = line excess + spend outside non-recurring estimates
 * + sinking-fund shortfall. The shortfall uses Unplanned before Emergency Fund.
 * Used beyond the Unplanned plafond needs an Emergency Fund loan.
 * Upcoming is tentative and only fills remaining Planned room.
 */
export function buildMonthBudgetProgress(input: {
  plannedAllowance: number
  plannedUsed: number
  unplannedAllowance: number
  unplannedUsed: number
  lineOverspend?: number
  upcoming?: number
  unscheduled?: number
  unplannedOverspendSplit?: UnplannedOverspendSplit
}): MonthBudgetProgress {
  const plannedAllowance = Math.max(0, Math.round(input.plannedAllowance))
  const plannedUsed = Math.max(0, Math.round(input.plannedUsed))
  const unplannedAllowance = Math.max(0, Math.round(input.unplannedAllowance))
  const unplannedUsed = Math.max(0, Math.round(input.unplannedUsed))
  const lineOverspend = Math.max(0, Math.round(input.lineOverspend ?? 0))
  const unplannedOverAllowance = Math.max(0, unplannedUsed - unplannedAllowance)
  const upcoming = capUpcomingToRoom(
    input.upcoming ?? 0,
    plannedAllowance,
    plannedUsed,
  )
  const unscheduled = capUpcomingToRoom(
    input.unscheduled ?? 0,
    plannedAllowance,
    plannedUsed + upcoming,
  )

  return {
    lineOverspend,
    unplannedOverAllowance,
    unplannedOverspendSplit:
      input.unplannedOverspendSplit ?? EMPTY_UNPLANNED_OVERSPEND_SPLIT,
    planned: {
      label: BUDGET_TRACK_LABELS.planned,
      allowance: plannedAllowance,
      used: plannedUsed,
      remaining: Math.max(0, plannedAllowance - plannedUsed),
      upcoming,
      unscheduled,
      emphasize: false,
      barClass: 'bg-neutral-800 dark:bg-neutral-200',
      overspendAmount: lineOverspend,
    },
    unplanned: {
      label: BUDGET_TRACK_LABELS.unplanned,
      allowance: unplannedAllowance,
      used: unplannedUsed,
      remaining: Math.max(0, unplannedAllowance - unplannedUsed),
      upcoming: 0,
      unscheduled: 0,
      emphasize: true,
      barClass: 'bg-emerald-500',
      overspendAmount: unplannedOverAllowance,
    },
  }
}

/** Placeholder so Month Budget cards reserve layout before data arrives. */
export const EMPTY_MONTH_BUDGET_PROGRESS: MonthBudgetProgress =
  buildMonthBudgetProgress({
    plannedAllowance: 0,
    plannedUsed: 0,
    unplannedAllowance: 0,
    unplannedUsed: 0,
  })

/** @deprecated Prefer MonthBudgetProgress.guiltFree */
export type FreeGuiltyProgress = {
  allowance: number
  spent: number
  borrowed: number
  remaining: number
}

/** @deprecated Use buildMonthBudgetProgress. */
export function buildFreeGuiltyProgress(input: {
  allowance: number
  spent: number
  borrowed?: number
}): FreeGuiltyProgress {
  const allowance = Math.max(0, input.allowance)
  const spent = Math.max(0, input.spent)
  const borrowed = Math.max(0, Math.round(input.borrowed ?? 0))
  return {
    allowance,
    spent,
    borrowed,
    remaining: Math.max(0, allowance - spent - borrowed),
  }
}
