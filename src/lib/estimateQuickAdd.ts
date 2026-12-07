import { DEFAULT_EMPTY_NOTE } from './format'
import type { RecurringBill } from './recurringBillsApi'
import type { BucketWithBalance, Circle, Owner } from './types'

/** Passed in router state when a sinking-fund row opens Add Estimate. */
export type EstimateQuickAddDraft = {
  type: 'transfer' | 'expense'
  /** Sinking fund row to return to after Back or Save. */
  bucketId?: string
  toBucketId?: string
  categoryId?: string | null
  /**
   * Expense only. Copied from the fund's transfer note.
   * Blank when that note was left empty.
   */
  note?: string
  /** Expense only. Copied from the same transfer line. */
  amount?: number
  owner?: Owner
  circle?: Circle
}

export const ESTIMATE_QUICK_ADD_STATE_KEY = 'estimateQuickAdd'

/** Router state on Savings Buckets after leaving a sinking-fund quick add. */
export const BUCKET_QUICK_ADD_RETURN_KEY = 'highlightBucketId'

export function readEstimateQuickAddDraft(
  state: unknown,
): EstimateQuickAddDraft | null {
  if (!state || typeof state !== 'object') return null
  const draft = (state as Record<string, unknown>)[ESTIMATE_QUICK_ADD_STATE_KEY]
  if (!draft || typeof draft !== 'object') return null
  return draft as EstimateQuickAddDraft
}

export function readBucketQuickAddReturnId(state: unknown): string | null {
  if (!state || typeof state !== 'object') return null
  const id = (state as Record<string, unknown>)[BUCKET_QUICK_ADD_RETURN_KEY]
  return typeof id === 'string' && id.length > 0 ? id : null
}

function meaningfulNote(name: string | null | undefined): string {
  const trimmed = name?.trim() ?? ''
  if (!trimmed || trimmed === DEFAULT_EMPTY_NOTE) return ''
  return trimmed
}

/**
 * What the row's add button should open.
 * Missing transfer wins, including when the expense line is also missing.
 * Returns null when both Cashflow Estimate lines already exist.
 */
export function sinkingEstimateQuickAddDraft(
  bucket: Pick<BucketWithBalance, 'id' | 'kind' | 'category_id' | 'funding_source'>,
  bills: readonly RecurringBill[],
  options?: { isParent?: boolean },
): EstimateQuickAddDraft | null {
  if (bucket.kind !== 'sinking' || options?.isParent) return null

  const missingTransfer =
    bucket.funding_source !== 'bonus' &&
    !bills.some(
      (bill) =>
        bill.is_active &&
        bill.type === 'transfer' &&
        bill.to_bucket_id === bucket.id,
    )
  if (missingTransfer) {
    return { type: 'transfer', bucketId: bucket.id, toBucketId: bucket.id }
  }

  const missingExpense =
    !bucket.category_id ||
    !bills.some(
      (bill) =>
        bill.is_active &&
        bill.type === 'expense' &&
        bill.category_id === bucket.category_id,
    )
  if (!missingExpense) return null

  const transfers = bills.filter(
    (bill) =>
      bill.is_active &&
      bill.type === 'transfer' &&
      bill.to_bucket_id === bucket.id,
  )
  const source =
    transfers.find((bill) => meaningfulNote(bill.name)) ?? transfers[0]
  if (!source) {
    return {
      type: 'expense',
      bucketId: bucket.id,
      categoryId: bucket.category_id,
      note: '',
    }
  }
  return {
    type: 'expense',
    bucketId: bucket.id,
    categoryId: bucket.category_id,
    note: meaningfulNote(source.name),
    amount: Math.max(0, Math.round(source.amount)),
    owner: source.owner,
    circle: source.circle,
  }
}
