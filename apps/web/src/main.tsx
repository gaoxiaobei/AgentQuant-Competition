import { MutationCache, QueryCache, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { Activity, ChevronDown, Database, FileText, Flag, LayoutDashboard, LogIn, Menu, Monitor, Moon, Settings2, Sun, Trophy, UsersRound } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { ApiError } from './api'
import { CatalogPage } from './features/catalog'
import { LoginPage, RegisterPage } from './features/account'
import { TeamPage } from './features/team'
import { ValidationGate } from './features/validation-gate'
import { RoleGate } from './features/role-gate'
import { Workspace } from './features/workspace'
import { handleSessionError, recheckSession, sessionQuery, sessionChangeKey } from './session'
import { Loading } from './ui'
import { readLocal, writeLocal } from './storage'
import './ui-tokens.css'
import './styles.css'

const RunPage = lazy(() => import('./features/run'))
const FinalSubmission = lazy(() => import('./features/final-submission'))
const StrategyUpload = lazy(() => import('./features/upload'))
const Reports = lazy(() => import('./features/reports').then(module => ({ default: module.Reports })))
const Reviews = lazy(() => import('./features/reports').then(module => ({ default: module.Reviews })))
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

function Layout() {
  const { pathname } = useLocation()
  const session = useQuery(sessionQuery)
  const identity = session.isSuccess && session.data.kind === 'authenticated' ? session.data.identity : undefined
  const [theme, setTheme] = useState(() => readLocal('theme') ?? 'system')
  const [navigationOpen, setNavigationOpen] = useState(false)
  const themeOptions = [
    { value: 'system', label: '跟随系统', Icon: Monitor },
    { value: 'light', label: '浅色', Icon: Sun },
    { value: 'dark', label: '深色', Icon: Moon },
  ]
  useLayoutEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])

  useEffect(() => {
    function onSessionChange(event: StorageEvent) {
      if (event.key === sessionChangeKey) recheckSession(queryClient)
    }

    window.addEventListener('storage', onSessionChange)
    return () => window.removeEventListener('storage', onSessionChange)
  }, [])

  const previousPath = useRef(pathname)
  const main = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (previousPath.current === pathname) return
    previousPath.current = pathname
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [pathname])

  return (
    <div className="app">
      <a className="skip-link" href="#main-content">跳至主要内容</a>
      <aside className="sidebar">
        <Link className="brand" to="/" aria-label="AgentQuant 工作台">
          <span className="brand-icon"><Activity size={22} aria-hidden="true" /></span>
          <span><strong>AgentQuant</strong><small>第 31 届智能体大赛 · 赛道 2</small></span>
        </Link>
        <button type="button" className="icon-button mobile-nav" aria-label="主导航" aria-expanded={navigationOpen}
          aria-controls="main-nav" onClick={() => setNavigationOpen(open => !open)}><Menu size={19} aria-hidden="true" /></button>
        <nav id="main-nav" className={`navigation ${navigationOpen ? 'navigation-open' : ''}`} aria-label="主导航"
          onClick={event => { if ((event.target as Element).closest('a') && !event.metaKey && !event.ctrlKey) setNavigationOpen(false) }}>
          <NavLink to="/" end className={({ isActive }) => isActive || pathname.startsWith('/runs/') ? 'active' : undefined}><LayoutDashboard size={18} aria-hidden="true" />策略验证</NavLink>
          <NavLink to="/data"><Database size={18} aria-hidden="true" />数据目录</NavLink>
          <NavLink to="/leaderboard"><Trophy size={18} aria-hidden="true" />正式榜单</NavLink>
          <NavLink to="/team"><UsersRound size={18} aria-hidden="true" />我的队伍</NavLink>
          {identity?.role === 'participant' && identity.team_id && <NavLink to="/final-submission"><Flag size={18} aria-hidden="true" />最终提交</NavLink>}
          {identity?.role === 'participant' && identity.team_id && <NavLink to="/reports"><FileText size={18} aria-hidden="true" />我的报告</NavLink>}
          {identity?.role === 'organizer' && <NavLink to="/admin/competition"><Settings2 size={18} aria-hidden="true" />赛务管理</NavLink>}
          {identity?.role === 'reviewer' && <NavLink to="/reviews"><FileText size={18} aria-hidden="true" />我的评审</NavLink>}
        </nav>
      </aside>
      <div className="content">
        <header className="topbar">
          <span className="topbar-context">{pathname.startsWith('/admin/') ? '赛务管理' : pathname.startsWith('/reviews') ? '评审工作台' : '比赛平台'}</span>
          <div className="topbar-actions">
            <details className="display-settings" onKeyDown={event => {
              if (event.key !== 'Escape' || !event.currentTarget.open) return
              event.currentTarget.open = false
              event.currentTarget.querySelector('summary')?.focus()
            }}>
              <summary><Sun size={16} aria-hidden="true" />外观<ChevronDown size={13} aria-hidden="true" /></summary>
              <div className="display-options" role="group" aria-label="主题">
                {themeOptions.map(({ value, label, Icon }) => <button type="button" key={value}
                  aria-pressed={theme === value} onClick={() => { setTheme(value); writeLocal('theme', value) }}>
                  <Icon size={16} aria-hidden="true" />{label}
                </button>)}
              </div>
            </details>
            <Link className="button secondary account-link" to={identity ? '/team' : '/login'}>
              {identity ? <UsersRound size={16} aria-hidden="true" /> : <LogIn size={16} aria-hidden="true" />}
              {identity?.username ?? '登录'}
            </Link>
          </div>
        </header>
        <main id="main-content" ref={main} tabIndex={-1}><Suspense fallback={<Loading>正在打开页面…</Loading>}><Outlet /></Suspense></main>
      </div>
    </div>
  )
}

function NotFound() {
  return (
    <div className="panel">
      <h1>页面不存在</h1>
      <Link className="text-link" to="/">返回策略验证</Link>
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
            <Route path="runs/:runId" element={<Suspense fallback={<Loading>正在打开验证任务…</Loading>}><RunPage /></Suspense>} />
            <Route path="final-submission" element={<Suspense fallback={<Loading>正在打开最终提交…</Loading>}><FinalSubmission /></Suspense>} />
            <Route path="submissions/upload" element={<StrategyUpload />} />
            <Route path="reports" element={<Reports />} />
          </Route>
          <Route element={<RoleGate role="organizer" />}>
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
