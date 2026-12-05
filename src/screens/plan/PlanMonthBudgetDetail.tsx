import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { CollapsibleDayGroup } from '../../components/CollapsibleDayGroup'
import { GroupedListFrame } from '../../components/GroupedListFrame'
import { HistoryTxRowBody } from '../../components/HistoryTxRowBody'
import { HistoryTxSwipeRow } from '../../components/HistoryDaySortableList'
import { MonthPager } from '../../components/MonthPager'
import { PlanSubPage } from '../../components/PlanSubPage'
import { RecurringBillRowContent } from '../../components/RecurringBillRowContent'
import { SearchField } from '../../components/SearchField'
import { useBuckets } from '../../hooks/useBuckets'
import { useFreeGuiltyProgress } from '../../hooks/useFreeGuiltyProgress'
import { useHistoryTxMeta } from '../../hooks/useHistoryTxMeta'
import { useMonthCursor } from '../../hooks/useMonthCursor'
import { useTransactions } from '../../hooks/useTransactions'
import { ActionEmoji } from '../../lib/actionEmoji'
import { showAppToast } from '../../lib/appToast'
import { sinkingLinkedCategoryIds } from '../../lib/bucketsApi'
import { areAllCollapseOpen } from '../../lib/collapseState'
import {
  buildMonthBudgetEstimateRows,
  compareHistoryDayDisplay,
  listMonthBudgetUnscheduledItems,
  listMonthBudgetUpcomingItems,
  type MonthBudgetProjectionItem,
} from '../../lib/estimateProgress'
import {
  AMOUNT_OUT_CLASS,
  amountToneClass,
  formatDateLabel,
  formatRupiah,
  todayIso,
} from '../../lib/format'
import { estimatePlanTag } from '../../lib/freeWants'
import {
  isBlankSearch,
  matchesRecurringBillSearch,
  matchesTransactionSearch,
} from '../../lib/listSearch'
import { monthCursorKey } from '../../lib/monthCursor'
import {
  isMonthBudgetDetailKind,
  monthBudgetDetailDescription,
  monthBudgetDetailIcon,
  monthBudgetDetailTitle,
  monthBudgetHeaderAmountByTxId,
  monthBudgetOverspendAmountByTxId,
  OVER_ESTIMATE_TONE_CLASS,
  sinkingOverspendForMonth,
  type MonthBudgetDetailKind,
} from '../../lib/monthBudgetDetail'
import { getRecurringBillDisplayParts } from '../../lib/recurringBillDisplay'
import { formatRecurringMeta } from '../../lib/recurringBillsApi'
import { deleteTransaction } from '../../lib/transactionsApi'
import type { TransactionWithCategory } from '../../lib/types'

const NO_DATE_KEY = 'no-date'

export function PlanMonthBudgetDetail() {
  const { kind } = useParams()
  if (!isMonthBudgetDetailKind(kind)) {
    return <Navigate to="/rencana" replace />
  }
  return <MonthBudgetDetailContent kind={kind} />
}

function MonthBudgetDetailContent({
  kind,
}: {
  kind: MonthBudgetDetailKind
}) {
  const navigate = useNavigate()
  const {
    cursor,
    range,
    monthLabel,
    canGoNext,
    goPrevMonth,
    goNextMonth,
    handleTouchStart,
    handleTouchEnd,
  } = useMonthCursor()
  const yearMonth = monthCursorKey(cursor)
  const { transactions, loading: txLoading, error, reload } =
    useTransactions(range)
  const {
    allocation,
    progress,
    bills,
    logByOccurrenceKey,
    dueBillIdByTxId,
    overrideByBillId,
    skippedOccurrenceKeys,
    categoriesById,
    loading: progressLoading,
  } = useFreeGuiltyProgress(yearMonth, transactions)
  const {
    buckets,
    byId: bucketsById,
    movements,
    sinkingBorrowByTxId,
    loading: bucketsLoading,
  } = useBuckets({
    includeInactive: true,
  })
  const sinkingCategoryIds = useMemo(
    () => sinkingLinkedCategoryIds(buckets),
    [buckets],
  )
  const { checkingIds, estimateCoverageKeys, planKindByTxId } =
    useHistoryTxMeta({
      transactions,
      bills,
      overrideByBillId,
      skippedOccurrenceKeys,
      dueBillIdByTxId,
      categoriesById,
      bucketsById,
      buckets,
      movements,
      yearMonth,
      allocation,
    })

  const isOverEstimateKind = kind === 'planned-overspend'
  const isSinkingKind = kind === 'sinking-overspend'
  const isOverspendKind =
    isOverEstimateKind || kind === 'unplanned-overspend'
  const isUsedKind = kind === 'planned' || kind === 'unplanned'
  const isTxKind = isOverspendKind || isUsedKind
  const [searchQuery, setSearchQuery] = useState('')
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null)
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [collapseTick, setCollapseTick] = useState(0)
  const [force, setForce] = useState({ expanded: true, version: 0 })

  const title = monthBudgetDetailTitle(kind)
  const persistPrefix = `plan:month-budget:${kind}:day`

  const txRows = useMemo(() => {
    if (!isTxKind) return []
    if (kind === 'unplanned-overspend' && !progress) return []
    const amountById = isUsedKind
      ? monthBudgetHeaderAmountByTxId({
          bills,
          overridesByBillId: overrideByBillId,
          skippedOccurrenceKeys,
          categoriesById,
          bucketsById,
          yearMonth,
          transactions,
          checkingBucketIds: checkingIds,
          estimateCoverageKeys,
          dueBillIdByTxId,
          sinkingBorrowByTxId,
        })[kind === 'planned' ? 'plannedByTxId' : 'unplannedByTxId']
      : monthBudgetOverspendAmountByTxId({
          kind: kind === 'planned-overspend' ? 'planned-overspend' : 'unplanned-overspend',
          unplannedAllowance: progress?.unplanned.allowance,
          bills,
          overridesByBillId: overrideByBillId,
          skippedOccurrenceKeys,
          categoriesById,
          bucketsById,
          yearMonth,
          transactions,
          checkingBucketIds: checkingIds,
          estimateCoverageKeys,
          dueBillIdByTxId,
          sinkingBorrowByTxId,
        })
    const rows: Array<{ tx: TransactionWithCategory; amount: number }> = []
    for (const tx of transactions) {
      const amount = Math.round(amountById.get(tx.id) ?? 0)
      if (amount > 0) rows.push({ tx, amount })
    }
    return rows
  }, [
    isTxKind,
    isUsedKind,
    kind,
    progress,
    bills,
    overrideByBillId,
    skippedOccurrenceKeys,
    categoriesById,
    bucketsById,
    yearMonth,
    transactions,
    checkingIds,
    estimateCoverageKeys,
    dueBillIdByTxId,
    sinkingBorrowByTxId,
  ])

  const searchActive = !isBlankSearch(searchQuery)

  const visibleTxRows = useMemo(() => {
    if (!searchActive) return txRows
    return txRows.filter(({ tx, amount }) =>
      matchesTransactionSearch(searchQuery, tx, {
        planKind:
          kind === 'planned' || kind === 'unplanned'
            ? kind
            : planKindByTxId.get(tx.id),
        overspend:
          kind === 'unplanned-overspend' || kind === 'sinking-overspend',
        sinkingFund: Boolean(
          tx.category_id && sinkingCategoryIds.has(tx.category_id),
        ),
        shownAmount: amount,
      }),
    )
  }, [
    searchActive,
    searchQuery,
    txRows,
    kind,
    planKindByTxId,
    sinkingCategoryIds,
  ])

  // Estimates: projections that fill Upcoming / Unscheduled.
  const sinking = useMemo(() => {
    if (!isSinkingKind) return { total: 0, funds: [] }
    return sinkingOverspendForMonth({
      buckets,
      movements,
      transactions,
      yearMonth,
    })
  }, [isSinkingKind, buckets, movements, transactions, yearMonth])

  const visibleSinking = useMemo(() => {
    if (!isSinkingKind || !searchActive) return sinking
    const funds = sinking.funds
      .map((fund) => {
        const rows = fund.rows.filter(({ tx, amount }) =>
          matchesTransactionSearch(searchQuery, tx, {
            planKind: planKindByTxId.get(tx.id),
            overspend: true,
            sinkingFund: Boolean(
              tx.category_id && sinkingCategoryIds.has(tx.category_id),
            ),
            shownAmount: amount,
            extraText: [fund.name],
          }),
        )
        return {
          ...fund,
          rows,
          amount: rows.reduce((sum, row) => sum + row.amount, 0),
        }
      })
      .filter((fund) => fund.rows.length > 0)
    return {
      total: funds.reduce((sum, fund) => sum + fund.amount, 0),
      funds,
    }
  }, [
    isSinkingKind,
    searchActive,
    sinking,
    searchQuery,
    planKindByTxId,
    sinkingCategoryIds,
  ])

  const projectionItems = useMemo<MonthBudgetProjectionItem[]>(() => {
    if (isTxKind || isSinkingKind || !progress) return []
    const estimateRows = buildMonthBudgetEstimateRows({
      bills,
      overridesByBillId: overrideByBillId,
      skippedOccurrenceKeys,
      categoriesById,
      bucketsById,
      yearMonth,
      transactions,
      checkingBucketIds: checkingIds,
      dueBillIdByTxId,
    })
    const track = progress.planned
    if (kind === 'upcoming') {
      return listMonthBudgetUpcomingItems({
        estimateRows,
        bills,
        overridesByBillId: overrideByBillId,
        skippedOccurrenceKeys,
        logByOccurrenceKey,
        yearMonth,
        today: todayIso(),
        limit: track.upcoming,
      })
    }
    return listMonthBudgetUnscheduledItems({
      estimateRows,
      bills,
      limit: track.unscheduled,
    })
  }, [
    isTxKind,
    isSinkingKind,
    progress,
    kind,
    bills,
    overrideByBillId,
    skippedOccurrenceKeys,
    logByOccurrenceKey,
    categoriesById,
    bucketsById,
    yearMonth,
    transactions,
    checkingIds,
    dueBillIdByTxId,
  ])

  const visibleProjectionItems = useMemo(() => {
    if (isTxKind || isSinkingKind || !searchActive) return projectionItems
    return projectionItems.filter((item) => {
      const { bill, occurredOn, amount } = item
      const display = getRecurringBillDisplayParts(
        bill,
        categoriesById,
        bucketsById,
      )
      const linkedToSinkingFund = display.isTransfer
        ? Boolean(
            bill.to_bucket_id &&
              bucketsById.get(bill.to_bucket_id)?.kind === 'sinking',
          )
        : Boolean(
            display.childName &&
              bill.category_id &&
              sinkingCategoryIds.has(bill.category_id),
          )
      return matchesRecurringBillSearch(searchQuery, bill, display, {
        amount,
        planTag: estimatePlanTag(bill, categoriesById, bucketsById),
        meta:
          occurredOn != null
            ? formatRecurringMeta(bill, cursor, { occurredOn })
            : null,
        occurredOn,
        sinkingFund: linkedToSinkingFund,
      })
    })
  }, [
    isTxKind,
    isSinkingKind,
    searchActive,
    projectionItems,
    searchQuery,
    categoriesById,
    bucketsById,
    sinkingCategoryIds,
    cursor,
  ])

  const txGroups = useMemo(() => {
    const byDate = new Map<string, typeof visibleTxRows>()
    for (const row of visibleTxRows) {
      const list = byDate.get(row.tx.occurred_on) ?? []
      list.push(row)
      byDate.set(row.tx.occurred_on, list)
    }
    for (const list of byDate.values()) {
      list.sort((a, b) => compareHistoryDayDisplay(a.tx, b.tx))
    }
    return [...byDate.entries()].sort(([a], [b]) => (a < b ? 1 : -1))
  }, [visibleTxRows])

  const projectionGroups = useMemo(() => {
    const byDate = new Map<string, MonthBudgetProjectionItem[]>()
    for (const item of visibleProjectionItems) {
      const key = item.occurredOn ?? NO_DATE_KEY
      const list = byDate.get(key) ?? []
      list.push(item)
      byDate.set(key, list)
    }
    return [...byDate.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
  }, [visibleProjectionItems])

  const dayKeys = useMemo(
    () =>
      isSinkingKind
        ? visibleSinking.funds.map((fund) => `${persistPrefix}:${fund.bucketId}`)
        : (isTxKind ? txGroups : projectionGroups).map(
            ([date]) => `${persistPrefix}:${date}`,
          ),
    [isSinkingKind, visibleSinking.funds, isTxKind, txGroups, projectionGroups, persistPrefix],
  )

  // Keep the frame chevron aligned with persisted day open state.
  useEffect(() => {
    setForce((prev) => {
      const expanded = areAllCollapseOpen(dayKeys, true)
      return prev.expanded === expanded ? prev : { ...prev, expanded }
    })
  }, [dayKeys, collapseTick, force.version])

  const total = isSinkingKind
    ? visibleSinking.total
    : isTxKind
      ? visibleTxRows.reduce((sum, row) => sum + row.amount, 0)
      : visibleProjectionItems.reduce((sum, item) => sum + item.amount, 0)
  const itemCount = isSinkingKind
    ? visibleSinking.funds.reduce((sum, fund) => sum + fund.rows.length, 0)
    : isTxKind
      ? visibleTxRows.length
      : visibleProjectionItems.length
  const loading = isSinkingKind
    ? txLoading || bucketsLoading
    : txLoading || progressLoading || !progress

  async function confirmDelete() {
    if (!pendingDeleteId) return
    setDeleting(true)
    try {
      await deleteTransaction(pendingDeleteId)
      setPendingDeleteId(null)
      setOpenSwipeId(null)
      showAppToast(`Deleted ${ActionEmoji.delete}`)
      await reload({ silent: true })
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : 'Failed to delete')
    } finally {
      setDeleting(false)
    }
  }

  function toggleAll(expanded: boolean) {
    setForce((prev) => ({ expanded, version: prev.version + 1 }))
  }

  function renderTxRows(rows: typeof visibleTxRows) {
    return rows.map(({ tx, amount }) => (
      <HistoryTxSwipeRow
        key={tx.id}
        id={tx.id}
        sortable={false}
        open={openSwipeId === tx.id}
        onOpenChange={(open) => setOpenSwipeId(open ? tx.id : null)}
        onDelete={() => {
          setOpenSwipeId(tx.id)
          setPendingDeleteId(tx.id)
        }}
        completeLater={tx.complete_later}
        onContentClick={() =>
          navigate(`/transaksi/${tx.id}`, { replace: true })
        }
      >
        <HistoryTxRowBody
          tx={tx}
          sinkingCategoryIds={sinkingCategoryIds}
          planKind={
            kind === 'planned' || kind === 'unplanned'
              ? kind
              : planKindByTxId.get(tx.id)
          }
          showOverspendLabel={
            kind === 'unplanned-overspend' || kind === 'sinking-overspend'
          }
          amountOverride={amount}
          amountClassName={
            isOverEstimateKind ? OVER_ESTIMATE_TONE_CLASS : undefined
          }
        />
      </HistoryTxSwipeRow>
    ))
  }

  function renderProjectionRows(items: MonthBudgetProjectionItem[]) {
    return items.map((item) => {
      const { bill, occurredOn, amount } = item
      const display = getRecurringBillDisplayParts(
        bill,
        categoriesById,
        bucketsById,
      )
      const linkedToSinkingFund = display.isTransfer
        ? Boolean(
            bill.to_bucket_id &&
              bucketsById.get(bill.to_bucket_id)?.kind === 'sinking',
          )
        : Boolean(
            display.childName &&
              bill.category_id &&
              sinkingCategoryIds.has(bill.category_id),
          )
      return (
        <button
          key={`${bill.id}:${occurredOn ?? NO_DATE_KEY}`}
          type="button"
          onClick={() => navigate(`/pengaturan/recurring/${bill.id}`)}
          className="flex w-full items-start gap-2.5 rounded-xl bg-white px-3 py-2.5 text-left shadow-sm dark:bg-neutral-800"
        >
          <RecurringBillRowContent
            bill={{ ...bill, amount }}
            display={display}
            displayAmount={amount}
            linkedToSinkingFund={linkedToSinkingFund}
            showMeta={occurredOn != null}
            monthCursor={occurredOn != null ? cursor : undefined}
            occurredOn={occurredOn ?? undefined}
          />
        </button>
      )
    })
  }

  const hasContent = itemCount > 0

  return (
    <PlanSubPage
      title={title}
      icon={monthBudgetDetailIcon(kind)}
      description={monthBudgetDetailDescription(kind)}
    >
      <div onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
        <MonthPager
          monthLabel={monthLabel}
          canGoNext={canGoNext}
          onPrev={goPrevMonth}
          onNext={goNextMonth}
        />

        {!loading && !error && (
          <div className="mt-2 rounded-lg bg-white px-2.5 py-1.5 shadow-sm dark:bg-neutral-800">
            <div className="min-w-0 text-center">
              <p className="text-[9px] leading-tight text-neutral-400">
                {title}
              </p>
              <p
                className={`truncate text-[11px] font-semibold leading-tight ${
                  isOverEstimateKind
                    ? OVER_ESTIMATE_TONE_CLASS
                    : isSinkingKind || isOverspendKind
                      ? AMOUNT_OUT_CLASS
                      : isUsedKind
                        ? 'text-neutral-800 dark:text-white'
                        : amountToneClass(true)
                }`}
              >
                {formatRupiah(total)}
              </p>
            </div>
          </div>
        )}

        {loading && (
          <p className="mt-6 text-center text-sm text-neutral-400">Loading…</p>
        )}
        {error && (
          <p className="mt-6 text-center text-sm text-red-500">{error}</p>
        )}

        {!loading && !error && (
          <div className="mt-4">
            <GroupedListFrame
              label={
                isSinkingKind
                  ? 'Sinking Funds'
                  : isTxKind
                    ? 'Transactions'
                    : 'Estimates'
              }
              expanded={force.expanded}
              onToggle={toggleAll}
            >
              <SearchField
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder={
                  isTxKind || isSinkingKind
                    ? 'Search transactions…'
                    : 'Search estimates…'
                }
                aria-label={
                  isTxKind || isSinkingKind
                    ? 'Search transactions'
                    : 'Search estimates'
                }
                className="mb-3 min-w-0"
              />
              {!hasContent ? (
                <p className="rounded-xl bg-white p-3 text-center text-sm text-neutral-500 shadow-sm dark:bg-neutral-800 dark:text-neutral-400">
                  {searchActive
                    ? 'No matches.'
                    : isSinkingKind
                      ? 'No sinking fund overspend this month.'
                      : isTxKind
                        ? 'No transactions this month.'
                        : 'Nothing to show this month.'}
                </p>
              ) : (
                <div className="space-y-5">
                  {isSinkingKind
                    ? visibleSinking.funds.map((fund) => (
                        <CollapsibleDayGroup
                          key={fund.bucketId}
                          title={`${fund.icon} ${fund.name}`}
                          persistKey={`${persistPrefix}:${fund.bucketId}`}
                          forceOpen={
                            force.version > 0 ? force.expanded : undefined
                          }
                          forceVersion={force.version}
                          onOpenChange={() => setCollapseTick((n) => n + 1)}
                          trailing={
                            <p
                              className={`text-xs font-medium ${AMOUNT_OUT_CLASS}`}
                            >
                              -{formatRupiah(fund.amount)}
                            </p>
                          }
                        >
                          <div className="space-y-2">
                            {renderTxRows(fund.rows)}
                          </div>
                        </CollapsibleDayGroup>
                      ))
                    : isTxKind
                    ? txGroups.map(([date, rows]) => {
                        const dayTotal = rows.reduce(
                          (sum, { tx, amount }) =>
                            tx.type === 'expense' ? sum - amount : sum,
                          0,
                        )
                        return (
                          <CollapsibleDayGroup
                            key={date}
                            title={formatDateLabel(date)}
                            persistKey={`${persistPrefix}:${date}`}
                            forceOpen={
                              force.version > 0 ? force.expanded : undefined
                            }
                            forceVersion={force.version}
                            onOpenChange={() => setCollapseTick((n) => n + 1)}
                            trailing={
                              <p
                                className={`text-xs font-medium ${amountToneClass(dayTotal >= 0)}`}
                              >
                                {dayTotal < 0 ? '-' : '+'}
                                {formatRupiah(Math.abs(dayTotal))}
                              </p>
                            }
                          >
                            <div className="space-y-2">
                              {renderTxRows(rows)}
                            </div>
                          </CollapsibleDayGroup>
                        )
                      })
                    : projectionGroups.map(([date, items]) => (
                        <CollapsibleDayGroup
                          key={date}
                          title={
                            date === NO_DATE_KEY ? 'No Date' : formatDateLabel(date)
                          }
                          persistKey={`${persistPrefix}:${date}`}
                          forceOpen={
                            force.version > 0 ? force.expanded : undefined
                          }
                          forceVersion={force.version}
                          onOpenChange={() => setCollapseTick((n) => n + 1)}
                        >
                          <div className="space-y-2">
                            {renderProjectionRows(items)}
                          </div>
                        </CollapsibleDayGroup>
                      ))}
                </div>
              )}
            </GroupedListFrame>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingDeleteId != null}
        title="Delete transaction?"
        message="This cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        busy={deleting}
        onCancel={() => {
          if (deleting) return
          setPendingDeleteId(null)
        }}
        onConfirm={() => void confirmDelete()}
      />
    </PlanSubPage>
  )
}
