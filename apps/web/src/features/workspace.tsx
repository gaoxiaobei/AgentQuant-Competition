import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Check, ChevronDown, Database, FileCode, FolderOpen, Play, Plus, SlidersHorizontal, Upload } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useNavigationType, useOutletContext } from 'react-router-dom'
import { api, ApiError } from '../api'
import type { Submission } from '../api'
import { formatTime } from '../format'
import { catalogQuery, isPending, runQuery, smokeQuery, submissionsQuery, validationDatasetsQuery } from '../queries'
import { readLocal, validationStorageKey, writeLocal } from '../storage'
import { Feedback, Loading } from '../ui'
import { CompetitionStatus, useCompetition } from './competition-status'
import type { ValidationContext } from './validation-gate'

const pageSize = 15

export type WorkspaceState = {
  scope: string
  selected?: Submission
  dataset: string
  page: number
  scroll: number
  control?: string
}

export function Workspace() {
  const { scope, csrf, workspace: previousWorkspace } = useOutletContext<ValidationContext>()
  const location = useLocation()
  const navigationType = useNavigationType()
  const incoming = location.state as { workspace?: WorkspaceState; selected?: Submission; scope?: string } | null
  const restored = incoming?.workspace?.scope === scope ? incoming.workspace
    : navigationType === 'POP' ? previousWorkspace.current : undefined
  const navigate = useNavigate()
  const client = useQueryClient()
  const catalog = useQuery(catalogQuery)
  const validationDatasets = useQuery(validationDatasetsQuery(scope))
  const competition = useCompetition(scope !== 'demo')
  const [selected, choose] = useState(restored?.selected ?? (incoming?.scope === scope ? incoming.selected : undefined))
  const [datasetChoice, setDataset] = useState(restored?.dataset ?? '')
  const [page, setPage] = useState(restored?.page ?? 0)
  const [name, setName] = useState('')
  const [baselineChoice, setBaseline] = useState('')
  const datasets = scope === 'demo' ? catalog.data?.datasets : validationDatasets.data
  const dataset = datasets?.find(item => item.id === datasetChoice)?.id ?? datasets?.[0]?.id ?? ''
  const baseline = catalog.data?.baselines.find(item => item.id === baselineChoice)?.id
    ?? catalog.data?.baselines.find(item => item.id === 'factor-rank')?.id ?? catalog.data?.baselines[0]?.id ?? ''
  const submissions = useQuery(submissionsQuery(scope, page * pageSize, pageSize))
  const restore = useRef(restored)
  const live = useRef(false)
  const starting = useRef(false)
  const keys = useRef(new Map<string, string>())

  useLayoutEffect(() => {
    live.current = true
    return () => { live.current = false }
  }, [])

  useLayoutEffect(() => {
    if (submissions.isPending || !restore.current) return
    const { scroll, control } = restore.current
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(control ?? '') ?? document.getElementById('start-validation')
      target?.focus({ preventScroll: true })
      window.scrollTo(0, scroll)
      restore.current = undefined
    })
    return () => cancelAnimationFrame(frame)
  }, [submissions.isPending])

  const workspace = (control: string): WorkspaceState => ({ scope, selected, dataset, page, scroll: window.scrollY, control })
  function refreshStage(error: Error) {
    if (error instanceof ApiError && error.code === 'VALIDATION_CLOSED') void competition.query.refetch()
  }
  const save = useMutation({
    mutationFn: () => api.submit({ name: name.trim(), source: { kind: 'baseline', baseline_id: baseline } }, csrf),
    onSuccess: (submission) => {
      void client.invalidateQueries({ queryKey: ['participant', scope, 'submissions'] })
      if (!live.current) return
      choose(submission)
      setName('')
      setPage(0)
    },
    onError: refreshStage,
  })
  const start = useMutation({
    mutationFn: async ({ item, context }: { item: Submission; context: WorkspaceState }) => {
      const storageKey = validationStorageKey(scope, `request.${item.id}.${context.dataset}`)
      const key = keys.current.get(storageKey) ?? readLocal(storageKey)
        ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
      keys.current.set(storageKey, key)
      writeLocal(storageKey, key)
      const clear = () => { keys.current.delete(storageKey); writeLocal(storageKey, null) }
      try {
        const run = await api.start({ submission_id: item.id, dataset_id: context.dataset }, key, csrf)
        clear()
        return run
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) clear()
        throw error
      }
    },
    onSuccess: (run, { item, context }) => {
      writeLocal(validationStorageKey(scope, `recent.${item.id}`), run.id)
      if (!live.current) return
      client.setQueryData(runQuery(scope, run.id).queryKey, run)
      const position = { ...context, scroll: window.scrollY }
      previousWorkspace.current = position
      navigate(`/runs/${run.id}`, { state: { workspace: position, submission: item } })
    },
    onError: refreshStage,
    onSettled: () => { starting.current = false },
  })
  const archive = selected?.source.kind === 'archive'
  const smokeOptions = smokeQuery(scope, archive ? selected?.id : undefined)
  const smoke = useQuery(smokeOptions)
  const startSmoke = useMutation({
    mutationFn: async (id: string) => {
      const storageKey = validationStorageKey(scope, `smoke-request.${id}`)
      const key = readLocal(storageKey) ?? crypto.randomUUID()
      writeLocal(storageKey, key)
      try {
        const run = await api.startSmoke(id, key, csrf!)
        writeLocal(storageKey, null)
        return run
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
          writeLocal(storageKey, null)
        }
        throw error
      }
    },
    onSuccess: (run, id) => {
      client.setQueryData(smokeQuery(scope, id).queryKey, { configured: true, passed: false, latest: run })
    },
    onError: refreshStage,
  })
  const checking = startSmoke.isPending || isPending(smoke.data?.latest ?? undefined)
  const uncertain = start.error && start.variables?.item.id === selected?.id && start.variables?.context.dataset === dataset
    && (!(start.error instanceof ApiError) || start.error.status >= 500 || start.error.status === 408)
  const recoverable = selected && dataset && readLocal(validationStorageKey(scope, `request.${selected.id}.${dataset}`))
  const mayRun = selected && (!archive || smoke.data?.passed || uncertain || recoverable)
    && dataset && (competition.open || uncertain || recoverable) && !start.isPending
  const quota = start.error instanceof ApiError && start.error.code === 'VALIDATION_LIMIT'

  return (
    <>
      <header className="page-heading workspace-heading">
        <h1>策略验证</h1>
        <CompetitionStatus competition={competition} demo={scope === 'demo'} />
      </header>
      <div className="verification-grid">
        <section className="panel current-validation">
          <div className="panel-heading"><SlidersHorizontal size={18} aria-hidden="true" /><h2>本次验证</h2></div>
          <div className="current-version" aria-live="polite">
            <FileCode size={19} aria-hidden="true" />
            <div><span>策略版本</span>
              <strong>{selected?.name ?? '尚未选择策略'}</strong>
              {selected && <code>{versionLabel(selected)}</code>}
            </div>
          </div>
          {archive && <div className="row-actions">
            {smoke.isPending && <Loading>正在读取试运行状态…</Loading>}
            {smoke.error && <Feedback error={smoke.error} retry={() => void smoke.refetch()} />}
            {startSmoke.variables === selected.id && startSmoke.error && <Feedback error={startSmoke.error} />}
            {smoke.data && <p role="status">{smoke.data.passed ? '沙箱试运行通过'
              : checking ? '沙箱试运行中' : !smoke.data.configured ? '赛方尚未配置沙箱'
              : smoke.data.latest?.error?.message ?? '待沙箱试运行'}</p>}
            {smoke.data?.configured && !smoke.data.passed && <button type="button" className="button secondary"
              disabled={!competition.open || checking} onClick={() => startSmoke.mutate(selected.id)}>
              发起沙箱试运行
            </button>}
          </div>}
          {catalog.isPending && <Loading>正在读取数据目录…</Loading>}
          {catalog.isError && <Feedback error={catalog.error} retry={() => void catalog.refetch()} />}
          {scope !== 'demo' && validationDatasets.isPending && <Loading>正在读取验证数据…</Loading>}
          {validationDatasets.error && <Feedback error={validationDatasets.error} retry={() => void validationDatasets.refetch()} />}
          <label className="dataset-label" htmlFor="dataset"><Database size={15} aria-hidden="true" />验证数据</label>
          <select id="dataset" value={dataset} disabled={!dataset || start.isPending}
            onChange={event => { setDataset(event.target.value); start.reset() }}>
            {!dataset && <option value="">暂无可用数据集</option>}
            {datasets?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {dataset && <p className="version"><code>{dataset}</code></p>}
          {quota ? <p className="feedback" role="alert">本队今日验证额度已用完（北京时间）。</p>
            : start.error && <Feedback error={start.error} />}
          {uncertain && <p className="muted">结果待核实。重试将复用原请求。</p>}
          <button id="start-validation" type="button" className="button primary" aria-disabled={!mayRun}
            onClick={() => {
              if (!mayRun || starting.current) return
              starting.current = true
              start.mutate({ item: selected, context: workspace('start-validation') })
            }}>
            <Play size={16} aria-hidden="true" />{start.isPending ? '正在发起…' : uncertain || recoverable ? '核实或重试' : '发起验证'}
          </button>
          {csrf && <div className="validation-links">
            <Link to="/final-submission" className="text-link">最终提交与回执 <ArrowUpRight size={14} aria-hidden="true" /></Link>
            {competition.open && <Link to="/submissions/upload" className="text-link"><Upload size={15} aria-hidden="true" />上传 ZIP</Link>}
          </div>}
        </section>

        <section className="panel history-panel">
          <h2 id="history-title">提交历史</h2>
          <details className="save-submission">
            <summary className="button secondary"><Plus size={17} aria-hidden="true" />新建提交 <ChevronDown className="disclosure-arrow" size={15} aria-hidden="true" /></summary>
            <form className="submission-form" onSubmit={event => {
              event.preventDefault()
              if (competition.open && name.trim() && baseline && !save.isPending) save.mutate()
            }}>
              <label htmlFor="submission-name">提交名称</label>
              <input id="submission-name" required maxLength={80} value={name}
                onChange={event => setName(event.target.value)} disabled={save.isPending} />
              <label htmlFor="baseline">内置策略</label>
              <select id="baseline" value={baseline} onChange={event => setBaseline(event.target.value)} disabled={!baseline || save.isPending}>
                {!baseline && <option value="">暂无可选策略</option>}
                {catalog.data?.baselines.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              {save.isError && <><Feedback error={save.error} /><button type="button" className="button secondary" onClick={() => void submissions.refetch()}>核对提交历史</button></>}
              <button className="button secondary" disabled={!competition.open || !baseline || !name.trim() || save.isPending}>
                {save.isPending ? '正在保存…' : '保存提交'}
              </button>
            </form>
          </details>
          {save.isSuccess && <p className="success-message" role="status">已保存 · {versionLabel(save.data)}</p>}
          {submissions.isPending && <Loading>正在读取提交记录…</Loading>}
          {submissions.isError && <Feedback error={submissions.error} retry={() => void submissions.refetch()} />}
          {submissions.data?.length === 0 && <div className="empty history-empty">
            <FolderOpen size={24} aria-hidden="true" />
            <strong>{page ? '没有更多提交' : '暂无提交'}</strong>
            {!page && competition.open && <p>新建一个提交，开始第一次回测。</p>}
          </div>}
          {!!submissions.data?.length && (
            <div className="table-scroll" tabIndex={0} role="region" aria-label="提交历史">
              <table>
                <thead><tr><th scope="col">提交</th><th scope="col">版本</th><th scope="col">提交时间（北京时间）</th><th scope="col">操作</th></tr></thead>
                <tbody>{submissions.data.map(item => {
                  const recent = readLocal(validationStorageKey(scope, `recent.${item.id}`))
                  const active = selected?.id === item.id
                  const control = `recent-${item.id}`
                  return (
                    <tr key={item.id} className={active ? 'selected-row' : undefined}>
                      <th scope="row" className="submission-name"><span className="submission-entry"><FileCode size={17} aria-hidden="true" />{item.name}</span></th>
                      <td className="submission-version"><code>{versionLabel(item)}</code>{item.source.kind === 'archive' && ' · ZIP'}</td>
                      <td><time dateTime={item.created_at}>{formatTime(item.created_at)}</time></td>
                      <td><div className="row-actions">
                        <button type="button" className="button secondary" aria-pressed={active}
                          aria-label={`选择 ${item.name} ${versionLabel(item)}`} disabled={start.isPending}
                          onClick={() => { if (!active) start.reset(); choose(item) }}>
                          {active && <Check size={15} aria-hidden="true" />}{active ? '已选中' : '选择'}
                        </button>
                        {recent && <Link id={control} className="text-link" to={`/runs/${recent}`}
                          state={{ workspace: workspace(control), submission: item }}
                          onClick={event => {
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                            event.preventDefault()
                            const context = workspace(control)
                            previousWorkspace.current = context
                            navigate(`/runs/${recent}`, { state: { workspace: context, submission: item } })
                          }}>最近任务</Link>}
                      </div></td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          )}
          {(page > 0 || (submissions.data?.length ?? 0) === pageSize) && (
            <nav className="pagination" aria-label="提交分页">
              <button className="button secondary" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
              <span>第 {page + 1} 页</span>
              <button className="button secondary" disabled={submissions.data?.length !== pageSize}
                onClick={() => setPage(page + 1)}>下一页</button>
            </nav>
          )}
        </section>
      </div>
    </>
  )
}

export function versionLabel(item: Submission) {
  return item.version == null ? item.id : `v${item.version}`
}
