import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Database, Layers3 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { catalogQuery } from '../queries'
import { Feedback, Loading } from '../ui'

export function CatalogPage() {
  const catalog = useQuery(catalogQuery)
  return (
    <>
      <header className="page-heading">
        <h1>数据目录</h1>
        <p>浏览公开的样例数据和内置策略。</p>
        <Link to="/" className="text-link">前往策略验证 <ArrowRight size={15} aria-hidden="true" /></Link>
      </header>
      {catalog.isPending && <Loading>正在读取目录…</Loading>}
      {catalog.isError && <Feedback error={catalog.error} retry={() => void catalog.refetch()} />}
      {catalog.data && (
        <div className="workspace-grid catalog-grid">
          <section className="panel">
            <div className="panel-heading"><span className="section-icon blue"><Database size={20} /></span><h2>样例验证数据</h2></div>
            <CatalogList items={catalog.data.datasets} empty="暂无可用验证数据集。" />
          </section>
          <section className="panel">
            <div className="panel-heading"><span className="section-icon"><Layers3 size={20} /></span><h2>内置策略</h2></div>
            <CatalogList items={catalog.data.baselines} empty="暂无可用内置策略。" />
          </section>
        </div>
      )}
    </>
  )
}

function CatalogList({ items, empty }: { items: { id: string; name: string }[]; empty: string }) {
  if (!items.length) return <p className="empty">{empty}</p>
  return (
    <ul className="catalog-list">
      {items.map((item) => <li key={item.id}><strong>{item.name}</strong><code>{item.id}</code></li>)}
    </ul>
  )
}
