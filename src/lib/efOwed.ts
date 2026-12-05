import {
  fetchBucketMovements,
  fetchBuckets,
  walkBucketLedger,
  type BucketMovement,
} from './bucketsApi'
import { borrowAmountsExceedingTrackAllowance, compareTransactionsChrono } from './estimateProgress'
import {
  checkingBucketIdSet,
  estimateExpenseCoverageKeys,
  monthBudgetTrackDemandByTxId,
} from './freeGuiltyProgress'
import { isPlannedCashNeedsOrWantsExpense } from './freeWants'
import { fetchAllMonthCloses } from './monthClosesApi'
import { sumMonthIncomeParts } from './moneyPlan'
import { computeGuiltFreePools, type PaydayBucketRef } from './paydayAllocation'
import { getPyfSettings } from './pyfSettingsApi'
import {
  dueBillIdByTxIdFromLogs,
  fetchAllRecurringBillLogs,
  fetchRecurringBillMonthOverridesInRange,
  fetchRecurringBillOccurrenceSkipsInRange,
  fetchRecurringBills,
  isEstimateActiveInMonth,
  indexSkippedOccurrenceKeys,
  type RecurringBill,
  type RecurringBillLog,
  type RecurringBillMonthOverride,
  type RecurringBillOccurrenceSkip,
} from './recurringBillsApi'
import { supabase } from './supabase'
import { fetchTransactions } from './transactionsApi'
import type {
  Bucket,
  Category,
  EfLoanSource,
  MonthClose,
  TransactionWithCategory,
} from './types'

export type EfOwedBySource = {
  buffer: number
  guiltFree: number
  sinkingFund: number
  total: number
}

export const EMPTY_EF_OWED: EfOwedBySource = {
  buffer: 0,
  guiltFree: 0,
  sinkingFund: 0,
  total: 0,
}

export type DerivedEfLoan = {
  transactionId: string
  yearMonth: string
  source: EfLoanSource
  amount: number
  outstanding: number
  occurredOn: string
  sortOrder: number
  createdAt: string
}

/** Transfer into Emergency Fund that can repay loans already open. */
export type EfRepayment = {
  id: string
  amount: number
  description: string
  occurredOn: string
  sortOrder: number
  createdAt: string
}

export type DerivedEfOwed = {
  loans: DerivedEfLoan[]
  bySource: EfOwedBySource
  repayments: EfRepayment[]
  /**
   * Portion of Close Month transfers into Emergency Fund that paid open debt.
   * That cash was already spent, so it stays out of the jar.
   */
  closeDebtCover: number
}

export const EMPTY_DERIVED_EF_OWED: DerivedEfOwed = {
  loans: [],
  bySource: EMPTY_EF_OWED,
  repayments: [],
  closeDebtCover: 0,
}

/** Close Month leftover transfer into Emergency Fund. */
export function isCloseMonthEmergencyTransfer(
  description: string | null | undefined,
): boolean {
  return /^Close Month .+ → Emergency Fund$/.test((description ?? '').trim())
}

/**
 * Ledger balance counts the full Close Month transfer. Subtract the part
 * that paid debt so the jar only keeps leftover that was still unspent.
 */
export function emergencyJarBalance(
  ledgerBalance: number,
  closeDebtCover: number,
): number {
  return Math.round(ledgerBalance) - Math.max(0, Math.round(closeDebtCover))
}

export type EmergencyFundInflowPreview = {
  jarBefore: number
  jarAfter: number
  debtRepaid: number
  availableBefore: number
  availableAfter: number
}

function nextYearMonth(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number)
  const d = new Date(y, m, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function yearMonthsInTransactions(
  transactions: TransactionWithCategory[],
): string[] {
  const set = new Set<string>()
  for (const tx of transactions) {
    if (tx.complete_later) continue
    const ym = String(tx.occurred_on ?? '').slice(0, 7)
    if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym)
  }
  return [...set].sort()
}

function openingCarryByMonth(closes: MonthClose[]): Map<
  string,
  { buffer: number; guiltFree: number }
> {
  const map = new Map<string, { buffer: number; guiltFree: number }>()
  for (const close of closes) {
    map.set(nextYearMonth(close.year_month), {
      buffer: Math.max(0, Math.round(close.opening_buffer_next)),
      guiltFree: Math.max(0, Math.round(close.opening_guilt_free_next)),
    })
  }
  return map
}

function loanAsTx(loan: DerivedEfLoan): TransactionWithCategory {
  return {
    id: loan.transactionId,
    occurred_on: loan.occurredOn,
    sort_order: loan.sortOrder,
    created_at: loan.createdAt,
  } as TransactionWithCategory
}

/**
 * Walk loans and EF inflows in chronological order.
 * A transfer to EF only repays loans that already exist at that moment.
 * Earlier PYF / payday funding is savings in the jar — not a prepayment of
 * later overspend — otherwise owed stays 0 whenever EF was funded.
 * A transfer in the same month does not repay that month's loans. The month's
 * overspend stays open until Close Month, or a transfer in a later month.
 * Leftover inflow after paying open loans is savings, not credit for future loans.
 */
function applyFifoRepayments(
  loans: DerivedEfLoan[],
  repayments: TransactionWithCategory[],
): { loans: DerivedEfLoan[]; appliedById: Map<string, number> } {
  const next = loans.map((loan) => ({ ...loan, outstanding: loan.amount }))
  const appliedById = new Map<string, number>()
  type Event =
    | { kind: 'loan'; loan: DerivedEfLoan; tx: TransactionWithCategory }
    | { kind: 'repay'; tx: TransactionWithCategory; amount: number }
  const events: Event[] = [
    ...next.map((loan) => ({
      kind: 'loan' as const,
      loan,
      tx: loanAsTx(loan),
    })),
    ...repayments.map((tx) => ({
      kind: 'repay' as const,
      tx,
      amount: Math.max(0, Math.round(tx.amount)),
    })),
  ]
  events.sort((a, b) => compareTransactionsChrono(a.tx, b.tx))

  const open: DerivedEfLoan[] = []
  for (const event of events) {
    if (event.kind === 'loan') {
      open.push(event.loan)
      continue
    }
    let left = event.amount
    const repaymentMonth = String(event.tx.occurred_on ?? '').slice(0, 7)
    const settlesThisMonth = isCloseMonthEmergencyTransfer(event.tx.description)
    for (const loan of open) {
      if (left <= 0) break
      if (loan.outstanding <= 0) continue
      if (!settlesThisMonth && loan.yearMonth === repaymentMonth) continue
      const take = Math.min(loan.outstanding, left)
      loan.outstanding -= take
      left -= take
    }
    const applied = event.amount - left
    if (applied > 0) appliedById.set(String(event.tx.id), applied)
  }
  return { loans: next, appliedById }
}

function closeMonthDebtCover(
  repayments: EfRepayment[],
  appliedById: Map<string, number>,
): number {
  let cover = 0
  for (const repayment of repayments) {
    if (!isCloseMonthEmergencyTransfer(repayment.description)) continue
    cover += appliedById.get(repayment.id) ?? 0
  }
  return cover
}

function sumBySource(loans: DerivedEfLoan[]): EfOwedBySource {
  let buffer = 0
  let guiltFree = 0
  let sinkingFund = 0
  for (const loan of loans) {
    const n = Math.max(0, Math.round(loan.outstanding))
    if (n <= 0) continue
    if (loan.source === 'buffer') buffer += n
    else if (loan.source === 'guilt_free') guiltFree += n
    else if (loan.source === 'sinking_fund') sinkingFund += n
  }
  return {
    buffer,
    guiltFree,
    sinkingFund,
    total: buffer + guiltFree + sinkingFund,
  }
}

export function computeDerivedEfOwed(input: {
  transactions: TransactionWithCategory[]
  buckets: Bucket[]
  movements: BucketMovement[]
  emergencyId: string | null
  bills: RecurringBill[]
  logs: RecurringBillLog[]
  overrides: RecurringBillMonthOverride[]
  skips: RecurringBillOccurrenceSkip[]
  categoriesById: Map<string, Category>
  settings: {
    emergencyPct: number
    investmentPct: number
  }
  closes: MonthClose[]
}): DerivedEfOwed {
  const completed = input.transactions.filter((tx) => !tx.complete_later)
  const loans: DerivedEfLoan[] = []
  const sinking = walkBucketLedger(input.buckets, input.movements)
  const checkingIds = checkingBucketIdSet(input.buckets)
  const bucketsById = new Map<string, PaydayBucketRef>(
    input.buckets.map((b) => [
      b.id,
      {
        id: b.id,
        name: b.name,
        kind: b.kind,
        icon: b.icon,
        funding_source: b.funding_source,
        balance: 0,
        target_amount: b.target_amount,
        sort_order: b.sort_order,
        is_active: b.is_active,
        parent_id: b.parent_id,
        category_id: b.category_id,
      },
    ]),
  )
  const dueBillIdByTxId = dueBillIdByTxIdFromLogs(input.logs)
  const carryByMonth = openingCarryByMonth(input.closes)
  const overridesByMonth = new Map<string, RecurringBillMonthOverride[]>()
  for (const row of input.overrides) {
    const list = overridesByMonth.get(row.year_month) ?? []
    list.push(row)
    overridesByMonth.set(row.year_month, list)
  }
  const skipsByMonth = new Map<string, RecurringBillOccurrenceSkip[]>()
  for (const row of input.skips) {
    const list = skipsByMonth.get(row.year_month) ?? []
    list.push(row)
    skipsByMonth.set(row.year_month, list)
  }

  for (const yearMonth of yearMonthsInTransactions(completed)) {
    const monthTxs = completed.filter(
      (tx) => String(tx.occurred_on).slice(0, 7) === yearMonth,
    )
    const monthOverrides = overridesByMonth.get(yearMonth) ?? []
    const overrideByBillId = new Map(
      monthOverrides.map((row) => [row.bill_id, row] as const),
    )
    const skippedOccurrenceKeys = indexSkippedOccurrenceKeys(
      skipsByMonth.get(yearMonth) ?? [],
      {
        bills: input.bills,
        yearMonth,
        overrideByBillId,
      },
    )
    const bills = input.bills.filter((bill) =>
      isEstimateActiveInMonth(bill, yearMonth, overrideByBillId.get(bill.id)),
    )
    const carry = carryByMonth.get(yearMonth) ?? { buffer: 0, guiltFree: 0 }
    const incomeParts = sumMonthIncomeParts(monthTxs)
    const pools = computeGuiltFreePools({
      income: incomeParts.regular,
      bills: input.bills,
      overridesByBillId: overrideByBillId,
      skippedOccurrenceKeys,
      categoriesById: input.categoriesById,
      bucketsById,
      yearMonth,
      emergencyPct: input.settings.emergencyPct,
      investmentPct: input.settings.investmentPct,
      openingBufferCarry: carry.buffer,
      openingGuiltFreeCarry: carry.guiltFree,
    })
    const estimateCoverageKeys = estimateExpenseCoverageKeys(
      bills,
      input.categoriesById,
      (bill) =>
        isPlannedCashNeedsOrWantsExpense(
          bill,
          input.categoriesById,
          bucketsById.values(),
        ),
      bucketsById,
    )
    const demand = monthBudgetTrackDemandByTxId({
      bills,
      overridesByBillId: overrideByBillId,
      skippedOccurrenceKeys,
      categoriesById: input.categoriesById,
      bucketsById,
      yearMonth,
      transactions: monthTxs,
      checkingBucketIds: checkingIds,
      estimateCoverageKeys,
      dueBillIdByTxId,
      sinkingBorrowByTxId: sinking.sinkingBorrowByTxId,
    })
    const monthTxsById = new Map(monthTxs.map((tx) => [tx.id, tx] as const))
    const unplannedBorrows = borrowAmountsExceedingTrackAllowance({
      demandByTxId: demand.unplannedByTxId,
      transactionsById: monthTxsById,
      allowance: pools.unplanned,
    })
    for (const [txId, amount] of unplannedBorrows) {
      const tx = monthTxsById.get(txId)
      if (!tx || amount <= 0) continue
      loans.push({
        transactionId: tx.id,
        yearMonth,
        source: 'guilt_free',
        amount,
        outstanding: amount,
        occurredOn: String(tx.occurred_on),
        sortOrder: Number(tx.sort_order ?? 0),
        createdAt: String(tx.created_at ?? ''),
      })
    }
  }

  const repaymentTxs = completed.filter(
    (tx) =>
      tx.type === 'transfer' &&
      input.emergencyId != null &&
      tx.to_bucket_id === input.emergencyId &&
      tx.amount > 0,
  )
  const fifo = applyFifoRepayments(loans, repaymentTxs)
  const repayments = repaymentTxs.map(toEfRepayment)
  return {
    loans: fifo.loans,
    bySource: sumBySource(fifo.loans),
    repayments,
    closeDebtCover: closeMonthDebtCover(repayments, fifo.appliedById),
  }
}

function toEfRepayment(tx: TransactionWithCategory): EfRepayment {
  return {
    id: tx.id,
    amount: Math.max(0, Math.round(tx.amount)),
    description: tx.description ?? '',
    occurredOn: String(tx.occurred_on),
    sortOrder: Number(tx.sort_order ?? 0),
    createdAt: String(tx.created_at ?? ''),
  }
}

function repaymentAsTx(repayment: EfRepayment): TransactionWithCategory {
  return {
    id: repayment.id,
    type: 'transfer',
    amount: repayment.amount,
    description: repayment.description,
    occurred_on: repayment.occurredOn,
    sort_order: repayment.sortOrder,
    created_at: repayment.createdAt,
  } as TransactionWithCategory
}

/**
 * Close Month leftover allocated to Emergency Fund.
 * The transfer is ordered after anything already on `occurredOn`.
 * Cash that pays open debt does not enter the jar. Only the surplus does.
 * Debt still clears, so Available rises by the full allocation.
 */
export function previewEmergencyFundInflow(input: {
  balance: number
  loans: DerivedEfLoan[]
  repayments: EfRepayment[]
  amount: number
  occurredOn: string
}): EmergencyFundInflowPreview {
  const jarBefore = Math.round(input.balance)
  const amount = Math.max(0, Math.round(input.amount))
  const existing = input.repayments.map(repaymentAsTx)
  const before = applyFifoRepayments(input.loans, existing)
  const after = applyFifoRepayments(input.loans, [
    ...existing,
    repaymentAsTx({
      id: '__ef_inflow_preview__',
      amount,
      description: 'Close Month preview → Emergency Fund',
      occurredOn: input.occurredOn,
      sortOrder: 1_000_000_000,
      createdAt: '9999-12-31T23:59:59.999Z',
    }),
  ])
  const owedBefore = sumBySource(before.loans).total
  const owedAfter = sumBySource(after.loans).total
  const debtRepaid = Math.max(0, owedBefore - owedAfter)
  const jarAfter = jarBefore + amount - debtRepaid
  return {
    jarBefore,
    jarAfter,
    debtRepaid,
    availableBefore: Math.max(0, jarBefore - owedBefore),
    availableAfter: Math.max(0, jarAfter - owedAfter),
  }
}

function mapCategoryRow(row: Record<string, unknown>): Category {
  return {
    id: String(row.id),
    name: String(row.name),
    type: row.type as Category['type'],
    icon: String(row.icon ?? '🏷️'),
    sort_order: Number(row.sort_order ?? 0),
    is_active: Boolean(row.is_active),
    parent_id: (row.parent_id as string | null) ?? null,
  }
}

/** Load everything owed needs and compute on the fly. */
export async function fetchDerivedEfOwed(): Promise<DerivedEfOwed> {
  const [buckets, movements, transactions, bills, logs, closes, settings, catRes] =
    await Promise.all([
      fetchBuckets({ includeInactive: true }),
      fetchBucketMovements(),
      fetchTransactions({ start: '2000-01-01', end: '2099-12-31' }),
      fetchRecurringBills({ includeInactive: true }).catch(() => [] as RecurringBill[]),
      fetchAllRecurringBillLogs().catch(() => [] as RecurringBillLog[]),
      fetchAllMonthCloses(),
      getPyfSettings(),
      supabase.from('categories').select('*'),
    ])

  if (catRes.error) throw new Error(catRes.error.message)
  const categoriesById = new Map<string, Category>()
  for (const row of catRes.data ?? []) {
    const cat = mapCategoryRow(row as Record<string, unknown>)
    categoriesById.set(cat.id, cat)
  }

  const months = yearMonthsInTransactions(transactions)
  const startYm = months[0] ?? '2000-01'
  const endYm = months[months.length - 1] ?? '2099-12'
  const [overrides, skips] = await Promise.all([
    fetchRecurringBillMonthOverridesInRange(startYm, endYm),
    fetchRecurringBillOccurrenceSkipsInRange(startYm, endYm),
  ])

  const emergency = buckets.find((b) => b.kind === 'emergency') ?? null
  return computeDerivedEfOwed({
    transactions,
    buckets,
    movements,
    emergencyId: emergency?.id ?? null,
    bills,
    logs,
    overrides,
    skips,
    categoriesById,
    settings: {
      emergencyPct: settings.emergency_fund_pct,
      investmentPct: settings.investment_pct,
    },
    closes,
  })
}
