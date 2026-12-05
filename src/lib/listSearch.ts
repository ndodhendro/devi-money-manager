import {
  HISTORY_OVERSPEND_LABEL,
  HISTORY_PLAN_KIND_LABELS,
  type HistoryPlanKind,
} from './freeGuiltyProgress'
import { formatNumber, formatRupiah, noteOrDefault } from './format'
import {
  BUCKET_KIND_LABELS,
  CIRCLE_LABELS,
  AMOUNTS_DIFFER_LABEL,
  FUNDED_FROM_BONUS_LABEL,
  MISSED_TRANSFER_LABEL,
  NO_EXPENSE_LABEL,
  NO_TRANSFER_LABEL,
  OWNER_LABELS,
  SINKING_FUNDING_SOURCE_LABELS,
  categoryDisplayParts,
  formatTransferLabel,
  formatTransferToLabel,
  isCircle,
  isOwner,
  type BucketKind,
  type TransactionWithCategory,
} from './types'
import type { RecurringBillDisplayParts } from './recurringBillDisplay'
import {
  sinkingPaceSearchParts,
  type SinkingPaceStatus,
} from './sinkingFundPace'

export function normalizeSearchQuery(query: string): string {
  return query.trim().toLowerCase()
}

export function isBlankSearch(query: string): boolean {
  return normalizeSearchQuery(query).length === 0
}

function tokenMatches(haystack: string, token: string): boolean {
  if (haystack.includes(token)) return true
  const tokenDigits = token.replace(/\D/g, '')
  if (tokenDigits.length === 0) return false
  const hayDigits = haystack.replace(/\D/g, '')
  return hayDigits.includes(tokenDigits)
}

/**
 * Partial match: every whitespace-separated token must appear in the joined
 * haystack (substring), or as digits-only for amount-style queries.
 */
export function matchesSearchText(
  query: string,
  ...parts: Array<string | number | null | undefined | false>
): boolean {
  const q = normalizeSearchQuery(query)
  if (!q) return true

  const haystack = parts
    .flatMap((p) => {
      if (p == null || p === false) return []
      return [String(p)]
    })
    .join(' ')
    .toLowerCase()

  const tokens = q.split(/\s+/).filter(Boolean)
  return tokens.every((token) => tokenMatches(haystack, token))
}

function amountSearchParts(amount: number): Array<string | number> {
  if (!Number.isFinite(amount)) return []
  const rounded = Math.round(amount)
  return [rounded, formatNumber(rounded), formatRupiah(rounded)]
}

/** Expand Emergency / Investment tags for search. */
export function planTagSearchParts(
  planTag: string | null | undefined,
): string[] {
  if (!planTag) return []
  const raw = planTag.trim()
  if (!raw) return []
  const lower = raw.toLowerCase()
  const parts = new Set<string>([raw, lower])
  if (lower === 'emergency') {
    parts.add(BUCKET_KIND_LABELS.emergency)
  } else if (lower === 'investment' || lower === 'investment transit') {
    parts.add('Investment')
    parts.add('Investment Transit')
  }
  return [...parts]
}

export function matchesCategorySearch(
  query: string,
  cat: { name: string },
): boolean {
  return matchesSearchText(query, cat.name)
}

export function matchesBucketSearch(
  query: string,
  bucket: {
    name: string
    kind: string
  },
  extras?: {
    parentName?: string | null
    missingTransfer?: boolean
    missingExpense?: boolean
    amountsDiffer?: boolean
    fundedFromBonus?: boolean
    missedTransfer?: boolean
    paceStatus?: SinkingPaceStatus
  },
): boolean {
  const kind = bucket.kind as BucketKind
  const kindLabel =
    kind in BUCKET_KIND_LABELS ? BUCKET_KIND_LABELS[kind] : bucket.kind
  return matchesSearchText(
    query,
    bucket.name,
    extras?.parentName,
    bucket.kind,
    kindLabel,
    extras?.missingTransfer ? NO_TRANSFER_LABEL : undefined,
    extras?.missingExpense ? NO_EXPENSE_LABEL : undefined,
    extras?.amountsDiffer ? AMOUNTS_DIFFER_LABEL : undefined,
    extras?.fundedFromBonus ? FUNDED_FROM_BONUS_LABEL : undefined,
    extras?.fundedFromBonus
      ? SINKING_FUNDING_SOURCE_LABELS.bonus
      : undefined,
    extras?.missedTransfer ? MISSED_TRANSFER_LABEL : undefined,
    ...(extras?.paceStatus ? sinkingPaceSearchParts(extras.paceStatus) : []),
  )
}

/**
 * Visible History Planned / Unplanned badge. Prefix on the label (not a
 * joined haystack) so "planned" does not also hit Unplanned.
 */
function planKindMatchesToken(
  kind: HistoryPlanKind | undefined,
  token: string,
): boolean {
  if (!kind) return false
  return HISTORY_PLAN_KIND_LABELS[kind].toLowerCase().startsWith(token)
}

/**
 * Visible History Overspend badge. Prefix so "spend" does not match every
 * overspend row via the substring inside "Overspend".
 */
function overspendMatchesToken(
  overspend: boolean | undefined,
  token: string,
): boolean {
  if (!overspend) return false
  return HISTORY_OVERSPEND_LABEL.toLowerCase().startsWith(token)
}

/** Visible SF badge plus kind label so `sinking fund` / `sf` match. */
export function sinkingFundSearchParts(
  isSinkingFund: boolean | undefined,
): string[] {
  if (!isSinkingFund) return []
  return [BUCKET_KIND_LABELS.sinking, 'sf']
}

function isSinkingFundTransaction(
  tx: TransactionWithCategory,
  extras?: { sinkingFund?: boolean },
): boolean {
  if (extras?.sinkingFund) return true
  return tx.from_bucket?.kind === 'sinking' || tx.to_bucket?.kind === 'sinking'
}

export function matchesTransactionSearch(
  query: string,
  tx: TransactionWithCategory,
  extras?: {
    planKind?: HistoryPlanKind
    overspend?: boolean
    sinkingFund?: boolean
    /** Amount drawn on the row when it is not the full transaction. */
    shownAmount?: number
    /** Other visible text, such as a group title. */
    extraText?: Array<string | number | null | undefined | false>
  },
): boolean {
  if (isBlankSearch(query)) return true

  const isTransfer = tx.type === 'transfer'
  const display = isTransfer
    ? {
        parentName: formatTransferLabel(tx.from_bucket),
        childName: formatTransferToLabel(tx.to_bucket),
        note: noteOrDefault(tx.description),
      }
    : {
        ...categoryDisplayParts(tx.category),
        note: tx.description?.trim() || null,
      }

  const owner = isOwner(tx.owner) ? OWNER_LABELS[tx.owner] : tx.owner
  const circle = isCircle(tx.circle)
    ? CIRCLE_LABELS[tx.circle]
    : (tx.circle ?? '')

  const q = normalizeSearchQuery(query)
  const tokens = q.split(/\s+/).filter(Boolean)
  const haystack = [
    display.parentName,
    display.childName,
    display.note,
    tx.description,
    tx.type,
    isTransfer ? 'transfer' : null,
    owner,
    circle,
    tx.occurred_on,
    ...amountSearchParts(tx.amount),
    ...(extras?.shownAmount != null
      ? amountSearchParts(extras.shownAmount)
      : []),
    ...(extras?.extraText ?? []),
    ...sinkingFundSearchParts(isSinkingFundTransaction(tx, extras)),
  ]
    .flatMap((p) => {
      if (p == null) return []
      return [String(p)]
    })
    .join(' ')
    .toLowerCase()

  return tokens.every(
    (token) =>
      planKindMatchesToken(extras?.planKind, token) ||
      overspendMatchesToken(extras?.overspend, token) ||
      tokenMatches(haystack, token),
  )
}

export function matchesRecurringBillSearch(
  query: string,
  bill: {
    name: string
    type: string
    amount: number
    owner: string
    circle: string
    due_day: number
    is_recurring: boolean
  },
  display: RecurringBillDisplayParts,
  extras?: {
    amount?: number
    planTag?: string | null
    meta?: string | null
    occurredOn?: string | null
    statusLabel?: string | null
    sinkingFund?: boolean
  },
): boolean {
  if (isBlankSearch(query)) return true

  const amount = extras?.amount ?? bill.amount
  const owner = isOwner(bill.owner) ? OWNER_LABELS[bill.owner] : bill.owner
  const circle = isCircle(bill.circle)
    ? CIRCLE_LABELS[bill.circle]
    : bill.circle

  return matchesSearchText(
    query,
    bill.name,
    display.parentName,
    display.childName,
    display.transferToLabel,
    bill.type,
    bill.type === 'transfer' ? 'transfer' : null,
    owner,
    circle,
    bill.is_recurring ? `day ${bill.due_day}` : 'estimate',
    bill.due_day,
    ...planTagSearchParts(extras?.planTag),
    extras?.meta,
    extras?.occurredOn,
    extras?.statusLabel,
    ...amountSearchParts(amount),
    ...sinkingFundSearchParts(extras?.sinkingFund),
  )
}
