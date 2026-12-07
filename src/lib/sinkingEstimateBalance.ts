import { clampIntervalEvery, type RecurringBill } from './recurringBillsApi'

/** Fields needed to turn a Cashflow Estimate line into a yearly rate. */
export type EstimateRateBill = Pick<
  RecurringBill,
  'amount' | 'is_recurring' | 'interval_unit' | 'interval_months'
>

export type SinkingEstimateRateGap = {
  /** Rounded rupiah per year from active transfers into the fund. */
  transferPerYear: number
  /** Rounded rupiah per year from active expenses on the fund's category. */
  expensePerYear: number
}

type Fraction = { n: number; d: number }

function gcd(a: number, b: number): number {
  let x = Math.abs(a)
  let y = Math.abs(b)
  while (y) {
    const t = x % y
    x = y
    y = t
  }
  return x || 1
}

function addFraction(left: Fraction, right: Fraction): Fraction {
  const n = left.n * right.d + right.n * left.d
  const d = left.d * right.d
  const g = gcd(n, d)
  return { n: n / g, d: d / g }
}

/**
 * Yearly rupiah as a reduced fraction.
 * Non-recurring lines are monthly estimates (× 12).
 * Weeks use 52 / every. Months use 12 / every.
 */
function yearlyFraction(bill: EstimateRateBill): Fraction {
  const amount = Math.max(0, Math.round(bill.amount))
  if (!bill.is_recurring) return { n: amount * 12, d: 1 }
  const every = clampIntervalEvery(bill.interval_unit, bill.interval_months)
  if (bill.interval_unit === 'week') return { n: amount * 52, d: every }
  return { n: amount * 12, d: every }
}

/** Rounded rupiah per year across these estimate lines. */
export function estimatePerYear(bills: readonly EstimateRateBill[]): number {
  let total: Fraction = { n: 0, d: 1 }
  for (const bill of bills) {
    total = addFraction(total, yearlyFraction(bill))
  }
  if (total.d === 0) return 0
  return Math.round(total.n / total.d)
}

/**
 * Both sides must already exist. Returns the two yearly rates when they
 * differ; null when either side is missing or the rates match.
 */
export function sinkingEstimateRateGap(
  transfers: readonly EstimateRateBill[],
  expenses: readonly EstimateRateBill[],
): SinkingEstimateRateGap | null {
  if (transfers.length === 0 || expenses.length === 0) return null
  const transferPerYear = estimatePerYear(transfers)
  const expensePerYear = estimatePerYear(expenses)
  if (transferPerYear === expensePerYear) return null
  return { transferPerYear, expensePerYear }
}
