import { createTransaction } from './transactionsApi'
import type { MonthCloseAllocation, Owner } from './types'

/** Default the full surplus to Unplanned. Emergency Fund and Investment start at 0. */
export function defaultSinkingAllocation(amount: number): MonthCloseAllocation {
  const n = Math.max(0, Math.round(amount))
  if (n <= 0) return { ef: 0, investment: 0, buffer: 0, guiltFree: 0 }
  return { ef: 0, investment: 0, buffer: 0, guiltFree: n }
}

/** Surplus above target (display balance is already floored at 0). */
export function sinkingSurplus(balance: number, target: number): number {
  return Math.max(0, Math.round(balance) - Math.max(0, Math.round(target)))
}

/** Move part of a sinking bucket to Emergency Fund, Investment, or Unplanned. */
export async function executeSinkingAllocation(input: {
  bucketId: string
  bucketName: string
  allocation: MonthCloseAllocation
  occurredOn: string
  owner: Owner
  emergencyId: string
  investmentId: string
}): Promise<{ toEf: number }> {
  const baseDesc = `Allocate · ${input.bucketName}`
  let toEf = 0

  if (input.allocation.ef > 0) {
    await createTransaction({
      type: 'transfer',
      category_id: null,
      from_bucket_id: input.bucketId,
      to_bucket_id: input.emergencyId,
      amount: input.allocation.ef,
      description: `${baseDesc} → Emergency Fund`,
      owner: input.owner,
      circle: 'hd_family',
      occurred_on: input.occurredOn,
      is_recurring: false,
      complete_later: false,
    })
    toEf = input.allocation.ef
  }
  if (input.allocation.investment > 0) {
    await createTransaction({
      type: 'transfer',
      category_id: null,
      from_bucket_id: input.bucketId,
      to_bucket_id: input.investmentId,
      amount: input.allocation.investment,
      description: `${baseDesc} → Investment Transit`,
      owner: input.owner,
      circle: 'hd_family',
      occurred_on: input.occurredOn,
      is_recurring: false,
      complete_later: false,
    })
  }
  if (input.allocation.guiltFree > 0) {
    await createTransaction({
      type: 'transfer',
      category_id: null,
      from_bucket_id: input.bucketId,
      to_bucket_id: null,
      amount: input.allocation.guiltFree,
      description: `${baseDesc} → Unplanned`,
      owner: input.owner,
      circle: 'hd_family',
      occurred_on: input.occurredOn,
      is_recurring: false,
      complete_later: false,
    })
  }
  return { toEf }
}
