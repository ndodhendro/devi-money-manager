import {
  effectiveAmount,
  estimateOccurrenceCount,
  estimatePlannedOccurrenceCount,
  type RecurringBill,
  type RecurringBillMonthOverride,
} from './recurringBillsApi'
import {
  buildMoneyPlan,
  resolveEstimateAmount,
  type ResolveEstimateAmountCtx,
} from './moneyPlan'
import {
  monthCursorKey,
  shiftMonthCursor,
  type MonthCursor,
} from './monthCursor'
import {
  type Bucket,
  type Category,
  type TransactionWithCategory,
} from './types'

/** Minimal bucket fields for transfer classification + sort. */
export type BucketBudgetRef = Pick<
  Bucket,
  'kind' | 'name' | 'is_active' | 'category_id' | 'funding_source'
>

/**
 * Monthly-plan transfer into a sinking fund.
 * Emergency/investment and (by default) bonus-funded sinking are excluded —
 * bonus sinking is filled from THR / Performance Bonus, not this month's plan.
 * Pass `includeBonusFunded` for History Planned/Unplanned only.
 */
export function isPlannedSinkingTransfer(
  toBucketId: string | null,
  bucketsById: Map<string, BucketBudgetRef>,
  options?: { includeBonusFunded?: boolean },
): boolean {
  if (!toBucketId) return false
  const bucket = bucketsById.get(toBucketId)
  if (!bucket || bucket.kind !== 'sinking') return false
  if (!options?.includeBonusFunded && bucket.funding_source === 'bonus') {
    return false
  }
  return true
}

/**
 * Payday / Settings ceilings / Estimate Progress ignore estimates into
 * inactive (hidden) sinking funds — same rule as Settings bucket list.
 */
export function isActivePlannedSinkingTransfer(
  toBucketId: string | null,
  bucketsById: Map<string, BucketBudgetRef>,
): boolean {
  if (!toBucketId) return false
  const bucket = bucketsById.get(toBucketId)
  if (!bucket || bucket.is_active === false) return false
  return isPlannedSinkingTransfer(toBucketId, bucketsById)
}

/**
 * Schedule allowed in Planned Needs / Planned Wants expenses
 * (avoids double-count with sinking funds).
 * - Non-recurring estimates
 * - Weekly / every 2 weeks
 * - Monthly (every 1 month)
 * Multi-month recurring expenses (2m, 6m, yearly, …) are excluded — those
 * are funded via sinking-fund transfer estimates instead.
 * Transfers always pass (caller still requires Needs/Wants sinking destination).
 * Expense estimates on a sinking-linked subcategory are a separate gate —
 * see `countsTowardPlannedNeedsWants`.
 */
export function isPlannedNeedsSchedule(
  bill: Pick<
    RecurringBill,
    'type' | 'is_recurring' | 'interval_unit' | 'interval_months'
  >,
): boolean {
  if (bill.type === 'transfer') return true
  if (bill.type !== 'expense') return false
  if (!bill.is_recurring) return true
  if (bill.interval_unit === 'week') {
    return bill.interval_months === 1 || bill.interval_months === 2
  }
  return bill.interval_months <= 1
}

type SinkingLinkBucket = Pick<Bucket, 'kind' | 'is_active' | 'category_id'>

/** True when an active sinking fund is linked to this expense category. */
export function categoryHasActiveSinkingFund(
  categoryId: string | null | undefined,
  buckets?: Iterable<SinkingLinkBucket>,
): boolean {
  if (!categoryId || !buckets) return false
  for (const bucket of buckets) {
    if (
      bucket.is_active &&
      bucket.kind === 'sinking' &&
      bucket.category_id === categoryId
    ) {
      return true
    }
  }
  return false
}

/**
 * Expense estimates on a subcategory with a linked sinking fund are spent
 * from that envelope, not this month's Planned Needs/Wants cash.
 */
export function isSinkingFundedExpenseEstimate(
  bill: Pick<RecurringBill, 'type' | 'category_id'>,
  buckets?: Iterable<SinkingLinkBucket>,
): boolean {
  return (
    bill.type === 'expense' &&
    categoryHasActiveSinkingFund(bill.category_id, buckets)
  )
}

/**
 * Whether this estimate consumes Planned Needs / Planned Wants cash.
 * Same schedule as `isPlannedNeedsSchedule`, plus sinking-linked expenses
 * are excluded (the monthly hit is the transfer into that sinking fund).
 */
export function countsTowardPlannedNeedsWants(
  bill: Pick<
    RecurringBill,
    | 'type'
    | 'is_recurring'
    | 'interval_unit'
    | 'interval_months'
    | 'category_id'
  >,
  buckets?: Iterable<SinkingLinkBucket>,
): boolean {
  if (!isPlannedNeedsSchedule(bill)) return false
  return !isSinkingFundedExpenseEstimate(bill, buckets)
}

/** Expense estimates that fill Planned cash lines. */
export function isPlannedCashNeedsOrWantsExpense(
  bill: RecurringBill,
  _categoriesById: Map<string, Category>,
  buckets?: Iterable<SinkingLinkBucket>,
): boolean {
  if (bill.type !== 'expense') return false
  return countsTowardPlannedNeedsWants(bill, buckets)
}

/** YYYY-MM-DD of the Monday that starts the week containing `isoDate`. */
export function mondayOf(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  // JS: 0=Sun … 6=Sat → days since Monday
  const day = date.getDay()
  const sinceMonday = day === 0 ? 6 : day - 1
  date.setDate(date.getDate() - sinceMonday)
  return toIsoDate(date)
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  date.setDate(date.getDate() + days)
  return toIsoDate(date)
}

function toIsoDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Month that funds this Mon–Sun week (month containing the Monday). */
export function fundingMonthOfWeek(weekMonday: string): MonthCursor {
  const [y, m] = weekMonday.split('-').map(Number)
  return { year: y, month: m - 1 }
}

/** Mondays whose date falls inside the calendar month (one full share each). */
export function listMonthFundedWeekMondays(cursor: MonthCursor): string[] {
  const ym = monthCursorKey(cursor)
  const first = `${ym}-01`
  const lastDay = new Date(cursor.year, cursor.month + 1, 0).getDate()
  const last = `${ym}-${String(lastDay).padStart(2, '0')}`
  const mondays: string[] = []
  let monday = mondayOf(first)
  // Walk until past month end; keep Mondays that fall inside the month.
  while (monday <= last) {
    if (monday >= first && monday <= last) mondays.push(monday)
    monday = addDaysIso(monday, 7)
  }
  return mondays
}

/** Inclusive chain of week Mondays from `fromMonday` through `toMonday`. */
export function iterWeekMondays(
  fromMonday: string,
  toMonday: string,
): string[] {
  if (fromMonday > toMonday) return []
  const out: string[] = []
  let cur = fromMonday
  while (cur <= toMonday) {
    out.push(cur)
    cur = addDaysIso(cur, 7)
  }
  return out
}

/** Row tag for Settings Cashflow Estimates sort order. */
export type EstimatePlanTag = 'emergency' | 'investment'

/** Sort: Emergency → Investment → other. */
export function estimatePlanTagSortRank(tag: EstimatePlanTag | null): number {
  if (tag === 'emergency') return 0
  if (tag === 'investment') return 1
  return 2
}

/**
 * Tag for Settings Cashflow Estimates list sorting.
 * Transfer → Emergency or Investment destination. Expenses stay untagged.
 */
export function estimatePlanTag(
  bill: Pick<RecurringBill, 'type' | 'to_bucket_id'>,
  _categoriesById: Map<string, Category>,
  bucketsById?: Map<string, BucketBudgetRef>,
): EstimatePlanTag | null {
  if (bill.type !== 'transfer' || !bucketsById || !bill.to_bucket_id) return null
  const bucket = bucketsById.get(bill.to_bucket_id)
  if (!bucket) return null
  if (bucket.kind === 'emergency') return 'emergency'
  if (bucket.kind === 'investment') return 'investment'
  return null
}

/**
 * Expense or sinking-fund transfer that belongs on the single Planned ceiling.
 * PYF (emergency / investment) and bonus-funded sinking stay outside it.
 */
export function isPlannedMonthBill(
  bill: Pick<
    RecurringBill,
    | 'is_active'
    | 'type'
    | 'is_recurring'
    | 'interval_unit'
    | 'interval_months'
    | 'category_id'
    | 'to_bucket_id'
  >,
  bucketsById?: Map<string, BucketBudgetRef>,
): boolean {
  if (!bill.is_active) return false
  if (!countsTowardPlannedNeedsWants(bill, bucketsById?.values())) return false
  if (bill.type === 'expense') return true
  if (bill.type === 'transfer' && bucketsById) {
    return isActivePlannedSinkingTransfer(bill.to_bucket_id, bucketsById)
  }
  return false
}

/**
 * Planned ceiling for a YYYY-MM from Cashflow Estimates:
 * expense lines on the short schedule, plus transfers into non-bonus sinking
 * funds. The typed amount is the full line ceiling (any cushion lives there).
 * Skips do not shrink Month Budget leftover; pass `undefined` to ignore skips.
 * Multi-month recurring expenses and expenses on a sinking-linked subcategory
 * are excluded — those use the sinking envelope.
 * Income and PYF (emergency/investment) transfers are excluded.
 */
export function sumPlanned(
  bills: RecurringBill[],
  overridesByBillId: Map<string, RecurringBillMonthOverride>,
  _categoriesById: Map<string, Category>,
  yearMonth: string,
  skippedOccurrenceKeys?: Set<string>,
  bucketsById?: Map<string, BucketBudgetRef>,
): number {
  let sum = 0
  for (const bill of bills) {
    if (!bill.is_active) continue
    if (!isPlannedMonthBill(bill, bucketsById)) continue
    const override = overridesByBillId.get(bill.id)
    const count =
      skippedOccurrenceKeys === undefined
        ? estimatePlannedOccurrenceCount(bill, yearMonth, override)
        : estimateOccurrenceCount(
            bill,
            yearMonth,
            override,
            skippedOccurrenceKeys,
          )
    if (count === 0) continue
    sum += bill.amount * count
  }
  return sum
}

const EMPTY_MONTH_OVERRIDES = new Map<string, RecurringBillMonthOverride>()

export type PlannedCeilingInput = {
  bills: RecurringBill[]
  categoriesById: Map<string, Category>
  bucketsById: Map<string, BucketBudgetRef>
  yearMonth: string
}

/**
 * Planned plafond for a month.
 * Template amount × occurrences; skips and month overrides are ignored.
 */
export function plannedCeiling(input: PlannedCeilingInput): number {
  return sumPlanned(
    input.bills,
    EMPTY_MONTH_OVERRIDES,
    input.categoriesById,
    input.yearMonth,
    undefined,
    input.bucketsById,
  )
}

/**
 * Planned lines that still have to be paid if income stops.
 * Estimates marked not essential stay in `plannedCeiling` and drop out here.
 */
export function essentialPlannedCeiling(input: PlannedCeilingInput): number {
  return sumPlanned(
    input.bills.filter((bill) => bill.essential !== false),
    EMPTY_MONTH_OVERRIDES,
    input.categoriesById,
    input.yearMonth,
    undefined,
    input.bucketsById,
  )
}

/** @deprecated Use plannedCeiling. */
export const plannedNeedsCeiling = plannedCeiling

/** Actual transfers into non-bonus sinking funds. */
export function sumPlannedSinkingTransferActuals(
  transactions: TransactionWithCategory[],
  bucketsById: Map<string, BucketBudgetRef>,
): number {
  let sum = 0
  for (const tx of transactions) {
    if (tx.type !== 'transfer' || tx.complete_later) continue
    if (!isPlannedSinkingTransfer(tx.to_bucket_id, bucketsById)) continue
    sum += tx.amount
  }
  return sum
}

export type EstimateMonthTotals = {
  expense: number
  income: number
  transfer: number
}

/**
 * Cashflow estimate totals by transaction type (occurrence-weighted).
 * Expense lines use the same short schedule as Payday Planned Needs/Wants
 * (non-recurring / weekly / biweekly / monthly) so multi-month expenses
 * and sinking-linked expenses are not double-counted against income.
 * Income and transfer lines are unchanged (transfers still include sinking).
 */
export function sumEstimateTotalsByType(
  bills: RecurringBill[],
  overridesByBillId: Map<string, RecurringBillMonthOverride>,
  yearMonth: string,
  skippedOccurrenceKeys?: Set<string>,
  amountCtx?: ResolveEstimateAmountCtx,
  buckets?: Iterable<SinkingLinkBucket>,
): EstimateMonthTotals {
  const totals: EstimateMonthTotals = {
    expense: 0,
    income: 0,
    transfer: 0,
  }
  // Copy once. A Map iterator is spent after the first bill, which counted
  // later sinking-linked expenses in This Month Totals.
  const bucketList = buckets ? [...buckets] : undefined
  for (const bill of bills) {
    if (!bill.is_active) continue
    // Align expense aggregate with Payday — list rows still show all due items.
    if (
      bill.type === 'expense' &&
      !countsTowardPlannedNeedsWants(bill, bucketList)
    ) {
      continue
    }
    const override = overridesByBillId.get(bill.id)
    const count = estimateOccurrenceCount(
      bill,
      yearMonth,
      override,
      skippedOccurrenceKeys,
    )
    if (count === 0) continue
    const unit = amountCtx
      ? resolveEstimateAmount(bill, override, amountCtx)
      : effectiveAmount(bill, override)
    const amount = unit * count
    if (bill.type === 'expense') totals.expense += amount
    else if (bill.type === 'income') totals.income += amount
    else totals.transfer += amount
  }
  return totals
}

export function isFreeWantsExpense(tx: TransactionWithCategory): boolean {
  if (tx.type !== 'expense') return false
  if (tx.complete_later) return false
  if (tx.is_recurring) return false
  return Boolean(tx.category_id)
}

export function wantsBudgetForMonth(
  income: number,
  emergencyPct: number,
  investmentPct: number,
  plannedNeeds: number,
): number {
  return buildMoneyPlan({
    income,
    emergencyPct,
    investmentPct,
    plannedNeeds,
    needsActual: 0,
    wantsActual: 0,
    emergencyActual: 0,
    investmentActual: 0,
  }).wantsBudget
}

export interface FreeWantsWeek {
  weekMonday: string
  weekSunday: string
  fundingYearMonth: string
  base: number
  carryIn: number
  available: number
  spent: number
  carryOut: number
}

export interface FreeWantsMonthSummary {
  yearMonth: string
  wantsBudget: number
  committed: number
  freeBudget: number
  freeSpent: number
  /** Carry into the first week funded by this month (may be from prior month). */
  carryIntoMonth: number
  /** Week to highlight for the pager month. */
  focusWeek: FreeWantsWeek | null
  weeks: FreeWantsWeek[]
}

export interface BuildFreeWantsPaceInput {
  /** Months from lookback start through viewed month (inclusive), oldest first. */
  months: MonthCursor[]
  /** Income totals keyed by YYYY-MM. */
  incomeByMonth: Map<string, number>
  /** Committed wants keyed by YYYY-MM. */
  committedByMonth: Map<string, number>
  freeSpendTxs: TransactionWithCategory[]
  emergencyPct: number
  investmentPct: number
  plannedNeeds: number
  /** Month the UI is viewing. */
  viewMonth: MonthCursor
  /** Today YYYY-MM-DD — used when viewMonth is current. */
  today: string
}

function spentInWeek(
  txs: TransactionWithCategory[],
  weekMonday: string,
  weekSunday: string,
): number {
  let sum = 0
  for (const tx of txs) {
    if (!isFreeWantsExpense(tx)) continue
    if (tx.occurred_on < weekMonday || tx.occurred_on > weekSunday) continue
    sum += tx.amount
  }
  return sum
}

/**
 * Continuous Mon–Sun free-wants pace with surplus/deficit carry across weeks
 * and months. Opening carry at the first week is 0.
 */
export function buildFreeWantsPace(
  input: BuildFreeWantsPaceInput,
): FreeWantsMonthSummary | null {
  const { months } = input
  if (months.length === 0) return null

  const freeBudgetByMonth = new Map<string, number>()
  const weekCountByMonth = new Map<string, number>()
  const baseByMonday = new Map<string, number>()

  for (const cursor of months) {
    const ym = monthCursorKey(cursor)
    const income = input.incomeByMonth.get(ym) ?? 0
    const wantsBudget = wantsBudgetForMonth(
      income,
      input.emergencyPct,
      input.investmentPct,
      input.plannedNeeds,
    )
    const committed = input.committedByMonth.get(ym) ?? 0
    const freeBudget = Math.max(0, wantsBudget - committed)
    freeBudgetByMonth.set(ym, freeBudget)

    const mondays = listMonthFundedWeekMondays(cursor)
    weekCountByMonth.set(ym, mondays.length)
    const n = mondays.length
    const base = n > 0 ? freeBudget / n : 0
    for (const monday of mondays) {
      baseByMonday.set(monday, base)
    }
  }

  const firstCursor = months[0]
  const lastCursor = months[months.length - 1]
  const firstYm = monthCursorKey(firstCursor)
  const lastYm = monthCursorKey(lastCursor)
  const firstMonday = listMonthFundedWeekMondays(firstCursor)[0]
    ?? mondayOf(`${firstYm}-01`)
  const lastMonthMondays = listMonthFundedWeekMondays(lastCursor)
  const lastMonday =
    lastMonthMondays[lastMonthMondays.length - 1]
    ?? mondayOf(`${lastYm}-28`)

  // Also include any week that has free spend before first funded Monday.
  let chainStart = firstMonday
  for (const tx of input.freeSpendTxs) {
    if (!isFreeWantsExpense(tx)) continue
    const m = mondayOf(tx.occurred_on)
    if (m < chainStart) chainStart = m
  }

  const weekMondays = iterWeekMondays(chainStart, lastMonday)
  const weeks: FreeWantsWeek[] = []
  let carry = 0

  for (const weekMonday of weekMondays) {
    const weekSunday = addDaysIso(weekMonday, 6)
    const funding = fundingMonthOfWeek(weekMonday)
    const fundingYearMonth = monthCursorKey(funding)
    const base = baseByMonday.get(weekMonday) ?? 0
    const carryIn = carry
    const available = base + carryIn
    const spent = spentInWeek(input.freeSpendTxs, weekMonday, weekSunday)
    const carryOut = available - spent
    weeks.push({
      weekMonday,
      weekSunday,
      fundingYearMonth,
      base,
      carryIn,
      available,
      spent,
      carryOut,
    })
    carry = carryOut
  }

  const viewYm = monthCursorKey(input.viewMonth)
  const viewWeeks = weeks.filter((w) => w.fundingYearMonth === viewYm)
  const income = input.incomeByMonth.get(viewYm) ?? 0
  const wantsBudget = wantsBudgetForMonth(
    income,
    input.emergencyPct,
    input.investmentPct,
    input.plannedNeeds,
  )
  const committed = input.committedByMonth.get(viewYm) ?? 0
  const freeBudget = freeBudgetByMonth.get(viewYm) ?? 0
  // Free spend in view month can also fall on a week funded by prior month
  // (Sun still in view month but Monday previous). Count all free spend in month.
  let freeSpentInCalendarMonth = 0
  const monthStart = `${viewYm}-01`
  const lastDay = new Date(
    input.viewMonth.year,
    input.viewMonth.month + 1,
    0,
  ).getDate()
  const monthEnd = `${viewYm}-${String(lastDay).padStart(2, '0')}`
  for (const tx of input.freeSpendTxs) {
    if (!isFreeWantsExpense(tx)) continue
    if (tx.occurred_on < monthStart || tx.occurred_on > monthEnd) continue
    freeSpentInCalendarMonth += tx.amount
  }

  const carryIntoMonth =
    viewWeeks.length > 0 ? viewWeeks[0].carryIn : 0

  const isViewCurrent =
    monthCursorKey(input.viewMonth) ===
    monthCursorKey({
      year: Number(input.today.slice(0, 4)),
      month: Number(input.today.slice(5, 7)) - 1,
    })

  let focusWeek: FreeWantsWeek | null = null
  if (isViewCurrent) {
    const todayMonday = mondayOf(input.today)
    focusWeek =
      weeks.find((w) => w.weekMonday === todayMonday)
      ?? viewWeeks[viewWeeks.length - 1]
      ?? null
  } else {
    focusWeek = viewWeeks[viewWeeks.length - 1] ?? null
  }

  return {
    yearMonth: viewYm,
    wantsBudget,
    committed,
    freeBudget,
    freeSpent: freeSpentInCalendarMonth,
    carryIntoMonth,
    focusWeek,
    weeks: viewWeeks,
  }
}

/** Lookback start: 24 months before `cursor`, oldest first through `cursor`. */
export function freeWantsLookbackMonths(cursor: MonthCursor): MonthCursor[] {
  const months: MonthCursor[] = []
  for (let i = 24; i >= 0; i--) {
    months.push(shiftMonthCursor(cursor, -i))
  }
  return months
}

/** Group overrides by year_month → bill_id. */
export function groupOverridesByMonth(
  overrides: RecurringBillMonthOverride[],
): Map<string, Map<string, RecurringBillMonthOverride>> {
  const byMonth = new Map<string, Map<string, RecurringBillMonthOverride>>()
  for (const o of overrides) {
    let byBill = byMonth.get(o.year_month)
    if (!byBill) {
      byBill = new Map()
      byMonth.set(o.year_month, byBill)
    }
    byBill.set(o.bill_id, o)
  }
  return byMonth
}
