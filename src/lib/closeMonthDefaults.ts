/**
 * Close Month leftover: one pool split across Emergency Fund, Investment,
 * and Unplanned. Amounts must sum to the leftover. Buffer stays 0.
 */

import type { MonthCloseAllocation } from './types'

export const ZERO_CLOSE_ALLOC: MonthCloseAllocation = {
  ef: 0,
  investment: 0,
  buffer: 0,
  guiltFree: 0,
}

export function allocationSum(a: MonthCloseAllocation): number {
  return Math.round(a.ef + a.investment + a.buffer + a.guiltFree)
}

/**
 * Default the full leftover to Emergency Fund, even when nothing is owed.
 * Investment and Unplanned start at 0. The user can move amounts.
 */
export function defaultCloseAllocation(leftover: number): MonthCloseAllocation {
  const remaining = Math.max(0, Math.round(leftover))
  if (remaining <= 0) return { ...ZERO_CLOSE_ALLOC }
  return {
    ef: remaining,
    investment: 0,
    buffer: 0,
    guiltFree: 0,
  }
}
