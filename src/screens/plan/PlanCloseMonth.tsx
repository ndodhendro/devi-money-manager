import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import {
  FourWayAllocationFields,
  type AllocMode,
} from '../../components/FourWayAllocationFields'
import { PlanSubPage } from '../../components/PlanSubPage'
import { useBuckets } from '../../hooks/useBuckets'
import { useEfOwed } from '../../hooks/useEfOwed'
import { useFreeGuiltyProgress } from '../../hooks/useFreeGuiltyProgress'
import { useMonthCursor } from '../../hooks/useMonthCursor'
import { useTransactions } from '../../hooks/useTransactions'
import { showAppToast } from '../../lib/appToast'
import { remainingFromProgress } from '../../lib/budgetSaveGate'
import {
  allocationSum,
  defaultCloseAllocation,
  ZERO_CLOSE_ALLOC,
} from '../../lib/closeMonthDefaults'
import {
  emergencyJarBalance,
  previewEmergencyFundInflow,
  type EmergencyFundInflowPreview,
} from '../../lib/efOwed'
import { formatRupiah, formatYearMonthLabel } from '../../lib/format'
import {
  currentMonthCursor,
  monthCursorKey,
  shiftMonthCursor,
} from '../../lib/monthCursor'
import {
  fetchMonthClose,
  hasClosedMonthAfter,
  markMonthReopened,
  saveMonthClose,
} from '../../lib/monthClosesApi'
import { PlanIcon } from '../../lib/planSections'
import { getStoredProfile } from '../../lib/profile'
import {
  createTransaction,
  deleteCloseMonthTransfers,
  monthHasPostedTransactions,
} from '../../lib/transactionsApi'
import type { MonthClose, MonthCloseAllocation } from '../../lib/types'

function EmergencyFundClosePreview({
  preview,
  inset = false,
}: {
  preview: EmergencyFundInflowPreview
  inset?: boolean
}) {
  return (
    <section
      className={
        inset
          ? 'mt-3 rounded-xl bg-neutral-50 p-3 dark:bg-neutral-800'
          : 'rounded-xl bg-white p-4 shadow-sm dark:bg-neutral-800'
      }
    >
      <h2 className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
        Emergency Fund
      </h2>
      <dl className="mt-2 space-y-1.5 text-sm text-neutral-800 dark:text-neutral-100">
        <PreviewRow
          label="In Jar"
          before={preview.jarBefore}
          after={preview.jarAfter}
        />
        <div className="flex justify-between gap-2">
          <dt className="text-neutral-500 dark:text-neutral-400">Debt Repaid</dt>
          <dd className="tabular-nums">{formatRupiah(preview.debtRepaid)}</dd>
        </div>
        <PreviewRow
          label="Available"
          before={preview.availableBefore}
          after={preview.availableAfter}
        />
      </dl>
      {preview.debtRepaid > 0 ? (
        <p className="mt-2 text-[11px] text-neutral-400">
          Debt paid from this leftover stays out of the jar. Available rises by the full leftover.
        </p>
      ) : null}
    </section>
  )
}

function PreviewRow({
  label,
  before,
  after,
}: {
  label: string
  before: number
  after: number
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-neutral-500 dark:text-neutral-400">{label}</dt>
      <dd className="text-right tabular-nums leading-snug">
        <span className="block">{formatRupiah(before)}</span>
        <span className="block text-neutral-400">→ {formatRupiah(after)}</span>
      </dd>
    </div>
  )
}

function storedCloseSplit(close: MonthClose): {
  emergency: number
  investment: number
  carried: number
} {
  return {
    emergency: Math.round(close.needs_side_to_ef + close.wants_side_to_ef),
    investment: Math.round(
      close.needs_side_to_investment + close.wants_side_to_investment,
    ),
    carried: Math.round(
      close.opening_buffer_next + close.opening_guilt_free_next,
    ),
  }
}

export function PlanCloseMonth() {
  const navigate = useNavigate()
  const prior = shiftMonthCursor(currentMonthCursor(), -1)
  const {
    range,
    monthLabel,
    canGoNext,
    goPrevMonth,
    goNextMonth,
    handleTouchStart,
    handleTouchEnd,
    cursor,
    setCursor,
  } = useMonthCursor()

  useEffect(() => {
    setCursor(prior)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const closeYm = monthCursorKey(cursor)
  const nextYm = monthCursorKey(shiftMonthCursor(cursor, 1))
  const { transactions, loading, error, reload: reloadTx } = useTransactions(range)
  const {
    allocation,
    progress,
    loading: budgetLoading,
    error: budgetError,
  } = useFreeGuiltyProgress(closeYm, transactions)
  const { emergency, investment, reload: reloadBuckets } = useBuckets()
  const {
    loans: efLoans,
    repayments: efRepayments,
    closeDebtCover,
    loading: efOwedLoading,
    error: efOwedError,
  } = useEfOwed()

  const [closedRow, setClosedRow] = useState<MonthClose | null>(null)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [laterClosed, setLaterClosed] = useState(false)
  const [nextHasPosted, setNextHasPosted] = useState(false)
  const [alloc, setAlloc] = useState<MonthCloseAllocation>({
    ...ZERO_CLOSE_ALLOC,
  })
  const [mode, setMode] = useState<AllocMode>('amount')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [reopenOpen, setReopenOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [initedKey, setInitedKey] = useState<string | null>(null)

  const rem = useMemo(
    () =>
      progress
        ? remainingFromProgress(progress)
        : { plannedRemaining: 0, unplannedRemaining: 0, leftover: 0 },
    [progress],
  )

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [closed, later, posted] = await Promise.all([
        fetchMonthClose(closeYm),
        hasClosedMonthAfter(closeYm),
        monthHasPostedTransactions(nextYm),
      ])
      if (cancelled) return
      setClosedRow(closed)
      setLaterClosed(later)
      setNextHasPosted(posted)
      setLoadedFor(closeYm)
    })()
    return () => {
      cancelled = true
    }
  }, [closeYm, nextYm])

  useEffect(() => {
    if (!progress || closedRow) return
    const key = `${closeYm}:${rem.leftover}`
    if (initedKey === key) return
    setAlloc(defaultCloseAllocation(rem.leftover))
    setInitedKey(key)
  }, [progress, rem.leftover, closeYm, closedRow, initedKey])

  const alreadyClosed = closedRow != null
  const allocOk =
    rem.leftover === 0 || allocationSum(alloc) === rem.leftover
  const canClose =
    !alreadyClosed && allocation != null && progress != null && allocOk
  const canReopen = alreadyClosed && !laterClosed

  const reopenMessage = useMemo(() => {
    const base = `Reopen ${formatYearMonthLabel(closeYm)}? This removes the Close Month transfers to Emergency Fund and Investment.`
    if (!nextHasPosted || !closedRow) return base
    const carried = storedCloseSplit(closedRow).carried
    return `${base} Transactions already in ${formatYearMonthLabel(nextYm)} stay. Unplanned in that month will drop by ${formatRupiah(carried)}.`
  }, [closeYm, nextHasPosted, closedRow, nextYm])

  async function runClose() {
    if (!allocation || !progress || !canClose) return
    setSaving(true)
    try {
      const owner = getStoredProfile() ?? 'suami'
      if (alloc.ef > 0) {
        if (!emergency) throw new Error('Emergency Fund bucket missing')
        await createTransaction({
          type: 'transfer',
          category_id: null,
          from_bucket_id: null,
          to_bucket_id: emergency.id,
          amount: alloc.ef,
          description: `Close Month ${formatYearMonthLabel(closeYm)} → Emergency Fund`,
          owner,
          circle: 'hd_family',
          occurred_on: range.end,
          is_recurring: false,
          complete_later: false,
        })
      }
      if (alloc.investment > 0) {
        if (!investment) throw new Error('Investment bucket missing')
        await createTransaction({
          type: 'transfer',
          category_id: null,
          from_bucket_id: null,
          to_bucket_id: investment.id,
          amount: alloc.investment,
          description: `Close Month ${formatYearMonthLabel(closeYm)} → Investment Transit`,
          owner,
          circle: 'hd_family',
          occurred_on: range.end,
          is_recurring: false,
          complete_later: false,
        })
      }

      await saveMonthClose({
        yearMonth: closeYm,
        income: allocation.income,
        plannedAllowance: allocation.planned,
        plannedUsed: progress.planned.used,
        plannedRemaining: rem.plannedRemaining,
        unplannedAllowance: allocation.unplanned,
        unplannedUsed: progress.unplanned.used,
        unplannedRemaining: rem.unplannedRemaining,
        leftover: rem.leftover,
        allocation: alloc,
      })
      void reloadBuckets()
      setConfirmOpen(false)
      showAppToast('Month closed')
      navigate('/rencana')
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : 'Failed to close month')
    } finally {
      setSaving(false)
    }
  }

  async function runReopen() {
    if (!canReopen) return
    setSaving(true)
    try {
      await deleteCloseMonthTransfers({
        occurredOn: range.end,
        descriptions: [
          `Close Month ${formatYearMonthLabel(closeYm)} → Emergency Fund`,
          `Close Month ${formatYearMonthLabel(closeYm)} → Investment Transit`,
        ],
      })
      await markMonthReopened(closeYm)
      setClosedRow(null)
      setInitedKey(null)
      setReopenOpen(false)
      void reloadTx()
      void reloadBuckets()
      showAppToast('Month reopened')
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : 'Failed to reopen month')
    } finally {
      setSaving(false)
    }
  }

  const efPreview = useMemo(() => {
    if (!emergency || efOwedLoading || efOwedError) return null
    return previewEmergencyFundInflow({
      balance: emergencyJarBalance(emergency.balance, closeDebtCover),
      loans: efLoans,
      repayments: efRepayments,
      amount: alloc.ef,
      occurredOn: range.end,
    })
  }, [
    emergency,
    efOwedLoading,
    efOwedError,
    closeDebtCover,
    efLoans,
    efRepayments,
    alloc.ef,
    range.end,
  ])

  const closeReady = loadedFor === closeYm
  const pageLoading = loading || budgetLoading || !closeReady
  const pageError = error || budgetError
  const stored = closedRow ? storedCloseSplit(closedRow) : null

  return (
    <div onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
      <PlanSubPage title="Close Month" icon={PlanIcon.closeMonth}>
        <p className="mb-3 text-sm text-neutral-500 dark:text-neutral-400">
          Allocate the leftover across Emergency Fund, Investment, and
          Unplanned.
        </p>

        <div className="mb-3 flex items-center justify-between gap-2">
          <button
            type="button"
            className="rounded-lg px-2 py-1 text-sm text-neutral-600 active:bg-neutral-100 dark:text-neutral-300"
            onClick={goPrevMonth}
          >
            ←
          </button>
          <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
            {monthLabel}
          </p>
          <button
            type="button"
            disabled={!canGoNext}
            className="rounded-lg px-2 py-1 text-sm text-neutral-600 enabled:active:bg-neutral-100 disabled:opacity-30 dark:text-neutral-300"
            onClick={goNextMonth}
          >
            →
          </button>
        </div>

        {pageLoading && (
          <p className="text-center text-sm text-neutral-400">Loading…</p>
        )}
        {pageError && (
          <p className="text-center text-sm text-red-500">{pageError}</p>
        )}

        {!pageLoading && allocation && progress && (
          <div className="space-y-4">
            {alreadyClosed && stored && (
              <section className="rounded-xl bg-white p-4 shadow-sm dark:bg-neutral-800">
                <h2 className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                  Closed
                </h2>
                <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
                  {formatYearMonthLabel(closeYm)} is already closed.
                </p>
                <dl className="mt-2 space-y-1 text-sm text-neutral-800 dark:text-neutral-100">
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500 dark:text-neutral-400">
                      Emergency Fund
                    </dt>
                    <dd className="tabular-nums">{formatRupiah(stored.emergency)}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500 dark:text-neutral-400">
                      Investment
                    </dt>
                    <dd className="tabular-nums">
                      {formatRupiah(stored.investment)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500 dark:text-neutral-400">
                      Carried Leftover
                    </dt>
                    <dd className="tabular-nums">{formatRupiah(stored.carried)}</dd>
                  </div>
                </dl>
              </section>
            )}

            {!alreadyClosed && (
              <>
                <section className="rounded-xl bg-white p-4 shadow-sm dark:bg-neutral-800">
                  <h2 className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                    Month Summary
                  </h2>
                  <dl className="mt-2 space-y-1 text-sm text-neutral-800 dark:text-neutral-100">
                    <div className="flex justify-between gap-2">
                      <dt className="text-neutral-500 dark:text-neutral-400">
                        Leftover
                      </dt>
                      <dd className="tabular-nums">{formatRupiah(rem.leftover)}</dd>
                    </div>
                    <div className="space-y-0.5 pl-2 text-xs text-neutral-400">
                      <div className="flex justify-between gap-2">
                        <dt>Planned</dt>
                        <dd className="tabular-nums">
                          {formatRupiah(rem.plannedRemaining)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>Unplanned</dt>
                        <dd className="tabular-nums">
                          {formatRupiah(rem.unplannedRemaining)}
                        </dd>
                      </div>
                    </div>
                  </dl>
                  <p className="mt-2 text-[11px] text-neutral-400">
                    Default sends the full leftover to Emergency Fund. Sinking
                    leftover stays in the bucket. The three amounts must sum
                    to the leftover.
                  </p>
                </section>

                <FourWayAllocationFields
                  title="Allocate Leftover"
                  subtitle="Planned + Unplanned"
                  remaining={rem.leftover}
                  amounts={alloc}
                  onAmountsChange={setAlloc}
                  mode={mode}
                  onModeChange={setMode}
                />

                {efPreview ? <EmergencyFundClosePreview preview={efPreview} /> : null}
                {efOwedLoading ? (
                  <p className="text-center text-sm text-neutral-400">
                    Loading Emergency Fund…
                  </p>
                ) : null}
                {efOwedError ? (
                  <p className="text-center text-sm text-red-500">{efOwedError}</p>
                ) : null}

                <button
                  type="button"
                  disabled={!canClose || saving}
                  onClick={() => setConfirmOpen(true)}
                  className="w-full rounded-xl bg-emerald-500 py-3.5 text-base font-semibold text-white shadow-md active:bg-emerald-600 disabled:opacity-50"
                >
                  Close {formatYearMonthLabel(closeYm)}
                </button>
              </>
            )}

            {canReopen && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setReopenOpen(true)}
                className="w-full rounded-xl border border-neutral-200 bg-white py-3.5 text-base font-semibold text-neutral-800 active:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
              >
                Reopen Month
              </button>
            )}
            {alreadyClosed && laterClosed && (
              <p className="text-center text-xs text-neutral-400">
                A later month is closed, so this month stays closed.
              </p>
            )}
          </div>
        )}
      </PlanSubPage>

      <ConfirmDialog
        open={confirmOpen}
        title="Close This Month?"
        message={`This freezes ${formatYearMonthLabel(closeYm)} and applies the leftover allocation. Late fixes will borrow from Emergency Fund only.`}
        confirmLabel="Close Month"
        cancelLabel="Cancel"
        danger={false}
        busy={saving}
        onCancel={() => {
          if (saving) return
          setConfirmOpen(false)
        }}
        onConfirm={() => void runClose()}
      >
        {efPreview ? (
          <EmergencyFundClosePreview preview={efPreview} inset />
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={reopenOpen}
        title="Reopen Month?"
        message={reopenMessage}
        confirmLabel="Reopen Month"
        cancelLabel="Cancel"
        danger
        busy={saving}
        onCancel={() => {
          if (saving) return
          setReopenOpen(false)
        }}
        onConfirm={() => void runReopen()}
      />
    </div>
  )
}
