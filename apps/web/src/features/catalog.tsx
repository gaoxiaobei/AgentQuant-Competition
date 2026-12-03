import { useLanguage } from '../i18n'
import { useQuery } from '@tanstack/react-query'
import { Database, Layers3 } from 'lucide-react'
import { sessionQuery } from '../session'
import { DownloadLink } from './download-link'
import { datasetQuery, catalogQuery } from '../queries'
import { Feedback, Loading } from '../ui'

export function CatalogPage() {
  const { t } = useLanguage()
  const catalog = useQuery(catalogQuery)
  const session = useQuery(sessionQuery)
  const user = session.data?.kind === 'authenticated' ? session.data.identity : undefined
  const scope = user?.role === 'participant' && user.team_id ? user.id + ':' + user.team_id : 'demo'
  const teamData = useQuery(datasetQuery(scope))
  return (
    <>
      <header className="page-heading"><h1>{t("数据与工具")}</h1></header>
      {catalog.isPending && <Loading>{t("正在读取目录…")}</Loading>}
      {catalog.isError && <Feedback error={catalog.error} retry={() => void catalog.refetch()} />}
      {catalog.data && (
        <div className="workspace-grid catalog-grid">
          <section className="panel">
            <div className="panel-heading"><span className="section-icon blue"><Database size={20} /></span><h2>{scope === 'demo' ? t("公开数据集") : t("队伍可见数据集")}</h2></div>
            {scope === 'demo' ? <CatalogList items={catalog.data.datasets} empty={t("暂无公开数据集。")} /> : <>
              {teamData.isPending && <Loading>{t("正在读取数据版本…")}</Loading>}
              {teamData.error && <Feedback error={teamData.error} retry={() => void teamData.refetch()} />}
              {teamData.data?.length === 0 && <p className="empty">{t("暂无可用数据集。")}</p>}
              {teamData.data?.map(item => <div key={item.id} className="dataset-row"><div><strong>{t(item.name)}</strong><br /><code>{item.id}</code></div>
                <DownloadLink id={item.id} kind="dataset" csrf={user!.csrf_token} /></div>)}
            </>}
          </section>
          <section className="panel">
            <div className="panel-heading"><span className="section-icon"><Layers3 size={20} /></span><h2>{t("内置策略")}</h2></div>
            <CatalogList items={catalog.data.baselines} empty={t("暂无可用内置策略。")} />
          </section>
        </div>
      )}
    </>
  )
}

function CatalogList({ items, empty }: { items: { id: string; name: string }[]; empty: string }) {
  const { t } = useLanguage()
  if (!items.length) return <p className="empty">{empty}</p>
  return (
    <ul className="catalog-list">
      {items.map((item) => <li key={item.id}><strong>{t(item.name)}</strong><code>{item.id}</code></li>)}
    </ul>
  )
}
