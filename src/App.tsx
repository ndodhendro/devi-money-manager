import { useState } from 'react'
import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom'
import { AppToast } from './components/AppToast'
import { BottomNav } from './components/BottomNav'
import { UpdateRequired } from './components/UpdateRequired'
import { useBackButtonTrap } from './hooks/useBackButton'
import { isDeviceUnlocked } from './lib/deviceUnlock'
import { isSupabaseConfigured } from './lib/supabase'
import { MONTH_BUDGET_DETAIL_ROUTE } from './lib/monthBudgetDetail'
import { getStoredProfile } from './lib/profile'
import { History } from './screens/History'
import { MoneyPlanScreen } from './screens/MoneyPlan'
import { PlanCloseMonth } from './screens/plan/PlanCloseMonth'
import { PlanEmergency } from './screens/plan/PlanEmergency'
import { PlanMonthBudgetDetail } from './screens/plan/PlanMonthBudgetDetail'
import { PlanMonthlyProgress } from './screens/plan/PlanMonthlyProgress'
import { PlanPayday } from './screens/plan/PlanPayday'
import { PlanRecurring } from './screens/plan/PlanRecurring'
import { PinUnlock } from './screens/PinUnlock'
import { ProfilePicker } from './screens/ProfilePicker'
import { QuickAdd } from './screens/QuickAdd'
import { Settings } from './screens/Settings'
import { SettingsBuckets } from './screens/settings/SettingsBuckets'
import { SettingsCategories } from './screens/settings/SettingsCategories'
import { SettingsMoneyPlan } from './screens/settings/SettingsMoneyPlan'
import { SettingsRecurring } from './screens/settings/SettingsRecurring'
import { Dashboard } from './screens/Dashboard'

function App() {
  const [unlocked, setUnlocked] = useState(() => isDeviceUnlocked())
  const [hasProfile, setHasProfile] = useState(() => Boolean(getStoredProfile()))

  if (!isSupabaseConfigured) {
    return <SetupRequired />
  }

  return (
    <>
      <UpdateRequired />
      {!unlocked ? (
        <PinUnlock onUnlocked={() => setUnlocked(true)} />
      ) : !hasProfile ? (
        <ProfilePicker onPicked={() => setHasProfile(true)} />
      ) : (
        <HashRouter>
          <AppShell onProfileReset={() => setHasProfile(false)} />
        </HashRouter>
      )}
    </>
  )
}

function SetupRequired() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-neutral-950 px-6 text-center">
      <h1 className="text-xl font-semibold text-neutral-50">Setup Required</h1>
      <p className="mt-3 max-w-sm text-sm text-neutral-400">
        This build has no database connection. Add VITE_SUPABASE_URL and
        VITE_SUPABASE_PUBLISHABLE_KEY as GitHub Actions secrets, then redeploy.
      </p>
    </div>
  )
}

function AppShell({ onProfileReset }: { onProfileReset: () => void }) {
  const location = useLocation()
  useBackButtonTrap()

  // Quick Add (buat baru) tetap di-mount; aktif hanya di /tambah.
  const createAddActive = location.pathname === '/tambah'

  return (
    <div className="min-h-dvh bg-neutral-50 dark:bg-neutral-950">
      <div
        className={
          createAddActive
            ? 'block'
            : 'pointer-events-none fixed inset-0 -z-10 overflow-hidden opacity-0'
        }
        aria-hidden={!createAddActive}
      >
        <QuickAdd isActive={createAddActive} />
      </div>

      <Routes>
        <Route path="/" element={<Navigate to="/riwayat" replace />} />
        <Route path="/tambah" element={null} />
        <Route path="/transaksi/:id" element={<QuickAdd isActive />} />
        <Route path="/riwayat" element={<History />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/rencana" element={<MoneyPlanScreen />} />
        <Route path="/rencana/payday" element={<PlanPayday />} />
        <Route path="/rencana/close-month" element={<PlanCloseMonth />} />
        <Route path="/rencana/recurring" element={<PlanRecurring />} />
        <Route
          path={MONTH_BUDGET_DETAIL_ROUTE}
          element={<PlanMonthBudgetDetail />}
        />
        <Route
          path="/rencana/monthly-progress"
          element={<PlanMonthlyProgress />}
        />
        <Route
          path="/rencana/pay-yourself-first"
          element={<Navigate to="/rencana/monthly-progress" replace />}
        />
        <Route path="/rencana/emergency" element={<PlanEmergency />} />
        <Route
          path="/rencana/buckets"
          element={<Navigate to="/rencana/monthly-progress" replace />}
        />
        <Route
          path="/rencana/needs-wants"
          element={<Navigate to="/rencana/monthly-progress" replace />}
        />
        <Route path="/ringkasan" element={<Navigate to="/dashboard" replace />} />
        <Route
          path="/pengaturan"
          element={<Settings onProfileReset={onProfileReset} />}
        />
        <Route path="/pengaturan/money-plan" element={<SettingsMoneyPlan />} />
        <Route
          path="/pengaturan/recurring/:billId?"
          element={<SettingsRecurring />}
        />
        <Route
          path="/pengaturan/buckets/:bucketId?"
          element={<SettingsBuckets />}
        />
        <Route path="/pengaturan/categories" element={<SettingsCategories />} />
        <Route
          path="/pengaturan/categories/new"
          element={<SettingsCategories />}
        />
      </Routes>
      <BottomNav />
      <AppToast />
    </div>
  )
}

export default App
