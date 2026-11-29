import { PlanBudgetRow } from './PlanBudgetRow'
import {
  EMPTY_MONTH_BUDGET_PROGRESS,
  HISTORY_PLAN_KIND_TEXT_CLASS,
  type BudgetTrackProgress,
  type HistoryPlanKind,
  type MonthBudgetProgress,
} from '../lib/freeGuiltyProgress'
import { makeMoneyPlanBucket } from '../lib/moneyPlan'
import { monthBudgetDetailPath } from '../lib/monthBudgetDetail'

function BudgetTrackRow({
  track,
  kind,
}: {
  track: BudgetTrackProgress
  kind: HistoryPlanKind
}) {
  const showProjection = kind === 'planned'
  const detailKind = showProjection ? 'planned-overspend' : 'unplanned-overspend'
  return (
    <PlanBudgetRow
      bucket={makeMoneyPlanBucket(
        track.label,
        track.allowance,
        track.used,
        'ceiling',
      )}
      barClass={track.barClass}
      labelClassName={HISTORY_PLAN_KIND_TEXT_CLASS[kind]}
      mode="ceiling"
      ceilingStatusPlacement="under-title"
      hideOverBy={kind === 'unplanned'}
      hideLeft={kind === 'unplanned'}
      barUnderHeader
      upcoming={showProjection ? track.upcoming : 0}
      unscheduled={showProjection ? track.unscheduled : 0}
      showZeroTarget
      alwaysShowProjection={showProjection}
      detailRows={[
        {
          label: 'Overspend',
          amount: track.overspendAmount,
          to: monthBudgetDetailPath(detailKind),
        },
        ...(kind === 'unplanned'
          ? [
              {
                label: 'Underspend',
                amount: track.remaining,
              },
            ]
          : []),
      ]}
      upcomingTo={
        showProjection ? monthBudgetDetailPath('upcoming') : undefined
      }
      unscheduledTo={
        showProjection ? monthBudgetDetailPath('unscheduled') : undefined
      }
      headerTo={monthBudgetDetailPath(kind)}
    />
  )
}

/** Shared tracks on the Plan hub. */
export function FreeGuiltyRemainingBlock({
  progress,
}: {
  progress: MonthBudgetProgress
}) {
  return (
    <div className="space-y-2">
      <BudgetTrackRow track={progress.planned} kind="planned" />
      <BudgetTrackRow track={progress.unplanned} kind="unplanned" />
    </div>
  )
}

/** Plan-hub glance. Always rendered so Track Progress does not jump. */
export function FreeGuiltyRemainingGlance({
  progress,
}: {
  progress: MonthBudgetProgress | null
}) {
  return (
    <section className="mt-6" aria-busy={progress == null}>
      <p className="mb-2 text-sm font-medium text-neutral-600 dark:text-neutral-300">
        Month Budget
      </p>
      <FreeGuiltyRemainingBlock
        progress={progress ?? EMPTY_MONTH_BUDGET_PROGRESS}
      />
    </section>
  )
}
