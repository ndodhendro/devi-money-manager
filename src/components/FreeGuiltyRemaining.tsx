import { PlanBudgetRow } from './PlanBudgetRow'
import {
  EMPTY_MONTH_BUDGET_PROGRESS,
  type BudgetTrackProgress,
  type MonthBudgetProgress,
} from '../lib/freeGuiltyProgress'
import { makeMoneyPlanBucket } from '../lib/moneyPlan'
import { monthBudgetDetailPath } from '../lib/monthBudgetDetail'

const INSET_SURFACE = 'ml-3 bg-white shadow-sm dark:bg-neutral-800'

function BudgetTrackRow({ track }: { track: BudgetTrackProgress }) {
  const showProjection = track.label === 'Planned'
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
      mode="ceiling"
      ceilingStatusPlacement="under-title"
      surfaceClassName={track.emphasize ? INSET_SURFACE : undefined}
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
      ]}
      upcomingTo={
        showProjection ? monthBudgetDetailPath('upcoming') : undefined
      }
      unscheduledTo={
        showProjection ? monthBudgetDetailPath('unscheduled') : undefined
      }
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
      <BudgetTrackRow track={progress.planned} />
      <BudgetTrackRow track={progress.unplanned} />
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
