import { useCallback, useEffect, useState } from 'react'
import {
  EMPTY_DERIVED_EF_OWED,
  fetchDerivedEfOwed,
  type DerivedEfOwed,
} from '../lib/efOwed'
import { subscribeRecurringBillsChanged } from '../lib/recurringBillsEvents'
import { subscribeTransactionChanges } from './useTransactions'

export function useEfOwed() {
  const [derived, setDerived] = useState<DerivedEfOwed>(EMPTY_DERIVED_EF_OWED)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setLoading(true)
    try {
      const next = await fetchDerivedEfOwed()
      setDerived(next)
      setError(null)
    } catch (err) {
      console.error('Failed to load Emergency Fund owed', err)
      setDerived(EMPTY_DERIVED_EF_OWED)
      setError(err instanceof Error ? err.message : 'Failed to load Emergency Fund owed')
    } finally {
      if (!options?.silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    const unsubTx = subscribeTransactionChanges(() => {
      void reload({ silent: true })
    })
    const unsubBills = subscribeRecurringBillsChanged(() => {
      void reload({ silent: true })
    })
    return () => {
      unsubTx()
      unsubBills()
    }
  }, [reload])

  return {
    owed: derived.bySource,
    loans: derived.loans,
    repayments: derived.repayments,
    closeDebtCover: derived.closeDebtCover,
    loading,
    error,
    reload,
  }
}
