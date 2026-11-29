import { PlanBudgetAmount } from './PlanBudgetRow'
import {
  BUDGET_USED_SOURCE_LABELS,
  budgetUsedGrandTotal,
  budgetUsedSinkingTotal,
  budgetUsedSpendTotal,
  type BudgetUsedBySource,
} from '../lib/estimateProgress'
import { formatRupiah } from '../lib/format'

function AmountRow({
  label,
  actual,
  tone = 'muted',
  className = '',
}: {
  label: string
  actual: number
  tone?: 'emphasis' | 'muted'
  className?: string
}) {
  return (
    <li className={`flex items-center justify-between gap-2 ${className}`.trim()}>
      <span className="text-xs text-neutral-500 dark:text-neutral-400">
        {label}
      </span>
      <PlanBudgetAmount actual={actual} tone={tone} />
    </li>
  )
}

/** Monthly Progress headline: one source breakdown of budget used. */
export function BudgetUsedSummary({
  source,
}: {
  source: BudgetUsedBySource
}) {
  const used = budgetUsedGrandTotal(source)
  const spend = budgetUsedSpendTotal(source)
  const sinking = budgetUsedSinkingTotal(source)

  return (
    <section aria-label="Budget Used">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
          Budget Used
        </p>
        <p className="text-sm font-semibold text-neutral-800 dark:text-white">
          {formatRupiah(used)}
        </p>
      </div>
      <ul className="space-y-1">
        <AmountRow
          label={BUDGET_USED_SOURCE_LABELS.estimates}
          actual={source.estimates}
        />
        <AmountRow
          label={BUDGET_USED_SOURCE_LABELS.unplanned}
          actual={source.unplanned}
        />
        <AmountRow
          label={BUDGET_USED_SOURCE_LABELS.spend}
          actual={spend}
          tone="emphasis"
          className="border-t border-neutral-200 pt-1.5 dark:border-neutral-700"
        />
        <AmountRow
          label={BUDGET_USED_SOURCE_LABELS.sinking}
          actual={sinking}
        />
      </ul>
    </section>
  )
}
