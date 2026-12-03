import { useLanguage } from './i18n'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Layout } from './layout'
import { CompetitionPage } from './features/competition-page'
import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { ApiError } from './api'
import { CatalogPage } from './features/catalog'
import { LoginPage, RegisterPage } from './features/account'
import { TeamPage } from './features/team'
import { ValidationGate } from './features/validation-gate'
import { RoleGate } from './features/role-gate'
import { Workspace } from './features/workspace'
import RunHistory from './features/run-history'
import { handleSessionError } from './session'
import { Loading } from './ui'

import './ui-tokens.css'
import './styles.css'

const RunPage = lazy(() => import('./features/run'))
const FinalSubmission = lazy(() => import('./features/final-submission'))
const StrategyUpload = lazy(() => import('./features/upload'))
const Reports = lazy(() => import('./features/reports').then(module => ({ default: module.Reports })))
const Reviews = lazy(() => import('./features/reports').then(module => ({ default: module.Reviews })))
const Operations = lazy(() => import('./features/operations').then(module => ({ default: module.Operations })))
const AdminCompetition = lazy(() => import('./features/admin').then(module => ({ default: module.AdminCompetition })))
const OfficialBatches = lazy(() => import('./features/admin').then(module => ({ default: module.OfficialBatches })))
const OfficialBatch = lazy(() => import('./features/admin').then(module => ({ default: module.OfficialBatch })))
const AdminReports = lazy(() => import('./features/admin').then(module => ({ default: module.AdminReports })))
const AdminLeaderboards = lazy(() => import('./features/admin').then(module => ({ default: module.AdminLeaderboards })))
const PublicLeaderboard = lazy(() => import('./features/admin').then(module => ({ default: module.PublicLeaderboard })))
const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error) => handleSessionError(queryClient, error) }),
  mutationCache: new MutationCache({ onError: (error) => handleSessionError(queryClient, error) }),
  defaultOptions: {
    queries: {
      retry: (count, error) => count < 1 && !(error instanceof ApiError && error.status < 500),
      retryDelay: 1_000,
    },
  },
})

function NotFound() {
  const { t } = useLanguage()
  return (
    <div className="panel">
      <h1>{t("页面不存在")}</h1>
      <Link className="text-link" to="/">{t("返回策略验证")}</Link>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route element={<ValidationGate />}>
            <Route index element={<Workspace />} />
            <Route path="runs" element={<RunHistory />} />
            <Route path="runs/:runId" element={<Suspense fallback={<Loading>正在打开验证任务…</Loading>}><RunPage /></Suspense>} />
            <Route path="final-submission" element={<Suspense fallback={<Loading>正在打开最终提交…</Loading>}><FinalSubmission /></Suspense>} />
            <Route path="submissions/upload" element={<StrategyUpload />} />
            <Route path="reports" element={<Reports />} />
          </Route>
          <Route element={<RoleGate role="organizer" />}>
            <Route path="admin/operations" element={<Operations />} />
            <Route path="admin/competition" element={<AdminCompetition />} />
            <Route path="admin/official-runs" element={<OfficialBatches />} />
            <Route path="admin/official-runs/:batchId" element={<OfficialBatch />} />
            <Route path="admin/reports" element={<AdminReports />} />
            <Route path="admin/leaderboards" element={<AdminLeaderboards />} />
          </Route>
          <Route element={<RoleGate role="reviewer" />}>
            <Route path="reviews" element={<Reviews />} />
            <Route path="reviews/:assignmentId" element={<Reviews />} />
          </Route>
          <Route path="competition" element={<CompetitionPage />} />
          <Route path="leaderboard/:boardId" element={<PublicLeaderboard />} />
          <Route path="leaderboard" element={<PublicLeaderboard />} />
          <Route path="data" element={<CatalogPage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="register" element={<RegisterPage />} />
          <Route path="team" element={<TeamPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </QueryClientProvider>,
)
