export type Owner = 'suami' | 'istri'

export const OWNERS: Owner[] = ['suami', 'istri']

export const OWNER_LABELS: Record<Owner, string> = {
  suami: 'Ndod',
  istri: 'Devi',
}

export function isOwner(value: unknown): value is Owner {
  return value === 'suami' || value === 'istri'
}

/** Warna chip profil — konsisten di seluruh app. */
export const OWNER_BADGE_CLASS: Record<Owner, string> = {
  suami:
    'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  istri:
    'bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300',
}

export type Circle = 'hd_family' | 'extended_family' | 'friends'

export const CIRCLES: Circle[] = ['hd_family', 'extended_family', 'friends']

export const CIRCLE_LABELS: Record<Circle, string> = {
  hd_family: 'HD Family',
  extended_family: 'Extended Family',
  friends: 'Friends',
}

/** Text tone for circle labels (inline badges, History Planned, etc.). */
export const CIRCLE_TEXT_CLASS: Record<Circle, string> = {
  hd_family: 'text-emerald-700 dark:text-emerald-300',
  extended_family: 'text-sky-700 dark:text-sky-300',
  friends: 'text-pink-700 dark:text-pink-300',
}

/** Warna chip circle — soft, konsisten di seluruh app. */
export const CIRCLE_BADGE_CLASS: Record<Circle, string> = {
  hd_family: `bg-emerald-100 dark:bg-emerald-950 ${CIRCLE_TEXT_CLASS.hd_family}`,
  extended_family: `bg-sky-100 dark:bg-sky-950 ${CIRCLE_TEXT_CLASS.extended_family}`,
  friends: `bg-pink-100 dark:bg-pink-950 ${CIRCLE_TEXT_CLASS.friends}`,
}

export function isCircle(value: unknown): value is Circle {
  return (
    value === 'hd_family' ||
    value === 'extended_family' ||
    value === 'friends'
  )
}

/** Categories only use income/expense. */
export type CategoryType = 'income' | 'expense'

export type TransactionType = 'income' | 'expense' | 'transfer'

export type BucketKind = 'checking' | 'emergency' | 'investment' | 'sinking'

export const BUCKET_KIND_LABELS: Record<BucketKind, string> = {
  checking: 'Account',
  emergency: 'Emergency Fund',
  investment: 'Investment Transit',
  sinking: 'Sinking Fund',
}

/** Compact sinking-fund marker. */
export const SINKING_FUND_LABEL_CLASS =
  'text-sky-600 dark:text-sky-400'

/** Sinking fund with no active transfer in Cashflow Estimates. */
export const NO_TRANSFER_LABEL = 'No Transfer in Cashflow Estimate'
export const NO_TRANSFER_LABEL_CLASS = 'text-amber-600 dark:text-amber-400'

/** Sinking fund with no active expense on its category in Cashflow Estimates. */
export const NO_EXPENSE_LABEL = 'No Expense in Cashflow Estimate'
export const NO_EXPENSE_LABEL_CLASS = 'text-amber-600 dark:text-amber-400'

/** Sinking fund whose transfer rate and expense rate differ. */
export const AMOUNTS_DIFFER_LABEL = "Amounts Don't Match"
export const AMOUNTS_DIFFER_LABEL_CLASS = 'text-amber-600 dark:text-amber-400'

/** How a sinking fund is meant to be filled. */
export type SinkingFundingSource = 'monthly_estimate' | 'bonus'

export const SINKING_FUNDING_SOURCES: SinkingFundingSource[] = [
  'monthly_estimate',
  'bonus',
]

export const SINKING_FUNDING_SOURCE_LABELS: Record<
  SinkingFundingSource,
  string
> = {
  monthly_estimate: 'Cashflow Estimate',
  bonus: 'Bonus Income (THR)',
}

export function isSinkingFundingSource(
  value: unknown,
): value is SinkingFundingSource {
  return value === 'monthly_estimate' || value === 'bonus'
}

/** Sinking fund filled from THR / Performance Bonus, not a monthly transfer. */
export const FUNDED_FROM_BONUS_LABEL = 'Funded From Bonus'
export const FUNDED_FROM_BONUS_LABEL_CLASS =
  'text-violet-600 dark:text-violet-400'

/** Prefix of the amber missed-transfer hint (`Missed Rp …`). */
export const MISSED_TRANSFER_LABEL = 'Missed'

/** Sentinel: null bucket id = shared main account (checking / available money). */
export const CASHFLOW_LABEL = 'Main Account'

export interface Bucket {
  id: string
  name: string
  kind: BucketKind
  icon: string
  target_amount: number | null
  opening_balance: number
  /**
   * Optional: how many recurring transfers have already happened before
   * `opening_balance` was recorded (used for pacing when app starts mid-plan).
   */
  opening_transfers: number
  /**
   * How a sinking fund is filled. Ignored for emergency/investment.
   * `monthly_estimate` = transfer in Cashflow Estimates;
   * `bonus` = Holiday Bonus (THR) / Performance Bonus allocation.
   */
  funding_source: SinkingFundingSource
  /**
   * Optional parent sinking fund (max depth 2).
   * Null = top-level / bank-mirror bucket.
   */
  parent_id: string | null
  /**
   * Linked expense category for sinking funds.
   * Subcategory → leaf bucket; parent category → bank-mirror parent.
   */
  category_id: string | null
  sort_order: number
  is_active: boolean
  is_system: boolean
  created_at: string
}

export interface BucketWithBalance extends Bucket {
  /**
   * Leaves-only display balance: own ledger for leaves;
   * sum of active children for parents that have children.
   */
  balance: number
  /** Own ledger balance (opening + net transfers), never rolled up. */
  own_balance: number
}

export interface BucketTreeNode {
  bucket: BucketWithBalance
  children: BucketWithBalance[]
}

export interface Category {
  id: string
  name: string
  type: CategoryType
  icon: string
  sort_order: number
  is_active: boolean
  parent_id: string | null
}

export interface CategoryWithParent extends Category {
  parent?: Category | null
}

export interface Transaction {
  id: string
  type: TransactionType
  category_id: string | null
  from_bucket_id: string | null
  to_bucket_id: string | null
  amount: number
  description: string | null
  owner: Owner
  circle: Circle
  occurred_on: string
  is_recurring: boolean
  /** Links a recurring due-item check back to its cashflow estimate bill. Null for Quick Add manual entries. */
  recurring_bill_id: string | null
  /** Placeholder to finish later; note required, other fields optional. */
  complete_later: boolean
  /** Order within occurred_on. Lower = earlier that day (bottom of History). */
  sort_order: number
  created_at: string
  updated_at: string
}

export interface TransactionWithCategory extends Transaction {
  category: CategoryWithParent | null
  from_bucket?: Bucket | null
  to_bucket?: Bucket | null
}

export interface NewTransactionInput {
  type: TransactionType
  category_id: string | null
  from_bucket_id: string | null
  to_bucket_id: string | null
  amount: number
  description: string
  owner: Owner
  circle: Circle
  occurred_on: string
  is_recurring: boolean
  /** Pass bill.id when creating a transaction from a due-item check. Omit/null for Quick Add. */
  recurring_bill_id?: string | null
  complete_later: boolean
}

/** True when input meets normal (non–Complete Later) required fields. */
export function isTransactionFullySpecified(input: NewTransactionInput): boolean {
  if (input.amount <= 0) return false
  if (input.type === 'transfer') {
    if (input.from_bucket_id === input.to_bucket_id) return false
    if (!input.from_bucket_id && !input.to_bucket_id) return false
    return true
  }
  if (!input.category_id) return false
  return true
}

/** Single-side bucket label for transfer rows (Main Account when null). */
export function formatBucketSideLabel(
  bucket: Bucket | null | undefined,
): string {
  return bucket ? `${bucket.icon} ${bucket.name}` : CASHFLOW_LABEL
}

/** Transfer row title: source bucket only. */
export function formatTransferLabel(
  from: Bucket | null | undefined,
  _to?: Bucket | null | undefined,
): string {
  return formatBucketSideLabel(from)
}

/** Transfer row destination line. */
export function formatTransferToLabel(
  to: Bucket | null | undefined,
): string {
  return formatBucketSideLabel(to)
}

/** Single-sourced glyph for transfer-type rows (History, estimates, etc.). */
export const TRANSFER_TYPE_ICON = '➡️'

/** Label tampilan: "🚗 Transportasi/Parkir" atau "🏠 Tempat Tinggal" */
export function formatCategoryLabel(
  category: CategoryWithParent | null | undefined,
): string {
  if (!category) return 'Uncategorized'
  const parent = normalizeParent(category.parent)
  if (parent) {
    return `${parent.icon} ${parent.name}/${category.name}`
  }
  return `${category.icon} ${category.name}`
}

export function categoryIcon(category: CategoryWithParent | null | undefined): string {
  if (!category) return '💸'
  const parent = normalizeParent(category.parent)
  return parent?.icon ?? category.icon
}

function normalizeParent(
  parent: Category | Category[] | null | undefined,
): Category | null {
  if (!parent) return null
  if (Array.isArray(parent)) return parent[0] ?? null
  return parent
}

/** Pecah kategori induk vs sub untuk tampilan list/riwayat. */
export function categoryDisplayParts(
  category: CategoryWithParent | null | undefined,
): {
  parentIcon: string
  parentName: string
  childIcon: string | null
  childName: string | null
} {
  if (!category) {
    return {
      parentIcon: '📂',
      parentName: 'Uncategorized',
      childIcon: null,
      childName: null,
    }
  }
  const parent = normalizeParent(category.parent)
  if (category.parent_id) {
    return {
      parentIcon: parent?.icon ?? '📂',
      parentName: parent?.name ?? 'Category',
      childIcon: category.icon,
      childName: category.name,
    }
  }
  return {
    parentIcon: category.icon,
    parentName: category.name,
    childIcon: null,
    childName: null,
  }
}

export type EfLoanSource = 'buffer' | 'guilt_free' | 'sinking_fund'
export type EfLoanStatus = 'open' | 'repaid'

export interface EfLoan {
  id: string
  year_month: string
  amount: number
  outstanding: number
  source: EfLoanSource
  source_transaction_id: string | null
  status: EfLoanStatus
  notes: string | null
  created_at: string
  updated_at: string
}

/** Four-way leftover split (amounts must sum to remaining). */
export interface MonthCloseAllocation {
  ef: number
  investment: number
  buffer: number
  guiltFree: number
}

export interface MonthClose {
  id: string
  year_month: string
  income: number
  planned_needs: number
  planned_wants: number
  buffer_allowance: number
  buffer_used: number
  buffer_remaining: number
  guilt_free_allowance: number
  guilt_free_used: number
  guilt_free_remaining: number
  planned_needs_remaining: number
  planned_wants_remaining: number
  needs_side_to_ef: number
  needs_side_to_investment: number
  needs_side_to_buffer: number
  needs_side_to_guilt_free: number
  wants_side_to_ef: number
  wants_side_to_investment: number
  wants_side_to_buffer: number
  wants_side_to_guilt_free: number
  /** @deprecated Prefer needs_side_to_* */
  buffer_to_ef: number
  buffer_to_investment: number
  buffer_to_buffer: number
  buffer_to_guilt_free: number
  /** @deprecated Prefer wants_side_to_* */
  guilt_free_to_ef: number
  guilt_free_to_investment: number
  guilt_free_to_buffer: number
  guilt_free_to_guilt_free: number
  opening_buffer_next: number
  opening_guilt_free_next: number
  /**
   * `v2` = one leftover allocated to Emergency Fund, Investment, or Unplanned.
   * Null/legacy rows keep the stored Needs/Wants snapshot numbers.
   */
  close_model: 'v2' | null
  /** v2: amount of the leftover sent to next month's Unplanned. */
  opening_unplanned_next: number
  closed_at: string
  reopened_at: string | null
}
