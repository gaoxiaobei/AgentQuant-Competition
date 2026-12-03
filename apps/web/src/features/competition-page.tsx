import { useLanguage } from '../i18n'
import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { CompetitionStatus, useCompetition } from './competition-status'
import { formatTime } from '../format'

export function CompetitionPage() {
  const { t } = useLanguage()
  const competition = useCompetition()
  const settings = competition.state?.settings
  const events = [
    [t("验证截止"), settings?.validation_deadline], [t("正式数据就绪"), settings?.official_ready_at],
    [t("报告截止"), settings?.report_deadline], [t("报告补交截止"), settings?.report_supplement_deadline],
  ]
  return <>
    <header className="page-heading"><h1>{t("赛事总览")}</h1></header>
    <CompetitionStatus competition={competition} />
    <div className="workspace-grid">
      <section className="panel"><h2>{t("赛程安排")}</h2><dl className="metadata">{events.map(([name, date]) =>
        <div key={name}><dt>{name}</dt><dd>{date ? formatTime(date) : t("待公布")}</dd></div>)}</dl></section>
      <section className="panel"><h2>{t("评测规则")}</h2><dl className="metadata">
        <div><dt>{t("规则版本")}</dt><dd>{competition.state?.rules_version ?? t("待公布")}</dd></div>
        <div><dt>{t("量化权重")}</dt><dd>{settings ? settings.quant_weight_bps / 100 + '%' : t("待公布")}</dd></div>
      </dl><Link className="text-link" to="/">{t("进入策略验证")} <ArrowUpRight size={16} /></Link></section>
    </div>
  </>
}
