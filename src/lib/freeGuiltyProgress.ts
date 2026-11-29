import {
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
  budgetGroupOfActiveSinkingTransfer,
  budgetGroupOfEstimate,
  budgetGroupOfTransferTo,
  categoryHasActiveSinkingFund,
  isSinkingFundedExpenseEstimate,
  type BucketBudgetRef,
} from './freeWants'
import { budgetGroupOfTx } from './moneyPlan'
import {
  isBudgetGroup,
  type Bucket,
  type Category,
  type TransactionWithCategory,
} from './types'

export type CheckingBucketRef = Pick<Bucket, 'id' | 'name' | 'kind'>

/** Title Case labels for payday budget tracks. */
export const BUDGET_TRACK_LABELS = {
  plannedNeeds: 'Planned Needs',
  buffer: 'Buffer',
  plannedWants: 'Planned Wants',
  guiltFree: 'Guilt-Free Fund',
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

function transferCoverageKey(
  toBucketId: string,
  group: 'needs' | 'wants',
): string {
  return `transfer:${toBucketId}:${group}`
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
  group: 'needs' | 'wants',
  input: UnplannedSpendInput,
): boolean {
  if (tx.type !== 'transfer' || tx.complete_later) return false
  if (!tx.to_bucket_id) return false
  if (!isFromMainOrChecking(tx, input.checkingBucketIds)) return false
  if (isDueItemTx(tx, input.dueBillIdByTxId)) return false
  if (!input.bucketsById) return false
  const destGroup = budgetGroupOfTransferTo(
    tx.to_bucket_id,
    input.bucketsById,
    input.categoriesById,
  )
  if (destGroup !== group) return false
  if (input.estimateCoverageKeys.has(transferCoverageKey(tx.to_bucket_id, group))) {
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
 * Needs outflows outside non-recurring Monthly Estimate coverage (Main/checking):
 * expenses plus Quick Add transfers into Needs sinking funds.
 * Due-item checks on Planned cash lines are excluded; sinking-linked
 * categories count as unplanned (those envelopes already hold the budget).
 */
export function sumUnplannedNeedsSpent(input: UnplannedSpendInput): number {
  let sum = 0
  for (const tx of input.transactions) {
    if (isUnplannedSinkingTransfer(tx, 'needs', input)) {
      sum += tx.amount
      continue
    }
    if (!isMainOrCheckingExpense(tx, input.checkingBucketIds)) continue
    if (skipDueItemAsPlanned(tx, input)) continue
    const group = budgetGroupOfTx(tx)
    if (group !== 'needs' || !tx.category_id) continue
    if (input.estimateCoverageKeys.has(`${tx.category_id}:needs`)) continue
    sum += tx.amount
  }
  return sum
}

/** Transaction ids for Needs outside non-recurring estimates (full amount uses Buffer). */
export function unplannedNeedsTransactionIds(
  input: UnplannedSpendInput,
): Set<string> {
  const ids = new Set<string>()
  for (const tx of input.transactions) {
    if (isUnplannedSinkingTransfer(tx, 'needs', input)) {
      ids.add(tx.id)
      continue
    }
    if (!isMainOrCheckingExpense(tx, input.checkingBucketIds)) continue
    if (skipDueItemAsPlanned(tx, input)) continue
    const group = budgetGroupOfTx(tx)
    if (group !== 'needs' || !tx.category_id) continue
    if (input.estimateCoverageKeys.has(`${tx.category_id}:needs`)) continue
    ids.add(tx.id)
  }
  return ids
}

/** Transaction ids for Wants outside non-recurring estimates (full amount uses Guilt-Free). */
export function unplannedWantsTransactionIds(
  input: UnplannedSpendInput,
): Set<string> {
  const ids = new Set<string>()
  for (const tx of input.transactions) {
    if (isUnplannedSinkingTransfer(tx, 'wants', input)) {
      ids.add(tx.id)
      continue
    }
    if (!isMainOrCheckingExpense(tx, input.checkingBucketIds)) continue
    if (skipDueItemAsPlanned(tx, input)) continue
    const group = budgetGroupOfTx(tx)
    if (group !== 'wants' || !tx.category_id) continue
    if (input.estimateCoverageKeys.has(`${tx.category_id}:wants`)) continue
    ids.add(tx.id)
  }
  return ids
}

export const HISTORY_PLAN_KIND_LABELS = {
  planned: 'Planned',
  unplanned: 'Unplanned',
} as const

export type HistoryPlanKind = keyof typeof HISTORY_PLAN_KIND_LABELS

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

function isNeedsOrWantsExpenseCandidate(tx: TransactionWithCategory): boolean {
  const group = budgetGroupOfTx(tx)
  return (group === 'needs' || group === 'wants') && Boolean(tx.category_id)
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
 * History-only dest group: include bonus-funded sinking and fall back to the
 * joined bucket stamp when the dest is missing from the active list.
 * Payday Buffer / Guilt-Free still use `budgetGroupOfTransferTo` (bonus excluded).
 */
function historySinkingDestGroup(
  tx: TransactionWithCategory,
  input: UnplannedSpendInput,
): 'needs' | 'wants' | null {
  if (tx.to_bucket_id && input.bucketsById) {
    const live = budgetGroupOfTransferTo(
      tx.to_bucket_id,
      input.bucketsById,
      input.categoriesById,
      { includeBonusFunded: true },
    )
    if (live) return live
  }
  if (
    tx.to_bucket?.kind === 'sinking' &&
    isBudgetGroup(tx.to_bucket.budget_group)
  ) {
    return tx.to_bucket.budget_group
  }
  return null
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
      return isNeedsOrWantsExpenseCandidate(tx)
    }
    if (!isMainOrCheckingExpense(tx, input.checkingBucketIds)) return false
    return isNeedsOrWantsExpenseCandidate(tx)
  }
  if (tx.type !== 'transfer' || !tx.to_bucket_id) return false
  if (isMainToPyfBucketTransfer(tx, input)) return true
  const destGroup = historySinkingDestGroup(tx, input)
  return destGroup === 'needs' || destGroup === 'wants'
}

function historyRowIsUnplanned(
  tx: TransactionWithCategory,
  input: UnplannedSpendInput,
  cashUnplanned: Set<string>,
): boolean {
  if (isSinkingEnvelopeExpense(tx, input.bucketsById)) {
    if (isDueItemTx(tx, input.dueBillIdByTxId)) return false
    const group = budgetGroupOfTx(tx)
    if ((group !== 'needs' && group !== 'wants') || !tx.category_id) {
      return true
    }
    return !input.sinkingExpenseCoverageKeys?.has(`${tx.category_id}:${group}`)
  }
  if (isMainToPyfBucketTransfer(tx, input)) {
    return !isDueItemTx(tx, input.dueBillIdByTxId)
  }
  if (
    tx.type === 'transfer' &&
    !isFromMainOrChecking(tx, input.checkingBucketIds)
  ) {
    if (isDueItemTx(tx, input.dueBillIdByTxId)) return false
    const destGroup = historySinkingDestGroup(tx, input)
    if (destGroup !== 'needs' && destGroup !== 'wants') return true
    if (!tx.to_bucket_id) return true
    return !input.estimateCoverageKeys.has(
      transferCoverageKey(tx.to_bucket_id, destGroup),
    )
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
  const cashUnplanned = new Set<string>([
    ...unplannedNeedsTransactionIds(input),
    ...unplannedWantsTransactionIds(input),
  ])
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
 * Wants outflows outside non-recurring Monthly Estimate coverage (Main/checking):
 * expenses plus Quick Add transfers into Wants sinking funds.
 * Due-item checks on Planned cash lines are excluded; sinking-linked
 * categories count as unplanned (those envelopes already hold the budget).
 * Full amount uses Guilt-Free Fund (not Planned Wants).
 */
export function sumUnplannedWantsSpent(input: UnplannedSpendInput): number {
  let sum = 0
  for (const tx of input.transactions) {
    if (isUnplannedSinkingTransfer(tx, 'wants', input)) {
      sum += tx.amount
      continue
    }
    if (!isMainOrCheckingExpense(tx, input.checkingBucketIds)) continue
    if (skipDueItemAsPlanned(tx, input)) continue
    const group = budgetGroupOfTx(tx)
    if (group !== 'wants' || !tx.category_id) continue
    if (input.estimateCoverageKeys.has(`${tx.category_id}:wants`)) continue
    sum += tx.amount
  }
  return sum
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
 * past their payday plafond. Flexible demand = estimate-line overage + unplanned.
 * Sinking-fund overspend is unioned separately in History.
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
}): {
  bufferByTxId: Map<string, number>
  guiltFreeByTxId: Map<string, number>
} {
  const { bufferByTxId, guiltFreeByTxId } = monthBudgetFlexibleTrackDemandByTxId(
    {
      bills: input.bills,
      overridesByBillId: input.overridesByBillId,
      skippedOccurrenceKeys: input.skippedOccurrenceKeys,
      categoriesById: input.categoriesById,
      bucketsById: input.bucketsById,
      yearMonth: input.yearMonth,
      transactions: input.transactions,
      checkingBucketIds: input.checkingBucketIds,
      dueBillIdByTxId: input.dueBillIdByTxId,
    },
  )

  const txsById = new Map(
    input.transactions.map((tx) => [tx.id, tx] as const),
  )

  for (const id of unplannedNeedsTransactionIds({
    transactions: input.transactions,
    estimateCoverageKeys: input.estimateCoverageKeys,
    checkingBucketIds: input.checkingBucketIds,
    dueBillIdByTxId: input.dueBillIdByTxId,
    bucketsById: input.bucketsById,
    categoriesById: input.categoriesById,
  })) {
    const tx = txsById.get(id)
    if (!tx) continue
    bufferByTxId.set(id, (bufferByTxId.get(id) ?? 0) + tx.amount)
  }
  for (const id of unplannedWantsTransactionIds({
    transactions: input.transactions,
    estimateCoverageKeys: input.estimateCoverageKeys,
    checkingBucketIds: input.checkingBucketIds,
    dueBillIdByTxId: input.dueBillIdByTxId,
    bucketsById: input.bucketsById,
    categoriesById: input.categoriesById,
  })) {
    const tx = txsById.get(id)
    if (!tx) continue
    guiltFreeByTxId.set(id, (guiltFreeByTxId.get(id) ?? 0) + tx.amount)
  }

  return { bufferByTxId, guiltFreeByTxId }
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
  bufferAllowance: number
  guiltFreeAllowance: number
  dueBillIdByTxId?: Map<string, string>
}): Set<string> {
  const { bufferByTxId, guiltFreeByTxId } = monthBudgetTrackDemandByTxId(input)
  const txsById = new Map(
    input.transactions.map((tx) => [tx.id, tx] as const),
  )
  const ids = new Set<string>()
  for (const id of idsExceedingTrackAllowance({
    demandByTxId: bufferByTxId,
    transactionsById: txsById,
    allowance: input.bufferAllowance,
  })) {
    ids.add(id)
  }
  for (const id of idsExceedingTrackAllowance({
    demandByTxId: guiltFreeByTxId,
    transactionsById: txsById,
    allowance: input.guiltFreeAllowance,
  })) {
    ids.add(id)
  }
  return ids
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
    const group = budgetGroupOfEstimate(bill, categoriesById)
    if (group !== 'needs' && group !== 'wants') continue
    keys.add(`${bill.category_id}:${group}`)
    for (const cat of categoriesById.values()) {
      if (cat.parent_id === bill.category_id) {
        keys.add(`${cat.id}:${group}`)
      }
    }
  }
  if (bucketsById) {
    for (const bill of bills) {
      if (!bill.is_active || bill.type !== 'transfer' || !bill.to_bucket_id) {
        continue
      }
      if (bill.is_recurring) continue
      const group = budgetGroupOfActiveSinkingTransfer(
        bill.to_bucket_id,
        bucketsById,
        categoriesById,
      )
      if (group !== 'needs' && group !== 'wants') continue
      keys.add(transferCoverageKey(bill.to_bucket_id, group))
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
  for (const bill of bills) {
    if (!bill.is_active || bill.type !== 'expense' || !bill.category_id) {
      continue
    }
    if (bill.is_recurring) continue
    if (!isSinkingFundedExpenseEstimate(bill, buckets)) continue
    const group = budgetGroupOfEstimate(bill, categoriesById)
    if (group !== 'needs' && group !== 'wants') continue
    keys.add(`${bill.category_id}:${group}`)
    for (const cat of categoriesById.values()) {
      if (cat.parent_id === bill.category_id) {
        keys.add(`${cat.id}:${group}`)
      }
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
   * Remaining room on non-recurring Monthly Estimate lines (no checklist
   * date). 0 on Buffer / Guilt-Free.
   */
  unscheduled: number
  /** Inset + lighter gray surface (Buffer, Guilt-Free Fund). */
  emphasize: boolean
  barClass: string
  /**
   * Buffer / Guilt-Free only: what the used amount is made of.
   * `planned` = per-line overspend on estimate lines; `unplanned` = spend
   * outside estimates. planned + unplanned = used. Null on Planned tracks.
   */
  overspend: { planned: number; unplanned: number } | null
}

export interface MonthBudgetProgress {
  plannedNeeds: BudgetTrackProgress
  buffer: BudgetTrackProgress
  plannedWants: BudgetTrackProgress
  guiltFree: BudgetTrackProgress
  /** Total Needs + Wants per-line estimate overspend. */
  overspendTotal: number
  /** Needs overspend + unplanned Needs (may exceed Buffer plafond). */
  bufferUsed: number
  /**
   * Buffer used beyond allowance (needs EF loan).
   */
  bufferOverEfLoan: number
  /** Guilt-Free used beyond allowance (needs EF loan). */
  guiltFreeOverEfLoan: number
  /** @deprecated Prefer bufferOverEfLoan — no longer borrows Guilt-Free. */
  guiltFreeBorrowed: number
}

export type MonthBudgetSpend = {
  /** Per-line min(actual, planned) for Needs estimates. */
  needsUsed: number
  /** Per-line min(actual, planned) for Wants estimates. */
  wantsUsed: number
  needsOverspend: number
  wantsOverspend: number
  unplannedNeeds: number
  unplannedWants: number
  /** Needs overspend + unplanned Needs (may exceed Buffer plafond). */
  bufferSpent: number
  /** Wants overspend + unplanned Wants (may exceed Guilt-Free plafond). */
  guiltFreeSpent: number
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
}): MonthBudgetSpend {
  const needsUsed = sumCappedEstimateActual(input.estimateRows, 'needs')
  const wantsUsed = sumCappedEstimateActual(input.estimateRows, 'wants')
  const needsOverspend = sumEstimateOverspend(input.estimateRows, 'needs')
  const wantsOverspend = sumEstimateOverspend(input.estimateRows, 'wants')
  const unplannedNeeds = sumUnplannedNeedsSpent(input)
  const unplannedWants = sumUnplannedWantsSpent(input)
  return {
    needsUsed,
    wantsUsed,
    needsOverspend,
    wantsOverspend,
    unplannedNeeds,
    unplannedWants,
    bufferSpent: needsOverspend + unplannedNeeds,
    guiltFreeSpent: wantsOverspend + unplannedWants,
  }
}

function emptyTrackUpcoming(): {
  needsUpcoming: number
  wantsUpcoming: number
  needsUnscheduled: number
  wantsUnscheduled: number
} {
  return {
    needsUpcoming: 0,
    wantsUpcoming: 0,
    needsUnscheduled: 0,
    wantsUnscheduled: 0,
  }
}

/**
 * Dated Upcoming plus remaining unscheduled (non-recurring) estimate room
 * on Planned Needs / Planned Wants. Upcoming includes future dates and
 * today/past dates that are not submitted yet. Skipped and checked dates
 * are excluded. A partial submit leaves Upcoming; the unspent gap stays in
 * left after expected.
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
  needsUpcoming: number
  wantsUpcoming: number
  needsUnscheduled: number
  wantsUnscheduled: number
} {
  if (input.estimateRows.length === 0) return emptyTrackUpcoming()
  const upcomingByBillId = upcomingExpenseAmountByBillId(input)
  return {
    needsUpcoming: sumCappedUpcomingOnRows(
      input.estimateRows,
      upcomingByBillId,
      'needs',
    ),
    wantsUpcoming: sumCappedUpcomingOnRows(
      input.estimateRows,
      upcomingByBillId,
      'wants',
    ),
    needsUnscheduled: sumUnscheduledEstimateRemaining(
      input.estimateRows,
      input.bills,
      'needs',
    ),
    wantsUnscheduled: sumUnscheduledEstimateRemaining(
      input.estimateRows,
      input.bills,
      'wants',
    ),
  }
}

function capUpcomingToRoom(upcoming: number, allowance: number, used: number): number {
  return Math.min(Math.max(0, Math.round(upcoming)), Math.max(0, allowance - used))
}

/**
 * Four payday tracks in display order:
 * Planned Needs → Buffer → Planned Wants → Guilt-Free Fund.
 *
 * Planned used = per-line min(actual, planned).
 * Buffer used = Needs overspend + Needs outside non-recurring estimates (not capped).
 * Guilt-Free used = Wants overspend + Wants outside non-recurring estimates (not capped).
 * Used beyond plafond → EF loan need; bar fill stays at 100%.
 * Upcoming is tentative (not History) and only fills remaining Planned room.
 */
export function buildMonthBudgetProgress(input: {
  plannedNeeds: number
  needsUsed: number
  plannedWants: number
  wantsUsed: number
  buffer: number
  guiltFree: number
  bufferSpent: number
  guiltFreeSpent: number
  /** Needs + Wants per-line estimate overspend (excludes unplanned). */
  overspendTotal?: number
  /** Needs per-line estimate overspend (Buffer, planned part). */
  needsOverspend?: number
  /** Needs outside estimates (Buffer, unplanned part). */
  unplannedNeeds?: number
  /** Wants per-line estimate overspend (Guilt-Free, planned part). */
  wantsOverspend?: number
  /** Wants outside estimates (Guilt-Free, unplanned part). */
  unplannedWants?: number
  /** Upcoming Needs that still fit on Planned lines. */
  needsUpcoming?: number
  /** Upcoming Wants that still fit on Planned lines. */
  wantsUpcoming?: number
  /** Remaining non-recurring Needs estimate room. */
  needsUnscheduled?: number
  /** Remaining non-recurring Wants estimate room. */
  wantsUnscheduled?: number
}): MonthBudgetProgress {
  const plannedNeeds = Math.max(0, Math.round(input.plannedNeeds))
  const needsUsed = Math.max(0, Math.round(input.needsUsed))
  const plannedWants = Math.max(0, Math.round(input.plannedWants))
  const wantsUsed = Math.max(0, Math.round(input.wantsUsed))
  const buffer = Math.max(0, Math.round(input.buffer))
  const guiltFree = Math.max(0, Math.round(input.guiltFree))
  const bufferSpent = Math.max(0, Math.round(input.bufferSpent))
  const gfSpent = Math.max(0, Math.round(input.guiltFreeSpent))
  const needsUpcoming = capUpcomingToRoom(
    input.needsUpcoming ?? 0,
    plannedNeeds,
    needsUsed,
  )
  const wantsUpcoming = capUpcomingToRoom(
    input.wantsUpcoming ?? 0,
    plannedWants,
    wantsUsed,
  )
  const needsUnscheduled = capUpcomingToRoom(
    input.needsUnscheduled ?? 0,
    plannedNeeds,
    needsUsed + needsUpcoming,
  )
  const wantsUnscheduled = capUpcomingToRoom(
    input.wantsUnscheduled ?? 0,
    plannedWants,
    wantsUsed + wantsUpcoming,
  )

  const nonNeg = (n: number | undefined) => Math.max(0, Math.round(n ?? 0))

  const bufferOverEfLoan = Math.max(0, bufferSpent - buffer)
  const guiltFreeOverEfLoan = Math.max(0, gfSpent - guiltFree)

  return {
    overspendTotal: Math.max(0, Math.round(input.overspendTotal ?? 0)),
    bufferUsed: bufferSpent,
    bufferOverEfLoan,
    guiltFreeOverEfLoan,
    guiltFreeBorrowed: bufferOverEfLoan,
    plannedNeeds: {
      label: BUDGET_TRACK_LABELS.plannedNeeds,
      allowance: plannedNeeds,
      used: needsUsed,
      remaining: Math.max(0, plannedNeeds - needsUsed),
      upcoming: needsUpcoming,
      unscheduled: needsUnscheduled,
      emphasize: false,
      barClass: 'bg-rose-500',
      overspend: null,
    },
    buffer: {
      label: BUDGET_TRACK_LABELS.buffer,
      allowance: buffer,
      used: bufferSpent,
      remaining: Math.max(0, buffer - bufferSpent),
      upcoming: 0,
      unscheduled: 0,
      emphasize: true,
      barClass: 'bg-amber-500',
      overspend: {
        planned: nonNeg(input.needsOverspend),
        unplanned: nonNeg(input.unplannedNeeds),
      },
    },
    plannedWants: {
      label: BUDGET_TRACK_LABELS.plannedWants,
      allowance: plannedWants,
      used: wantsUsed,
      remaining: Math.max(0, plannedWants - wantsUsed),
      upcoming: wantsUpcoming,
      unscheduled: wantsUnscheduled,
      emphasize: false,
      barClass: 'bg-sky-500',
      overspend: null,
    },
    guiltFree: {
      label: BUDGET_TRACK_LABELS.guiltFree,
      allowance: guiltFree,
      used: gfSpent,
      remaining: Math.max(0, guiltFree - gfSpent),
      upcoming: 0,
      unscheduled: 0,
      emphasize: true,
      barClass: 'bg-emerald-500',
      overspend: {
        planned: nonNeg(input.wantsOverspend),
        unplanned: nonNeg(input.unplannedWants),
      },
    },
  }
}

/** Placeholder so Month Budget cards reserve layout before data arrives. */
export const EMPTY_MONTH_BUDGET_PROGRESS: MonthBudgetProgress =
  buildMonthBudgetProgress({
    plannedNeeds: 0,
    needsUsed: 0,
    plannedWants: 0,
    wantsUsed: 0,
    buffer: 0,
    guiltFree: 0,
    bufferSpent: 0,
    guiltFreeSpent: 0,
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
