import { supabase } from './supabase'
import { allocationSum } from './closeMonthDefaults'
import type { MonthClose, MonthCloseAllocation } from './types'

function isMissingMonthClosesSchema(message: string): boolean {
  const lower = message.toLowerCase()
  return (
    lower.includes('month_closes') ||
    (lower.includes('schema cache') && lower.includes('month_close'))
  )
}

function migrateHint(): Error {
  return new Error(
    'Run migrate_month_closes.sql and migrate_month_closes_sides.sql in Supabase to enable Close Month',
  )
}

function num(row: Record<string, unknown>, key: string, fallback = 0): number {
  const v = row[key]
  if (v == null) return fallback
  return Number(v)
}

function mapClose(row: Record<string, unknown>): MonthClose {
  const needsEf = num(row, 'needs_side_to_ef', num(row, 'buffer_to_ef'))
  const needsInv = num(
    row,
    'needs_side_to_investment',
    num(row, 'buffer_to_investment'),
  )
  const needsBuf = num(
    row,
    'needs_side_to_buffer',
    num(row, 'buffer_to_buffer'),
  )
  const needsGf = num(
    row,
    'needs_side_to_guilt_free',
    num(row, 'buffer_to_guilt_free'),
  )
  const wantsEf = num(row, 'wants_side_to_ef', num(row, 'guilt_free_to_ef'))
  const wantsInv = num(
    row,
    'wants_side_to_investment',
    num(row, 'guilt_free_to_investment'),
  )
  const wantsBuf = num(
    row,
    'wants_side_to_buffer',
    num(row, 'guilt_free_to_buffer'),
  )
  const wantsGf = num(
    row,
    'wants_side_to_guilt_free',
    num(row, 'guilt_free_to_guilt_free'),
  )

  return {
    id: String(row.id),
    year_month: String(row.year_month),
    income: num(row, 'income'),
    planned_needs: num(row, 'planned_needs'),
    planned_wants: num(row, 'planned_wants'),
    buffer_allowance: num(row, 'buffer_allowance'),
    buffer_used: num(row, 'buffer_used'),
    buffer_remaining: num(row, 'buffer_remaining'),
    guilt_free_allowance: num(row, 'guilt_free_allowance'),
    guilt_free_used: num(row, 'guilt_free_used'),
    guilt_free_remaining: num(row, 'guilt_free_remaining'),
    planned_needs_remaining: num(row, 'planned_needs_remaining'),
    planned_wants_remaining: num(row, 'planned_wants_remaining'),
    needs_side_to_ef: needsEf,
    needs_side_to_investment: needsInv,
    needs_side_to_buffer: needsBuf,
    needs_side_to_guilt_free: needsGf,
    wants_side_to_ef: wantsEf,
    wants_side_to_investment: wantsInv,
    wants_side_to_buffer: wantsBuf,
    wants_side_to_guilt_free: wantsGf,
    buffer_to_ef: needsEf,
    buffer_to_investment: needsInv,
    buffer_to_buffer: needsBuf,
    buffer_to_guilt_free: needsGf,
    guilt_free_to_ef: wantsEf,
    guilt_free_to_investment: wantsInv,
    guilt_free_to_buffer: wantsBuf,
    guilt_free_to_guilt_free: wantsGf,
    opening_buffer_next: num(row, 'opening_buffer_next'),
    opening_guilt_free_next: num(row, 'opening_guilt_free_next'),
    close_model: row.close_model === 'v2' ? 'v2' : null,
    opening_unplanned_next: num(row, 'opening_unplanned_next'),
    closed_at: String(row.closed_at),
    reopened_at: row.reopened_at == null ? null : String(row.reopened_at),
  }
}

async function fetchMonthCloseRow(
  yearMonth: string,
  includeReopened: boolean,
): Promise<MonthClose | null> {
  let query = supabase
    .from('month_closes')
    .select('*')
    .eq('year_month', yearMonth)
  if (!includeReopened) query = query.is('reopened_at', null)
  const { data, error } = await query.maybeSingle()

  if (error) {
    if (isMissingMonthClosesSchema(error.message)) return null
    throw error
  }
  if (!data) return null
  return mapClose(data as Record<string, unknown>)
}

export async function fetchMonthClose(
  yearMonth: string,
): Promise<MonthClose | null> {
  return fetchMonthCloseRow(yearMonth, false)
}

export async function fetchAllMonthCloses(): Promise<MonthClose[]> {
  const { data, error } = await supabase
    .from('month_closes')
    .select('*')
    .is('reopened_at', null)
    .order('year_month', { ascending: true })
  if (error) {
    if (isMissingMonthClosesSchema(error.message)) return []
    throw error
  }
  return (data ?? []).map((row) => mapClose(row as Record<string, unknown>))
}

export async function hasAnyMonthClose(): Promise<boolean> {
  const { count, error } = await supabase
    .from('month_closes')
    .select('id', { count: 'exact', head: true })
    .is('reopened_at', null)
  if (error) {
    if (isMissingMonthClosesSchema(error.message)) return false
    throw error
  }
  return (count ?? 0) > 0
}

export async function isMonthClosed(yearMonth: string): Promise<boolean> {
  const row = await fetchMonthClose(yearMonth)
  return row != null
}

/** True when any later month is still closed (undo is unavailable). */
export async function hasClosedMonthAfter(yearMonth: string): Promise<boolean> {
  const { count, error } = await supabase
    .from('month_closes')
    .select('id', { count: 'exact', head: true })
    .gt('year_month', yearMonth)
    .is('reopened_at', null)
  if (error) {
    if (isMissingMonthClosesSchema(error.message)) return false
    throw error
  }
  return (count ?? 0) > 0
}

/** Opening Buffer / Guilt-Free carry into `yearMonth` from the prior close. */
export async function fetchOpeningCarryForMonth(yearMonth: string): Promise<{
  openingBufferCarry: number
  openingGuiltFreeCarry: number
}> {
  const [y, m] = yearMonth.split('-').map(Number)
  if (!y || !m) {
    return { openingBufferCarry: 0, openingGuiltFreeCarry: 0 }
  }
  const prev = new Date(y, m - 2, 1)
  const prevYm = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`
  const prior = await fetchMonthClose(prevYm)
  if (!prior) {
    return { openingBufferCarry: 0, openingGuiltFreeCarry: 0 }
  }
  return {
    openingBufferCarry: Math.max(0, Math.round(prior.opening_buffer_next)),
    openingGuiltFreeCarry: Math.max(
      0,
      Math.round(prior.opening_guilt_free_next),
    ),
  }
}

/** @deprecated Use allocationSum from closeMonthDefaults. */
export function allocationTotals(alloc: MonthCloseAllocation): number {
  return allocationSum(alloc)
}

export async function saveMonthClose(input: {
  yearMonth: string
  income: number
  plannedAllowance: number
  plannedUsed: number
  plannedRemaining: number
  unplannedAllowance: number
  unplannedUsed: number
  unplannedRemaining: number
  leftover: number
  allocation: MonthCloseAllocation
}): Promise<MonthClose> {
  const allocSum = allocationSum(input.allocation)
  const leftover = Math.round(input.leftover)
  if (leftover > 0 && allocSum !== leftover) {
    throw new Error('Allocation must total 100% of the leftover')
  }
  if (leftover === 0 && allocSum !== 0) {
    throw new Error('Allocation must total 100% of the leftover')
  }

  const a = input.allocation
  const unplannedCarry = Math.round(a.guiltFree)
  const row = {
    year_month: input.yearMonth,
    income: input.income,
    planned_needs: input.plannedAllowance,
    planned_wants: 0,
    buffer_allowance: 0,
    buffer_used: 0,
    buffer_remaining: 0,
    guilt_free_allowance: input.unplannedAllowance,
    guilt_free_used: input.unplannedUsed,
    guilt_free_remaining: input.unplannedRemaining,
    planned_needs_remaining: input.plannedRemaining,
    planned_wants_remaining: 0,
    needs_side_to_ef: 0,
    needs_side_to_investment: 0,
    needs_side_to_buffer: 0,
    needs_side_to_guilt_free: 0,
    wants_side_to_ef: Math.round(a.ef),
    wants_side_to_investment: Math.round(a.investment),
    wants_side_to_buffer: 0,
    wants_side_to_guilt_free: unplannedCarry,
    buffer_to_ef: 0,
    buffer_to_investment: 0,
    buffer_to_buffer: 0,
    buffer_to_guilt_free: 0,
    guilt_free_to_ef: Math.round(a.ef),
    guilt_free_to_investment: Math.round(a.investment),
    guilt_free_to_buffer: 0,
    guilt_free_to_guilt_free: unplannedCarry,
    opening_buffer_next: 0,
    opening_guilt_free_next: unplannedCarry,
    close_model: 'v2',
    opening_unplanned_next: unplannedCarry,
    closed_at: new Date().toISOString(),
    reopened_at: null,
  }

  const existing = await fetchMonthCloseRow(input.yearMonth, true)
  if (existing) {
    const { data, error } = await supabase
      .from('month_closes')
      .update(row)
      .eq('id', existing.id)
      .select('*')
      .single()
    if (error) {
      if (isMissingMonthClosesSchema(error.message)) throw migrateHint()
      throw error
    }
    return mapClose(data as Record<string, unknown>)
  }

  const { data, error } = await supabase
    .from('month_closes')
    .insert(row)
    .select('*')
    .single()
  if (error) {
    if (isMissingMonthClosesSchema(error.message)) throw migrateHint()
    throw error
  }
  return mapClose(data as Record<string, unknown>)
}

/** Mark a close reopened. Caller deletes the Close Month transfer rows first. */
export async function markMonthReopened(yearMonth: string): Promise<void> {
  const existing = await fetchMonthClose(yearMonth)
  if (!existing) throw new Error('Month is not closed')
  const { error } = await supabase
    .from('month_closes')
    .update({ reopened_at: new Date().toISOString() })
    .eq('id', existing.id)
  if (error) {
    if (isMissingMonthClosesSchema(error.message)) throw migrateHint()
    throw error
  }
}
