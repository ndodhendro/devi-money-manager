import {
  AMOUNTS_DIFFER_LABEL,
  AMOUNTS_DIFFER_LABEL_CLASS,
} from '../lib/types'

interface AmountsDifferLabelProps {
  className?: string
  /** Explains the two rates. Visible text stays the short label. */
  title?: string
}

/** Text-only marker when a sinking fund's transfer rate and expense rate differ. */
export function AmountsDifferLabel({
  className = '',
  title = AMOUNTS_DIFFER_LABEL,
}: AmountsDifferLabelProps) {
  return (
    <span
      className={`shrink-0 text-xs font-medium leading-none ${AMOUNTS_DIFFER_LABEL_CLASS} ${className}`}
      title={title}
      aria-label={title}
    >
      {AMOUNTS_DIFFER_LABEL}
    </span>
  )
}
