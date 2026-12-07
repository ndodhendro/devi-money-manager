import { NO_EXPENSE_LABEL, NO_EXPENSE_LABEL_CLASS } from '../lib/types'

interface NoExpenseLabelProps {
  className?: string
}

/** Text-only marker for sinking funds with no Cashflow Estimate expense. */
export function NoExpenseLabel({ className = '' }: NoExpenseLabelProps) {
  return (
    <span
      className={`shrink-0 text-xs font-medium leading-none ${NO_EXPENSE_LABEL_CLASS} ${className}`}
      title={NO_EXPENSE_LABEL}
      aria-label={NO_EXPENSE_LABEL}
    >
      {NO_EXPENSE_LABEL}
    </span>
  )
}
