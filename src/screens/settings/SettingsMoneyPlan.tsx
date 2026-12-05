import { useEffect, useMemo, useState } from 'react'
import { GroupedListFrame } from '../../components/GroupedListFrame'
import { SettingsSubPage } from '../../components/SettingsSubPage'
import { SettingsIcon } from '../../lib/settingsSections'
import { useBuckets } from '../../hooks/useBuckets'
import { useCategories } from '../../hooks/useCategories'
import { usePyfSettings } from '../../hooks/usePyfSettings'
import { useTransactions } from '../../hooks/useTransactions'
import { showAppToast } from '../../lib/appToast'
import {
  areAllCollapseOpen,
  getCollapseOpen,
  setCollapseOpen,
} from '../../lib/collapseState'
import { FormattedAmountInput } from '../../components/FormattedAmountInput'
import { formatPct, formatRupiah, isAllowedPctInput } from '../../lib/format'
import { essentialPlannedCeiling, plannedCeiling } from '../../lib/freeWants'
import {
  currentMonthCursor,
  monthCursorKey,
  monthCursorRange,
} from '../../lib/monthCursor'
import {
  amountToAllocationPct,
  formatPctInput,
  pyfTransferTargetAmount,
  sumMonthRegularIncome,
} from '../../lib/moneyPlan'
import type { AllocationInputMode } from '../../lib/pyfSettingsApi'
import {
  fetchRecurringBills,
  isMissingRecurringSchema,
  type RecurringBill,
} from '../../lib/recurringBillsApi'

const EF_COLLAPSE_KEY = 'settings:money-plan:emergency'
const INV_COLLAPSE_KEY = 'settings:money-plan:investment'
const SECTION_KEYS = [EF_COLLAPSE_KEY, INV_COLLAPSE_KEY]
/** Matches disabled auto-calc fields in BucketManagePanel (no native input:disabled UA overrides). */
const DISABLED_FIELD_CLASS =
  'mt-1 w-full rounded-lg bg-neutral-100 px-3 py-2 text-sm tabular-nums text-neutral-500 opacity-80 dark:bg-neutral-700 dark:text-neutral-400'

const INPUT_CLASS =
  'mt-1 w-full rounded-lg bg-neutral-100 px-3 py-2 text-sm dark:bg-neutral-700 dark:text-neutral-100'

type AllocationKind = 'emergency' | 'investment'

function amountToPctString(amount: number, base: number): string {
  return formatPctInput(amountToAllocationPct(amount, base))
}

function AllocationModeToggle({
  mode,
  amountDisabled,
  onSelect,
}: {
  mode: AllocationInputMode
  amountDisabled: boolean
  onSelect: (mode: AllocationInputMode) => void
}) {
  return (
    <div
      role="group"
      aria-label="Allocation input mode"
      className="inline-flex rounded-lg bg-neutral-100 p-0.5 dark:bg-neutral-700"
    >
      <button
        type="button"
        aria-pressed={mode === 'pct'}
        onClick={() => onSelect('pct')}
        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
          mode === 'pct'
            ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-600 dark:text-neutral-50'
            : 'text-neutral-500 dark:text-neutral-400'
        }`}
      >
        %
      </button>
      <button
        type="button"
        aria-pressed={mode === 'amount'}
        disabled={amountDisabled}
        onClick={() => onSelect('amount')}
        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${
          mode === 'amount'
            ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-600 dark:text-neutral-50'
            : 'text-neutral-500 dark:text-neutral-400'
        }`}
      >
        Amount
      </button>
    </div>
  )
}

function MonthlyAllocationField({
  kind,
  mode,
  pct,
  amountDigits,
  monthIncome,
  emergencyPct,
  investmentPct,
  onModeSelect,
  onPctChange,
  onAmountDigitsChange,
}: {
  kind: AllocationKind
  mode: AllocationInputMode
  pct: string
  amountDigits: string
  monthIncome: number
  emergencyPct: string
  investmentPct: string
  onModeSelect: (mode: AllocationInputMode) => void
  onPctChange: (value: string) => void
  onAmountDigitsChange: (digits: string) => void
}) {
  const amountDisabled = monthIncome <= 0
  const label =
    mode === 'pct'
      ? 'Monthly Allocation (% of Income)'
      : 'Monthly Allocation (Amount)'

  const resolvedAmount = pyfTransferTargetAmount(
    kind,
    monthIncome,
    Number(emergencyPct) || 0,
    Number(investmentPct) || 0,
  )

  return (
    <div className="block space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-neutral-500">{label}</span>
        <AllocationModeToggle
          mode={mode}
          amountDisabled={amountDisabled}
          onSelect={onModeSelect}
        />
      </div>
      {mode === 'pct' ? (
        <input
          type="number"
          inputMode="decimal"
          min={0}
          max={100}
          step={0.01}
          value={pct}
          onChange={(e) => {
            const next = e.target.value
            if (isAllowedPctInput(next)) onPctChange(next)
          }}
          onBlur={() => {
            if (pct === '') return
            onPctChange(formatPct(Number(pct) || 0))
          }}
          className={INPUT_CLASS}
          aria-label={label}
        />
      ) : (
        <FormattedAmountInput
          placeholder="0"
          digits={amountDigits}
          onDigitsChange={onAmountDigitsChange}
          className={INPUT_CLASS}
          aria-label={label}
        />
      )}
      <span className="block text-[11px] text-neutral-400">
        {amountDisabled
          ? 'Add income this month to use Amount mode.'
          : mode === 'amount'
            ? `Based on this month's income (${formatRupiah(monthIncome)}). Saves as ${formatPct(Number(pct) || 0)}%.`
            : `This month's income: ${formatRupiah(monthIncome)}${
                Number(pct) > 0 ? ` → ${formatRupiah(resolvedAmount)}` : ''
              }`}
      </span>
    </div>
  )
}

export function SettingsMoneyPlan() {
  const { settings, loading, error, save } = usePyfSettings()
  const {
    byId: categoriesById,
    loading: categoriesLoading,
  } = useCategories('expense', { includeInactive: true })
  const {
    byId: bucketsById,
    loading: bucketsLoading,
  } = useBuckets()

  const monthRange = useMemo(
    () => monthCursorRange(currentMonthCursor()),
    [],
  )
  const {
    transactions: monthTransactions,
    loading: transactionsLoading,
  } = useTransactions(monthRange)
  const monthIncome = useMemo(
    () => sumMonthRegularIncome(monthTransactions),
    [monthTransactions],
  )

  const [emergencyPct, setEmergencyPct] = useState('10')
  const [investmentPct, setInvestmentPct] = useState('15')
  const [efMultiplier, setEfMultiplier] = useState('3')
  const [efMode, setEfMode] = useState<AllocationInputMode>('pct')
  const [invMode, setInvMode] = useState<AllocationInputMode>('pct')
  const [efAmountDigits, setEfAmountDigits] = useState('')
  const [invAmountDigits, setInvAmountDigits] = useState('')
  const [savingPlan, setSavingPlan] = useState(false)
  const [bills, setBills] = useState<RecurringBill[]>([])
  const [billsLoading, setBillsLoading] = useState(true)
  const [efOpen, setEfOpen] = useState(() =>
    getCollapseOpen(EF_COLLAPSE_KEY, true),
  )
  const [invOpen, setInvOpen] = useState(() =>
    getCollapseOpen(INV_COLLAPSE_KEY, true),
  )
  const [allOpen, setAllOpen] = useState(() =>
    areAllCollapseOpen(SECTION_KEYS, true),
  )

  useEffect(() => {
    setAllOpen(efOpen && invOpen)
  }, [efOpen, invOpen])

  useEffect(() => {
    if (!settings) return
    setEmergencyPct(formatPctInput(settings.emergency_fund_pct))
    setInvestmentPct(formatPctInput(settings.investment_pct))
    setEfMultiplier(String(settings.emergency_fund_target_multiplier || 3))
    setEfMode(settings.emergency_mode)
    setInvMode(settings.investment_mode)
  }, [settings])

  useEffect(() => {
    let cancelled = false
    setBillsLoading(true)
    void (async () => {
      try {
        const rows = await fetchRecurringBills()
        if (!cancelled) setBills(rows)
      } catch (err) {
        if (cancelled) return
        const message = err instanceof Error ? err.message : ''
        if (isMissingRecurringSchema(message)) {
          setBills([])
        }
      } finally {
        if (!cancelled) setBillsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const viewYm = monthCursorKey(currentMonthCursor())
  const planned = useMemo(
    () =>
      plannedCeiling({
        bills,
        categoriesById,
        bucketsById,
        yearMonth: viewYm,
      }),
    [bills, categoriesById, bucketsById, viewYm],
  )
  const essentialPlanned = useMemo(
    () =>
      essentialPlannedCeiling({
        bills,
        categoriesById,
        bucketsById,
        yearMonth: viewYm,
      }),
    [bills, categoriesById, bucketsById, viewYm],
  )

  useEffect(() => {
    if (!settings) return
    if (settings.emergency_mode === 'amount' && monthIncome > 0) {
      const saved = settings.emergency_amount
      const amount =
        saved != null && saved > 0
          ? saved
          : pyfTransferTargetAmount(
              'emergency',
              monthIncome,
              settings.emergency_fund_pct,
              settings.investment_pct,
            )
      setEfAmountDigits(amount > 0 ? String(amount) : '')
    }
    if (settings.investment_mode === 'amount' && monthIncome > 0) {
      const saved = settings.investment_amount
      const amount =
        saved != null && saved > 0
          ? saved
          : pyfTransferTargetAmount(
              'investment',
              monthIncome,
              settings.emergency_fund_pct,
              settings.investment_pct,
            )
      setInvAmountDigits(amount > 0 ? String(amount) : '')
    }
  }, [settings, monthIncome])

  useEffect(() => {
    if (transactionsLoading) return
    if (monthIncome > 0) return
    if (efMode === 'amount') setEfMode('pct')
    if (invMode === 'amount') setInvMode('pct')
  }, [transactionsLoading, monthIncome, efMode, invMode])

  function setSectionOpen(key: string, open: boolean) {
    setCollapseOpen(key, open)
    if (key === EF_COLLAPSE_KEY) setEfOpen(open)
    if (key === INV_COLLAPSE_KEY) setInvOpen(open)
  }

  function toggleAll(open: boolean) {
    setAllOpen(open)
    setSectionOpen(EF_COLLAPSE_KEY, open)
    setSectionOpen(INV_COLLAPSE_KEY, open)
  }

  function selectAllocationMode(kind: AllocationKind, mode: AllocationInputMode) {
    if (mode === 'amount' && monthIncome <= 0) {
      showAppToast('Add income this month to use Amount')
      return
    }
    if (mode === 'amount') {
      const amount = pyfTransferTargetAmount(
        kind,
        monthIncome,
        Number(emergencyPct) || 0,
        Number(investmentPct) || 0,
      )
      const digits = amount > 0 ? String(amount) : ''
      if (kind === 'emergency') setEfAmountDigits(digits)
      else setInvAmountDigits(digits)
    }
    if (kind === 'emergency') setEfMode(mode)
    else setInvMode(mode)
  }

  function handleAmountDigitsChange(kind: AllocationKind, digits: string) {
    if (kind === 'emergency') setEfAmountDigits(digits)
    else setInvAmountDigits(digits)
    const nextPct = amountToPctString(Number(digits) || 0, monthIncome)
    if (kind === 'emergency') setEmergencyPct(nextPct)
    else setInvestmentPct(nextPct)
  }

  async function handleSaveMoneyPlan() {
    const emergency =
      efMode === 'amount'
        ? amountToAllocationPct(Number(efAmountDigits) || 0, monthIncome)
        : Number(formatPct(Number(emergencyPct) || 0))
    const investment =
      invMode === 'amount'
        ? amountToAllocationPct(Number(invAmountDigits) || 0, monthIncome)
        : Number(formatPct(Number(investmentPct) || 0))
    const multiplier = Number(efMultiplier)

    if (Number.isNaN(emergency) || Number.isNaN(investment)) {
      showAppToast('Enter valid percentages')
      return
    }
    if (emergency < 0 || investment < 0) {
      showAppToast('Percentages cannot be negative')
      return
    }
    if (emergency + investment > 100) {
      showAppToast('Emergency + investment cannot exceed 100%')
      return
    }
    if (Number.isNaN(multiplier) || multiplier < 0) {
      showAppToast('Enter a valid emergency multiplier')
      return
    }
    if (!settings) return

    setSavingPlan(true)
    try {
      await save({
        emergency_fund_pct: emergency,
        investment_pct: investment,
        buffer_pct: settings.buffer_pct,
        planned_needs_amount: planned,
        emergency_fund_target_multiplier: multiplier,
        emergency_mode: efMode,
        investment_mode: invMode,
        buffer_mode: settings.buffer_mode,
        emergency_amount:
          efMode === 'amount' ? Math.round(Number(efAmountDigits) || 0) : null,
        investment_amount:
          invMode === 'amount' ? Math.round(Number(invAmountDigits) || 0) : null,
        buffer_amount: settings.buffer_amount,
      })
      showAppToast('Money plan saved')
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : 'Failed to save')
    } finally {
      setSavingPlan(false)
    }
  }

  const pageLoading =
    loading ||
    billsLoading ||
    categoriesLoading ||
    bucketsLoading ||
    transactionsLoading

  return (
    <SettingsSubPage
      title="Money Plan"
      icon={SettingsIcon.moneyPlan}
      description=""
    >
      {pageLoading && (
        <p className="text-sm text-neutral-400">Loading…</p>
      )}
      {error && <p className="text-sm text-red-500">{error}</p>}

      {!pageLoading && settings && (
        <div className="space-y-5">
          <GroupedListFrame
            label="Money Plan"
            expanded={allOpen}
            onToggle={toggleAll}
          >
            <div className="space-y-5">
              <GroupedListFrame
                label="Emergency Fund"
                collapseContent
                expanded={efOpen}
                onToggle={(open) => setSectionOpen(EF_COLLAPSE_KEY, open)}
              >
                <div className="space-y-3">
                  <MonthlyAllocationField
                    kind="emergency"
                    mode={efMode}
                    pct={emergencyPct}
                    amountDigits={efAmountDigits}
                    monthIncome={monthIncome}
                    emergencyPct={emergencyPct}
                    investmentPct={investmentPct}
                    onModeSelect={(mode) =>
                      selectAllocationMode('emergency', mode)
                    }
                    onPctChange={setEmergencyPct}
                    onAmountDigitsChange={(digits) =>
                      handleAmountDigitsChange('emergency', digits)
                    }
                  />
                  <label className="block">
                    <span className="text-xs text-neutral-500">
                      Emergency Fund Target (× Essential)
                    </span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={24}
                      step={0.5}
                      value={efMultiplier}
                      onChange={(e) => setEfMultiplier(e.target.value)}
                      className={INPUT_CLASS}
                    />
                    <span className="mt-1 block text-[11px] text-neutral-400">
                      Common range: 3–6×. When the Emergency bucket reaches
                      this, consider lowering the monthly %.
                    </span>
                  </label>
                  <div className="block">
                    <span className="text-xs text-neutral-500">
                      Emergency Fund Goal
                    </span>
                    <div
                      aria-label="Emergency Fund Goal (auto-calculated)"
                      className={DISABLED_FIELD_CLASS}
                    >
                      {formatRupiah(
                        Math.max(0, essentialPlanned) *
                          Math.max(0, Number(efMultiplier) || 0),
                      )}
                    </div>
                    <span className="mt-1 block text-[11px] text-neutral-400">
                      {`Essential this month ${formatRupiah(essentialPlanned)} × ${Number(efMultiplier) || 0}. Estimates you mark not Essential stay in the month plan and stay out of this goal.`}
                    </span>
                  </div>
                </div>
              </GroupedListFrame>

              <GroupedListFrame
                label="Investment"
                collapseContent
                expanded={invOpen}
                onToggle={(open) => setSectionOpen(INV_COLLAPSE_KEY, open)}
              >
                <MonthlyAllocationField
                  kind="investment"
                  mode={invMode}
                  pct={investmentPct}
                  amountDigits={invAmountDigits}
                    monthIncome={monthIncome}
                    emergencyPct={emergencyPct}
                  investmentPct={investmentPct}
                  onModeSelect={(mode) =>
                    selectAllocationMode('investment', mode)
                  }
                  onPctChange={setInvestmentPct}
                  onAmountDigitsChange={(digits) =>
                    handleAmountDigitsChange('investment', digits)
                  }
                />
              </GroupedListFrame>
            </div>
          </GroupedListFrame>

          <button
            type="button"
            onClick={() => void handleSaveMoneyPlan()}
            disabled={savingPlan}
            className="w-full rounded-lg bg-emerald-500 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {savingPlan ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}
    </SettingsSubPage>
  )
}
