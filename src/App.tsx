import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './layout/AppShell'
import { useAppEffects } from './hooks/useAppEffects'
import { Skeleton } from './components/ui'
import Overview from './pages/Overview'

const Wallets = lazy(() => import('./pages/Wallets'))
const WalletDetail = lazy(() => import('./pages/WalletDetail'))
const Cleanup = lazy(() => import('./pages/Cleanup'))
const Incinerator = lazy(() => import('./pages/Incinerator'))
const RentRecovery = lazy(() => import('./pages/RentRecovery'))
const Dust = lazy(() => import('./pages/Dust'))
const Privacy = lazy(() => import('./pages/Privacy'))
const Security = lazy(() => import('./pages/Security'))
const Activity = lazy(() => import('./pages/Activity'))
const Settings = lazy(() => import('./pages/Settings'))

function PageFallback() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-7 w-48" />
      <Skeleton className="h-4 w-80" />
      <Skeleton className="mt-8 h-64 w-full" />
    </div>
  )
}

export default function App() {
  useAppEffects()
  return (
    <AppShell>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/wallets" element={<Wallets />} />
          <Route path="/wallets/:address" element={<WalletDetail />} />
          <Route path="/cleanup" element={<Cleanup />} />
          <Route path="/incinerator" element={<Incinerator />} />
          <Route path="/rent" element={<RentRecovery />} />
          <Route path="/dust" element={<Dust />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/security" element={<Security />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  )
}
