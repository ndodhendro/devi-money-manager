import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { RecurringBillsPanel } from '../../components/RecurringBillsPanel'
import { SettingsSubPage } from '../../components/SettingsSubPage'
import { dismissNumericKeyboard } from '../../lib/keyboardFocus'
import {
  BUCKET_QUICK_ADD_RETURN_KEY,
  readEstimateQuickAddDraft,
} from '../../lib/estimateQuickAdd'
import { SettingsIcon } from '../../lib/settingsSections'

export function SettingsRecurring() {
  const navigate = useNavigate()
  const location = useLocation()
  const { billId } = useParams<{ billId?: string }>()
  const backToListRef = useRef<(() => void) | null>(null)

  const isNew = location.pathname === '/pengaturan/recurring/new'
  const quickAddDraft = readEstimateQuickAddDraft(location.state)
  const returnBucketId = quickAddDraft?.bucketId ?? null
  const editId = billId && billId !== 'new' ? billId : null
  const inForm = isNew || editId != null

  const title = !inForm
    ? 'Cashflow Estimates'
    : editId
      ? 'Edit Estimate'
      : 'Add Estimate'

  const leaveForm = useCallback(() => {
    if (returnBucketId) {
      navigate('/pengaturan/buckets', {
        replace: true,
        state: { [BUCKET_QUICK_ADD_RETURN_KEY]: returnBucketId },
      })
      return
    }
    navigate('/pengaturan/recurring', { replace: true })
  }, [navigate, returnBucketId])

  const goList = useCallback(() => {
    dismissNumericKeyboard()
    backToListRef.current?.()
    leaveForm()
  }, [leaveForm])

  // Phone Back navigates to list route → sync panel UI.
  useEffect(() => {
    if (!inForm) {
      backToListRef.current?.()
    }
  }, [inForm])

  const handleViewChange = useCallback(
    (info: {
      view: 'list' | 'form'
      editing: boolean
      editingId: string | null
    }) => {
      if (info.view === 'form') {
        if (info.editingId) {
          if (editId !== info.editingId) {
            navigate(`/pengaturan/recurring/${info.editingId}`, {
              replace: true,
            })
          }
        } else if (!isNew) {
          navigate('/pengaturan/recurring/new', { replace: true })
        }
        return
      }
      // Panel left the form (save / cancel). Sync URL only when it still
      // points at the form — avoids fighting phone-Back navigation.
      if (inForm) leaveForm()
    },
    [editId, inForm, isNew, navigate, leaveForm],
  )

  return (
    <SettingsSubPage
      title={title}
      icon={SettingsIcon.recurring}
      onBack={inForm ? goList : undefined}
    >
      <RecurringBillsPanel
        onViewChange={handleViewChange}
        backToListRef={backToListRef}
        routeEditId={editId}
        routeWantForm={inForm}
        quickAddDraft={isNew ? quickAddDraft : null}
      />
    </SettingsSubPage>
  )
}
