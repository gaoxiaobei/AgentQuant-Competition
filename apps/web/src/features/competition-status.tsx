import { useLanguage } from '../i18n'
import { useQuery } from '@tanstack/react-query'
import { CalendarClock, FlaskConical, Gauge } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Competition } from '../api'
import { formatTime } from '../format'
import { competitionQuery } from '../queries'
import { Feedback } from '../ui'

const phases: Record<Competition['phase'], string> = {
  unconfigured: '赛程待公布',
  validation: '验证开放',
  awaiting_freeze: '等待冻结',
  frozen: '已冻结',
  official_ready: '正式数据就绪',
  evaluating: '正式评测中',
  published: '榜单已发布',
}

export function useCompetition(enabled = true) {
  const query = useQuery({ ...competitionQuery, enabled })
  const snapshot = query.data
  const [crossed, setCrossed] = useState<typeof snapshot>()
  const { refetch } = query
  useEffect(() => {
    const deadline = snapshot?.state.settings?.validation_deadline
    if (!enabled || !deadline || snapshot.state.phase !== 'validation' || query.isError) return
    const remaining = Date.parse(deadline) - Date.parse(snapshot.state.server_time)
      - (performance.now() - snapshot.receivedAt)
    const timer = window.setTimeout(() => {
      if (remaining > 2_147_000_000) { void refetch(); return }
      setCrossed(snapshot)
      void refetch()
    }, Math.min(2_147_000_000, Math.max(0, remaining)))
    return () => window.clearTimeout(timer)
  }, [enabled, snapshot, query.isError, refetch])
  const state = snapshot?.state
  const deadline = state?.settings?.validation_deadline
  const beforeDeadline = !deadline || (snapshot
    && Date.parse(state.server_time) + performance.now() - snapshot.receivedAt < Date.parse(deadline))
  const open = !enabled || (!query.isError && snapshot !== crossed && !!beforeDeadline
    && (state?.phase === 'validation' || state?.phase === 'unconfigured'))
  return { query, state, open }
}

export function CompetitionStatus({ competition, demo }: { competition: ReturnType<typeof useCompetition>; demo?: boolean }) {
  const { t } = useLanguage()
  const { state, query, open } = competition
  if (demo) return <p className="demo-context"><FlaskConical size={15} aria-hidden="true" />{t("匿名演示")}</p>
  const details = [
    { Icon: FlaskConical, title: t("当前阶段"), value: state ? t(phases[state.phase]) : t("正在读取"), phase: true },
    { Icon: CalendarClock, title: t("验证截止 · 北京时间"), value: state?.settings ? formatTime(state.settings.validation_deadline) : t("待公布") },
    { Icon: Gauge, title: t("每日上限"), value: state ? (state.settings?.daily_validation_limit ?? 20) + t(" 次 / 队") : t("待核实") },
  ]
  return <>
    <div className="phase-grid">{details.map(({ Icon, title, value, phase }) => <div className="phase-cell" key={title}>
      <span className="section-icon"><Icon size={16} /></span><div><small>{title}</small><strong className={phase ? 'phase-badge' : ''}>{value}</strong></div>
    </div>)}</div>
    {state?.phase === 'validation' && !open && !query.isError && <p role="status">{t("正在核实截止状态")}</p>}
    {query.isError && <Feedback error={query.error} retry={() => void query.refetch()} />}
  </>
}
