import { AMOUNT_OUT_CLASS, formatPctLabel, formatRupiah } from '../lib/format'
import type { MoneyPlanBucket } from '../lib/moneyPlan'
import type { Circle, Owner } from '../lib/types'
import { isCircle, isOwner } from '../lib/types'
import { type ReactNode, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleBadge } from './CircleBadge'
import { CollapseChevron } from './CollapseChevron'
import { OwnerBadge } from './OwnerBadge'

/** Spend ceiling: green at/under 100%, red when over. */
function spendFillClass(displayPct: number): string {
  if (displayPct > 100) return 'bg-red-500'
  return 'bg-emerald-500'
}

/** Fund floor: red below 100%, green at/above 100%. */
function fundFillClass(displayPct: number): string {
  if (displayPct < 100) return 'bg-red-500'
  return 'bg-emerald-500'
}

/** Same hue as the spend/fund fill (text variant of the bar color). */
function spendStatusColorClass(displayPct: number): string {
  if (displayPct > 100) return 'text-red-500'
  return 'text-emerald-500'
}

function fundStatusColorClass(displayPct: number): string {
  if (displayPct < 100) return 'text-red-500'
  return 'text-emerald-500'
}

function RowChevron() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className="shrink-0 text-neutral-400"
    >
      <path
        d="M9 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Full-width tappable row (label left, amount right) for detail rows. */
function DetailRowLink({
  to,
  className,
  children,
}: {
  to: string
  className: string
  children: ReactNode
}) {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      onClick={() => navigate(to)}
      className={`${className} py-0.5 active:opacity-60`}
    >
      {children}
    </button>
  )
}

export type PlanBudgetDetailStack = {
  childIcon?: string | null
  childName?: string | null
  note?: string | null
  owner?: Owner | null
  circle?: Circle | null
  isTransfer?: boolean
}

/** Title-row or under-title amount pair. */
export function PlanBudgetAmount({
  actual,
  target,
  prefix,
  tone = 'emphasis',
}: {
  actual: number
  target?: number | null
  prefix?: string
  /** `emphasis` = title-strength (white in dark). `muted` = gray secondary. */
  tone?: 'emphasis' | 'muted'
}) {
  const colorClass =
    tone === 'muted'
      ? 'font-normal text-neutral-400'
      : 'font-semibold text-neutral-800 dark:text-white'
  return (
    <p className={`shrink-0 text-right text-xs leading-none ${colorClass}`}>
      {prefix ? <span>{prefix} </span> : null}
      <span>{formatRupiah(actual)}</span>
      {target != null && target > 0 ? (
        <span> / {formatRupiah(target)}</span>
      ) : null}
    </p>
  )
}

export function PlanBudgetRow({
  bucket,
  hint,
  hintAlign = 'left',
  headlineAmount,
  barClass,
  mode,
  progressKind = 'spend',
  icon,
  surfaceClassName,
  labelClassName,
  leading,
  trailing,
  badge,
  showMetrics = true,
  alertHint,
  showToGo = true,
  ceilingStatusPlacement = 'below-bar',
  hideOverBy = false,
  hideLeft = false,
  barUnderHeader = false,
  floorStatusPlacement = 'below-bar',
  detailStack = null,
  upcoming = 0,
  unscheduled = 0,
  footerNote,
  footerNoteClassName,
  pctClassName,
  showZeroTarget = false,
  alwaysShowProjection = false,
  detailRows,
  upcomingTo,
  unscheduledTo,
  headerTo,
}: {
  bucket: MoneyPlanBucket
  hint?: ReactNode
  /** Under-title hint alignment. Default left; sinking funded/target uses right. */
  hintAlign?: 'left' | 'right'
  /** Replaces the title-row actual/target. Progress bar still uses `bucket`. */
  headlineAmount?: ReactNode
  barClass: string
  mode: 'floor' | 'ceiling'
  /**
   * Spend ceiling (default): green ≤100%, red when over.
   * Fund floor: red below 100%, green at/above 100% (transfer estimates).
   * Only applies when mode is ceiling; floor mode still uses barClass.
   */
  progressKind?: 'spend' | 'fund'
  icon?: string
  /** Override card background (default white / dark neutral-800). */
  surfaceClassName?: string
  /** Title color. Month Budget uses the Planned / Unplanned history tones. */
  labelClassName?: string
  /** Optional control before the icon (e.g. collapse chevron). */
  leading?: ReactNode
  /** Optional row action after the amounts (emoji-only). */
  trailing?: ReactNode
  /** Status label on the right of the remaining/to-go line. */
  badge?: { label: string; className: string } | null
  /**
   * When false, only show the title row (category header).
   * Hides amounts, hint, bar, %, to-go, and pace label.
   */
  showMetrics?: boolean
  /** Amber note (e.g. missed sinking transfers). */
  alertHint?: string | null
  /** Floor status line (“Rp X to go” / “Target reached”). Savings sinking hides this. */
  showToGo?: boolean
  /**
   * Ceiling remaining/over line: under title (hint slot) or above the % label.
   * Month Budget uses under-title; Needs vs Wants keeps above-% + separate hint.
   */
  ceilingStatusPlacement?: 'under-title' | 'below-bar'
  /** Hide “Over by”. The Overspend row shows that amount instead. */
  hideOverBy?: boolean
  /** Hide “X left”. The Underspend row shows that amount instead. */
  hideLeft?: boolean
  /** Draw the progress bar under the title, above the detail rows. */
  barUnderHeader?: boolean
  /**
   * Floor “Rp X to go”: under title (right-aligned) or below the bar.
   * Pay Yourself First uses under-title.
   */
  floorStatusPlacement?: 'under-title' | 'below-bar'
  /**
   * History-like vertical meta (child → note → Needs/Wants) with tight gaps.
   * When set, replaces the single hint line under the title.
   */
  detailStack?: PlanBudgetDetailStack | null
  /**
   * Tentative upcoming amount on a ceiling track (Month Budget Planned
   * Needs/Wants). Recorded used / “X left” stay actual; the lighter bar
   * segment and a second leftover line show the projection.
   */
  upcoming?: number
  /** Remaining room on non-recurring Cashflow Estimate lines. */
  unscheduled?: number
  /** Overrides the floor footer left text (e.g. sinking pace vs expected). */
  footerNote?: string | null
  footerNoteClassName?: string
  /** Overrides the percent label color (e.g. sinking fund past 100%). */
  pctClassName?: string
  /**
   * Keep ceiling amounts, remaining line, and bar visible when target is 0
   * so Month Budget cards do not change height while data loads.
   */
  showZeroTarget?: boolean
  /**
   * Always show Upcoming / Unscheduled rows (including Rp 0) so Planned
   * Needs/Wants keep a stable height before those amounts arrive.
   */
  alwaysShowProjection?: boolean
  /**
   * Extra label / amount lines under the title block (Month Budget Buffer
   * and Guilt-Free Fund overspend split). Shown even when the amount is 0.
   */
  detailRows?: {
    label: string
    amount: number
    to?: string
    className?: string
    /** Shown under this row. The row toggles them in place and does not navigate. */
    children?: {
      label: string
      amount: number
    }[]
  }[]
  /** Makes the Upcoming line open its detail page. */
  upcomingTo?: string
  /** Makes the Unscheduled line open its detail page. */
  unscheduledTo?: string
  /** Makes the title row open its detail page (Month Budget header). */
  headerTo?: string
}) {
  const navigate = useNavigate()
  const [openDetailLabels, setOpenDetailLabels] = useState<Set<string>>(
    () => new Set(),
  )
  const upcomingSafe = Math.max(0, Math.round(upcoming))
  const unscheduledSafe = Math.max(0, Math.round(unscheduled))
  const projectedAdd = upcomingSafe + unscheduledSafe
  const projectedRemaining = Math.max(
    0,
    bucket.target - bucket.actual - projectedAdd,
  )
  const rawPct =
    bucket.target > 0
      ? bucket.ratio * 100
      : bucket.actual > 0
        ? 100
        : 0
  const actualPct =
    bucket.target > 0
      ? Math.min(100, Math.max(0, (bucket.actual / bucket.target) * 100))
      : bucket.actual > 0
        ? 100
        : 0
  const upcomingPct =
    bucket.target > 0 && upcomingSafe > 0
      ? Math.min(100 - actualPct, (upcomingSafe / bucket.target) * 100)
      : 0
  const unscheduledPct =
    bucket.target > 0 && unscheduledSafe > 0
      ? Math.min(
          100 - actualPct - upcomingPct,
          (unscheduledSafe / bucket.target) * 100,
        )
      : 0
  const hasProjectedFill = upcomingPct > 0 || unscheduledPct > 0
  /** Bar width always 0–100; % label shows actual used/progress (may exceed 100). */
  const barPct = Math.min(100, Math.max(0, rawPct))
  const displayPct = Math.max(0, rawPct)
  const ceilingOver =
    mode === 'ceiling' && bucket.actual > bucket.target && bucket.target > 0
  const floorOver =
    mode === 'floor' && bucket.actual > bucket.target && bucket.target > 0
  const isFundGoal = progressKind === 'fund'
  const fillClass =
    mode === 'ceiling'
      ? isFundGoal
        ? fundFillClass(displayPct)
        : spendFillClass(displayPct)
      : barClass
  const ceilingStatusColor =
    mode === 'ceiling'
      ? isFundGoal
        ? fundStatusColorClass(displayPct)
        : spendStatusColorClass(displayPct)
      : null
  const pctLabelClass =
    pctClassName ??
    ceilingStatusColor ??
    (floorOver
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-neutral-500 dark:text-neutral-400')
  const ceilingPctLabel = isFundGoal
    ? `${formatPctLabel(displayPct)} transferred`
    : `${formatPctLabel(displayPct)} used`
  const hasDisplayTarget = bucket.target > 0 || showZeroTarget
  const showFloorFooter =
    showMetrics && mode === 'floor' && bucket.target > 0
  const ceilingStatusText =
    mode === 'ceiling' && hasDisplayTarget
      ? ceilingOver
        ? hideOverBy
          ? null
          : `Over by ${formatRupiah(bucket.actual - bucket.target)}`
        : hideLeft
          ? null
          : `${formatRupiah(Math.max(0, bucket.remaining))} left`
      : null
  const projectedStatusText =
    mode === 'ceiling' &&
    projectedAdd > 0 &&
    bucket.target > 0 &&
    !ceilingOver
      ? `Underspend ${formatRupiah(projectedRemaining)}`
      : null
  const primaryCeilingStatusText = projectedStatusText ?? ceilingStatusText
  const secondaryCeilingStatusText = projectedStatusText
    ? ceilingStatusText
    : null
  const overTarget = Math.max(0, Math.round(bucket.actual - bucket.target))
  const toGo = Math.max(0, Math.round(bucket.target - bucket.actual))
  const floorStatusText =
    footerNote !== undefined
      ? footerNote
      : mode === 'floor' && bucket.target > 0
        ? floorOver
          ? `Over target ${formatRupiah(overTarget)}`
          : toGo > 0
            ? showToGo
              ? `${formatRupiah(toGo)} to go`
              : null
            : showToGo
              ? 'Target reached'
              : null
        : null
  const floorFooterClass =
    footerNoteClassName ??
    (floorOver
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-neutral-400')
  const floorStatusUnderTitle =
    showMetrics &&
    mode === 'floor' &&
    floorStatusPlacement === 'under-title' &&
    floorStatusText != null
  const useDetailStack = detailStack != null
  const ceilingStatusUnderTitle =
    !useDetailStack &&
    showMetrics &&
    mode === 'ceiling' &&
    ceilingStatusPlacement === 'under-title' &&
    ceilingStatusText != null
  const projectionTone = 'text-sky-600 dark:text-sky-400'
  const leftoverTone = 'text-emerald-600 dark:text-emerald-400'
  function metricRow(
    label: string,
    amount: number,
    to?: string,
    toneClass = 'text-neutral-400',
  ) {
    const rowClass = `flex w-full items-baseline justify-between gap-2 text-[11px] ${toneClass}`
    const content = (
      <>
        <span className="min-w-0 text-left">{label}</span>
        <span className="flex shrink-0 items-center gap-0.5 text-right tabular-nums whitespace-nowrap">
          {formatRupiah(amount)}
          {to ? <RowChevron /> : null}
        </span>
      </>
    )
    return to ? (
      <DetailRowLink to={to} className={rowClass}>
        {content}
      </DetailRowLink>
    ) : (
      <div className={rowClass}>{content}</div>
    )
  }
  const upcomingNode: ReactNode =
    alwaysShowProjection || upcomingSafe > 0
      ? metricRow('Upcoming', upcomingSafe, upcomingTo, projectionTone)
      : null
  const unscheduledNode: ReactNode =
    alwaysShowProjection || unscheduledSafe > 0
      ? metricRow(
          'Unscheduled',
          unscheduledSafe,
          unscheduledTo,
          projectionTone,
        )
      : null
  const projectedRemainingRow =
    projectedStatusText != null
      ? metricRow(
          'Underspend',
          projectedRemaining,
          undefined,
          leftoverTone,
        )
      : null
  const splitProjectionRows = upcomingNode != null && unscheduledNode != null
  const hintUnderTitle =
    !useDetailStack &&
    showMetrics &&
    !splitProjectionRows &&
    (hint || upcomingNode || unscheduledNode)
      ? (hint ?? upcomingNode ?? unscheduledNode)
      : null
  const showUnderTitleRow =
    ceilingStatusUnderTitle ||
    hintUnderTitle != null ||
    floorStatusUnderTitle
  const showCeilingBelowBar =
    !useDetailStack &&
    showMetrics &&
    mode === 'ceiling' &&
    hasDisplayTarget &&
    ceilingStatusPlacement === 'below-bar' &&
    ceilingStatusText != null
  const showCeilingOnGroupRow =
    useDetailStack &&
    showMetrics &&
    mode === 'ceiling' &&
    hasDisplayTarget &&
    ceilingStatusText != null
  const projectionStatusInSplit =
    splitProjectionRows && ceilingStatusUnderTitle
  const detailRowNodes =
    showMetrics && detailRows && detailRows.length > 0
      ? detailRows.map((row) => {
          const tone =
            row.className ??
            (row.label === 'Overspend'
              ? AMOUNT_OUT_CLASS
              : row.label === 'Underspend'
                ? leftoverTone
                : undefined)
          const children = row.children ?? []
          if (children.length === 0) {
            return (
              <div key={row.label}>
                {metricRow(row.label, row.amount, row.to, tone)}
              </div>
            )
          }
          const open = openDetailLabels.has(row.label)
          return (
            <div key={row.label}>
              <button
                type="button"
                className={`flex w-full items-baseline justify-between gap-2 text-left text-[11px] ${tone ?? 'text-neutral-400'}`}
                aria-expanded={open}
                onClick={() => {
                  setOpenDetailLabels((current) => {
                    const next = new Set(current)
                    if (next.has(row.label)) next.delete(row.label)
                    else next.add(row.label)
                    return next
                  })
                }}
              >
                <span className="min-w-0 text-left">{row.label}</span>
                <span className="flex shrink-0 items-center gap-0.5 text-right tabular-nums whitespace-nowrap">
                  {formatRupiah(row.amount)}
                  <CollapseChevron expanded={open} size={12} />
                </span>
              </button>
              {open ? (
                <div className="mt-1 space-y-1 pl-3">
                  {children.map((child) => (
                    <div
                      key={child.label}
                      className={`flex items-baseline justify-between gap-2 text-[11px] ${tone ?? 'text-neutral-400'}`}
                    >
                      <span className="min-w-0 text-left">{child.label}</span>
                      <span className="shrink-0 text-right tabular-nums whitespace-nowrap">
                        {formatRupiah(child.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )
        })
      : null

  const floorFooterText =
    floorStatusPlacement === 'below-bar' ? floorStatusText : null
  const showFloorFooterRow =
    showFloorFooter && (floorFooterText != null || badge)

  const amountNode =
    headlineAmount ??
    (showMetrics ? (
      <p className="min-w-0 flex-1 text-right text-xs leading-snug text-neutral-500">
        <span className="font-semibold text-neutral-700 dark:text-neutral-200">
          {formatRupiah(bucket.actual)}
        </span>
        {hasDisplayTarget && <span> / {formatRupiah(bucket.target)}</span>}
      </p>
    ) : (
      <p className="shrink-0 text-right text-xs font-semibold leading-none text-neutral-700 dark:text-neutral-200">
        {formatRupiah(bucket.actual)}
      </p>
    ))

  const stackChild = detailStack?.childName?.trim() || null
  const stackNote = detailStack?.note?.trim() || null
  const stackOwner = isOwner(detailStack?.owner) ? detailStack.owner : 'suami'
  const stackCircle = isCircle(detailStack?.circle)
    ? detailStack.circle
    : 'hd_family'
  const stackIsTransfer = detailStack?.isTransfer ?? false
  const showProgressBar =
    showMetrics && (bucket.target > 0 || (showZeroTarget && mode === 'ceiling'))
  const progressBar = showProgressBar ? (
    <div className={barUnderHeader ? 'mt-1.5' : 'mt-2'}>
      {showCeilingBelowBar ? (
        <div className="mb-0.5 space-y-0.5">
          <p
            className={`text-right tabular-nums ${
              projectedStatusText
                ? 'text-[11px] text-neutral-400'
                : `text-xs font-semibold ${ceilingStatusColor}`
            }`}
          >
            {primaryCeilingStatusText}
          </p>
          {secondaryCeilingStatusText && !projectedStatusText ? (
            <p
              className={`text-right text-[11px] font-semibold tabular-nums ${ceilingStatusColor}`}
            >
              {secondaryCeilingStatusText}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-700">
          {hasProjectedFill ? (
            <div className="flex h-full w-full">
              {actualPct > 0 ? (
                <div
                  className={`h-full shrink-0 ${fillClass}`}
                  style={{ width: `${actualPct}%` }}
                />
              ) : null}
              {upcomingPct > 0 ? (
                <div
                  className={`h-full shrink-0 ${fillClass} opacity-40`}
                  style={{ width: `${upcomingPct}%` }}
                />
              ) : null}
              {unscheduledPct > 0 ? (
                <div
                  className={`h-full shrink-0 ${fillClass} opacity-25`}
                  style={{ width: `${unscheduledPct}%` }}
                />
              ) : null}
            </div>
          ) : (
            <div
              className={`h-full rounded-full ${fillClass}`}
              style={{ width: `${barPct}%` }}
            />
          )}
        </div>
        <span
          className={`shrink-0 text-[11px] font-semibold tabular-nums ${pctLabelClass}`}
          aria-label={
            mode === 'ceiling'
              ? ceilingPctLabel
              : `${formatPctLabel(displayPct)} progress`
          }
        >
          {mode === 'ceiling' ? ceilingPctLabel : formatPctLabel(displayPct)}
        </span>
      </div>
    </div>
  ) : null

  return (
    <div
      className={`rounded-xl px-3 py-2.5 shadow-sm ${
        surfaceClassName ?? 'bg-white dark:bg-neutral-800'
      }`}
    >
      <div className="flex items-start gap-2">
        {leading}
        {icon != null && (
          <span className="text-xl leading-none" aria-hidden>
            {icon}
          </span>
        )}
        {useDetailStack ? (
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
              <p className="truncate text-xs font-semibold leading-none text-neutral-800 dark:text-white">
                {bucket.label}
              </p>
              {amountNode}
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
              {stackChild ? (
                <p className="flex min-w-0 items-center gap-1 text-xs leading-none text-neutral-400">
                  {detailStack?.childIcon ? (
                    <span className="shrink-0" aria-hidden>
                      {detailStack.childIcon}
                    </span>
                  ) : null}
                  <span className="truncate">{stackChild}</span>
                </p>
              ) : stackIsTransfer ? (
                <p className="truncate text-xs leading-none text-neutral-400">
                  Transfer
                </p>
              ) : (
                <span className="invisible truncate text-xs leading-none">
                  .
                </span>
              )}
              <OwnerBadge owner={stackOwner} size="inline" />
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
              {stackNote ? (
                <p className="truncate text-xs leading-none text-neutral-500 dark:text-neutral-400">
                  {stackNote}
                </p>
              ) : (
                <span className="invisible truncate text-xs leading-none">
                  .
                </span>
              )}
              <CircleBadge circle={stackCircle} size="inline" />
            </div>
            {showCeilingOnGroupRow ? (
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
                <span className="invisible truncate text-xs leading-none">
                  .
                </span>
                <p
                  className={`shrink-0 text-right text-xs font-semibold tabular-nums whitespace-nowrap ${ceilingStatusColor}`}
                >
                  {ceilingStatusText}
                </p>
              </div>
            ) : null}
            {alertHint ? (
              <p className="text-[11px] font-medium leading-none text-amber-700 dark:text-amber-300">
                {alertHint}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="min-w-0 flex-1">
            {headerTo ? (
              <button
                type="button"
                onClick={() => navigate(headerTo)}
                aria-label={`Expand ${bucket.label}`}
                className="flex w-full items-center gap-2 text-left active:opacity-70"
              >
                <span
                  className={`shrink-0 text-sm font-medium ${
                    labelClassName ?? 'text-neutral-800 dark:text-neutral-100'
                  }`}
                >
                  {bucket.label}
                </span>
                {amountNode}
                <RowChevron />
              </button>
            ) : (
              <div className="flex items-start justify-between gap-2">
                <p
                  className={`shrink-0 text-sm font-medium ${
                    labelClassName ?? 'text-neutral-800 dark:text-neutral-100'
                  }`}
                >
                  {bucket.label}
                </p>
                {amountNode}
              </div>
            )}
            {barUnderHeader ? progressBar : null}
            {projectionStatusInSplit ? (
              <div className="mt-0.5 space-y-0.5">
                {upcomingNode}
                {unscheduledNode}
                {detailRowNodes}
                {projectedRemainingRow ??
                  (ceilingOver || ceilingStatusText ? (
                    <p
                      className={`text-right text-[11px] font-semibold tabular-nums ${ceilingStatusColor}`}
                    >
                      {ceilingStatusText}
                    </p>
                  ) : null)}
              </div>
            ) : showUnderTitleRow ? (
              <div className="mt-0.5 space-y-0.5">
                <div
                  className={`flex items-baseline gap-2 ${
                    hintUnderTitle &&
                    (ceilingStatusUnderTitle || floorStatusUnderTitle)
                      ? 'justify-between'
                      : ceilingStatusUnderTitle ||
                          floorStatusUnderTitle ||
                          hintAlign === 'right'
                        ? 'justify-end'
                        : ''
                  }`}
                >
                  {hintUnderTitle ? (
                    <div
                      className={
                        hintAlign === 'right'
                          ? 'shrink-0'
                          : 'min-w-0 text-[11px] text-neutral-400'
                      }
                    >
                      {hintUnderTitle}
                    </div>
                  ) : null}
                  {ceilingStatusUnderTitle ? (
                    <p
                      className={`shrink-0 text-right tabular-nums ${
                        projectedStatusText
                          ? 'text-[11px] text-neutral-400'
                          : `text-xs font-semibold ${ceilingStatusColor}`
                      }`}
                    >
                      {primaryCeilingStatusText}
                    </p>
                  ) : null}
                  {floorStatusUnderTitle ? (
                    <p
                      className={`shrink-0 text-right text-[11px] tabular-nums ${floorFooterClass}`}
                    >
                      {floorStatusText}
                    </p>
                  ) : null}
                </div>
                {ceilingStatusUnderTitle &&
                secondaryCeilingStatusText &&
                !projectedStatusText ? (
                  <p
                    className={`text-right text-[11px] font-semibold tabular-nums ${ceilingStatusColor}`}
                  >
                    {secondaryCeilingStatusText}
                  </p>
                ) : null}
              </div>
            ) : null}
            {!projectionStatusInSplit && detailRowNodes ? (
              <div className="mt-0.5 space-y-0.5">{detailRowNodes}</div>
            ) : null}
            {alertHint ? (
              <p className="mt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                {alertHint}
              </p>
            ) : null}
          </div>
        )}
        {trailing}
      </div>
      {barUnderHeader ? null : progressBar}
      {showFloorFooterRow ? (
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className={`min-w-0 text-[11px] ${floorFooterClass}`}>
            {floorFooterText}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            {badge ? (
              <span
                className={`text-[11px] font-semibold ${badge.className}`}
              >
                {badge.label}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
