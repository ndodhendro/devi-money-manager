import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  computeDisplayBalances,
  ensureSystemBuckets,
  fetchBuckets,
  fetchTransferMovements,
  pruneEmptySinkingBankMirrors,
  walkBucketLedger,
} from '../lib/bucketsApi'
import {
  BUCKET_KIND_ORDER,
  childrenByParentId,
  compareBucketsWithinKind,
} from '../lib/bucketsGroup'
import type { Bucket, BucketWithBalance } from '../lib/types'

function isMissingBucketsSchema(message: string): boolean {
  const lower = message.toLowerCase()
  return (
    lower.includes('buckets') ||
    lower.includes('from_bucket_id') ||
    lower.includes('to_bucket_id') ||
    lower.includes('could not find a relationship') ||
    lower.includes('schema cache')
  )
}

export function useBuckets(options?: { includeInactive?: boolean }) {
  const includeInactive = options?.includeInactive ?? false
  const [buckets, setBuckets] = useState<Bucket[]>([])
  const [movements, setMovements] = useState<
    Array<{
      id: string
      type: 'transfer' | 'expense'
      amount: number
      from_bucket_id: string | null
      to_bucket_id: string | null
      occurred_on: string
      sort_order: number
      created_at: string
    }>
  >([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setLoading(true)
    setError(null)
    try {
      await ensureSystemBuckets()
      const [initialBuckets, transferRows] = await Promise.all([
        fetchBuckets({ includeInactive }),
        fetchTransferMovements(),
      ])
      let bucketRows = initialBuckets
      if (!includeInactive) {
        try {
          const pruned = await pruneEmptySinkingBankMirrors(bucketRows)
          if (pruned > 0) {
            bucketRows = await fetchBuckets({ includeInactive })
          }
        } catch {
          // Keep the original list; empty parents are still hidden in the UI.
        }
      }
      setBuckets(bucketRows)
      setMovements(transferRows)
    } catch (err) {
      if (!options?.silent) {
        setBuckets([])
        setMovements([])
      }
      const message =
        err instanceof Error ? err.message : 'Failed to load buckets'
      if (isMissingBucketsSchema(message)) {
        setError(null)
      } else {
        setError(message)
      }
    } finally {
      if (!options?.silent) setLoading(false)
    }
  }, [includeInactive])

  useEffect(() => {
    void reload()
  }, [reload])

  const ledgerWalk = useMemo(
    () => walkBucketLedger(buckets, movements),
    [buckets, movements],
  )
  const ownBalances = ledgerWalk.balances

  const displayBalances = useMemo(
    () => computeDisplayBalances(buckets, ownBalances),
    [buckets, ownBalances],
  )

  const childrenMap = useMemo(() => childrenByParentId(buckets), [buckets])

  const withBalances: BucketWithBalance[] = useMemo(() => {
    const list = buckets.map((b) => {
      const own = ownBalances.get(b.id) ?? b.opening_balance
      const display = displayBalances.get(b.id) ?? b.opening_balance
      return {
        ...b,
        own_balance: own,
        balance: display,
      }
    })
    return list.sort((a, b) => {
      const ai = BUCKET_KIND_ORDER.indexOf(a.kind)
      const bi = BUCKET_KIND_ORDER.indexOf(b.kind)
      if (ai !== bi) return ai - bi
      return compareBucketsWithinKind(a, b)
    })
  }, [buckets, ownBalances, displayBalances])

  const byId = useMemo(() => {
    const map = new Map<string, BucketWithBalance>()
    for (const b of withBalances) map.set(b.id, b)
    return map
  }, [withBalances])

  const emergency = withBalances.find((b) => b.kind === 'emergency') ?? null
  const investment = withBalances.find((b) => b.kind === 'investment') ?? null

  return {
    buckets: withBalances,
    movements,
    sinkingBorrowByTxId: ledgerWalk.sinkingBorrowByTxId,
    byId,
    childrenMap,
    emergency,
    investment,
    loading,
    error,
    reload,
  }
}
