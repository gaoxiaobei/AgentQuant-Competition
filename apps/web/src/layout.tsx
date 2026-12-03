import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, Activity, ChartNoAxesCombined, ChevronRight, ClipboardCheck, Database, FileText, Flag, Layers3, ListChecks, LogIn, Menu, NotebookPen, Settings2, Trophy, Upload, UsersRound, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { recheckSession, sessionChangeKey, sessionQuery } from './session'
import { Loading } from './ui'

type Item = [path: string, title: string, icon: LucideIcon]
const publicPages: Item[] = [['/competition', '赛事总览', CalendarClock], ['/data', '数据与工具', Database], ['/leaderboard', '正式榜单', Trophy]]
const workspace: Item = ['/', '策略验证', ChartNoAxesCombined]
const team: Item = ['/team', '我的队伍', UsersRound]
const competitor: Item[] = [['/submissions/upload', '上传策略', Upload], ['/final-submission', '最终提交', Flag], ['/reports', '我的报告', FileText]]
const staff: Item[] = [['/admin/competition', '赛事配置', Settings2], ['/admin/official-runs', '正式批次', Layers3], ['/admin/reports', '报告与分配', ListChecks], ['/admin/leaderboards', '榜单发布', ClipboardCheck], ['/admin/operations', '运行监控', Activity]]
const review: Item = ['/reviews', '我的评审', NotebookPen]

function Brand() {
  return <Link to="/" className="brand"><img alt="" width="30" height="30" src="/agentquant.svg" />AgentQuant</Link>
}

function NavItem({ item }: { item: Item }) {
  const [to, label, Icon] = item
  return <NavLink to={to} end={to === '/'}><Icon size={17} aria-hidden="true" />{label}</NavLink>
}

export function Layout() {
  const { pathname } = useLocation()
  const client = useQueryClient()
  const session = useQuery(sessionQuery)
  const user = session.data?.kind === 'authenticated' ? session.data.identity : undefined
  const pages = user?.role === 'organizer' ? staff : user?.role === 'reviewer' ? [review] :
    [workspace, ...(user?.team_id ? competitor : [])]
  const account: Item = user ? team : ['/login', '账号登录', LogIn]
  const items = [...publicPages, ...pages, team, account]
  const active = items.find(([to]) => pathname === to || (to !== '/' && pathname.startsWith(to + '/')))
  const name = pathname.startsWith('/runs/') ? '验证结果' : pathname === '/register' ? '邀请码注册' : active?.[1] ?? '页面不存在'
  const group = user?.role === 'organizer' ? '赛务管理' : user?.role === 'reviewer' ? '评审工作台' : '选手工作台'
  const drawer = useRef<HTMLDialogElement>(null)
  const main = useRef<HTMLElement>(null)
  const previous = useRef(pathname)
  useLayoutEffect(() => {
    document.title = name + ' · AgentQuant'
    if (previous.current === pathname) return
    previous.current = pathname
    drawer.current?.close()
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [pathname, name])
  useEffect(() => {
    const change = (event: StorageEvent) => { if (event.key === sessionChangeKey) recheckSession(client) }
    window.addEventListener('storage', change)
    return () => window.removeEventListener('storage', change)
  }, [client])
  const navigation = <>
    <div className="nav-set"><small>赛事</small>{publicPages.map(item => <NavItem item={item} key={item[0]} />)}</div>
    <div className="nav-set"><small>{group}</small>{[...pages, team].map(item => <NavItem item={item} key={item[0]} />)}</div>
  </>
  return <div className="shell">
    <a className="skip-link" href="#main-content">跳至主要内容</a>
    <aside className="rail"><Brand /><nav aria-label="主导航">{navigation}</nav></aside>
    <div className="min-w-0">
      <header className="topbar">
        <div className="crumb">{publicPages.some(([to]) => to === pathname) ? '赛事' : group}<ChevronRight size={13} /><strong>{name}</strong></div>
        <div className="mobile-brand"><Brand /></div>
        <Link className="user-link" to={account[0]}><span className="avatar">{user ? user.username.slice(0, 2).toUpperCase() : <LogIn size={16} />}</span>{user?.username ?? '登录'}</Link>
      </header>
      <main tabIndex={-1} ref={main} id="main-content"><Suspense fallback={<Loading>正在打开页面…</Loading>}><Outlet /></Suspense></main>
    </div>
    <nav className="dock" aria-label="快捷导航">
      <NavItem item={pages[0] ?? workspace} /><NavItem item={publicPages[1]} /><NavItem item={publicPages[2]} />
      <button onClick={() => drawer.current?.showModal()}><Menu size={17} />更多</button>
    </nav>
    <dialog className="nav-drawer" ref={drawer} aria-label="全部导航">
      <div className="flex items-center justify-between"><Brand /><button aria-label="关闭导航" className="button" onClick={() => drawer.current?.close()}><X size={18} /></button></div>
      <nav onClick={event => { if ((event.target as Element).closest('a')) drawer.current?.close() }}>{navigation}</nav>
    </dialog>
  </div>
}
