import { useLanguage } from '../i18n'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, ChevronDown, Database, FileCode, FolderOpen, Play, Plus, SlidersHorizontal, Upload } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useNavigationType, useOutletContext } from 'react-router-dom'
import { api, ApiError } from '../api'
import type { Submission } from '../api'
import { formatTime } from '../format'
import { SmokeTest } from './smoke'
import { datasetQuery, catalogQuery, runQuery, submissionsQuery } from '../queries'
import { readLocal, validationStorageKey, writeLocal } from '../storage'
import { Feedback, Loading } from '../ui'
import { CompetitionStatus, useCompetition } from './competition-status'
import type { ValidationContext } from './validation-gate'

const pageSize = 6

export type WorkspaceState = {
  scope: string
  selected?: Submission
  dataset: string
  page: number
  scroll: number
  control?: string
}

export function Workspace() {
  const { t } = useLanguage()
  const { scope, csrf, workspace: previousWorkspace } = useOutletContext<ValidationContext>()
  const location = useLocation()
  const navigationType = useNavigationType()
  const incoming = location.state as { workspace?: WorkspaceState; selected?: Submission; scope?: string } | null
  const restored = incoming?.workspace?.scope === scope ? incoming.workspace
    : navigationType === 'POP' ? previousWorkspace.current : undefined
  const navigate = useNavigate()
  const client = useQueryClient()
  const catalog = useQuery(catalogQuery)
  const competition = useCompetition(scope !== 'demo')
  const [selected, choose] = useState(restored?.selected ?? (incoming?.scope === scope ? incoming.selected : undefined))
  const [datasetChoice, setDataset] = useState(restored?.dataset ?? '')
  const [page, setPage] = useState(restored?.page ?? 0)
  const [name, setName] = useState('')
  const [baselineChoice, setBaseline] = useState('')
  const teamDatasets = useQuery(datasetQuery(scope))
  const datasets = scope === 'demo' ? catalog.data?.datasets : teamDatasets.data
  const dataset = datasets?.find(item => item.id === datasetChoice)?.id ?? datasets?.[0]?.id ?? ''
  const baseline = catalog.data?.baselines.find(item => item.id === baselineChoice)?.id
    ?? catalog.data?.baselines.find(item => item.id === 'factor-rank')?.id ?? catalog.data?.baselines[0]?.id ?? ''
  const submissions = useQuery(submissionsQuery(scope, page * pageSize, pageSize))
  const [recentId, setRecentId] = useState(() => readLocal(validationStorageKey(scope, 'last-run')))
  const recent = useQuery({ ...runQuery(scope, recentId ?? ''), enabled: !!recentId })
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
      document.querySelector<HTMLDetailsElement>('.save-submission')?.removeAttribute('open')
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
      writeLocal(validationStorageKey(scope, 'last-run'), run.id)
      if (live.current) setRecentId(run.id)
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
  const uncertain = start.error && start.variables?.item.id === selected?.id && start.variables?.context.dataset === dataset
    && (!(start.error instanceof ApiError) || start.error.status >= 500 || start.error.status === 408)
  const recoverable = selected && dataset && readLocal(validationStorageKey(scope, `request.${selected.id}.${dataset}`))
  const mayRun = selected && dataset && (competition.open || uncertain || recoverable) && !start.isPending
  const quota = start.error instanceof ApiError && start.error.code === 'VALIDATION_LIMIT'

  return (
    <>
      <header className="page-heading workspace-heading">
        <h1>{t("策略验证")}</h1>
        <p>{t("策略版本与验证任务")}</p>
        {csrf && <Link to="/submissions/upload" className="button heading-action"><Upload size={15} />{t("上传策略 ZIP")}</Link>}
      </header>
      <CompetitionStatus competition={competition} demo={scope === 'demo'} />
      <div className="verification-grid">
        <section className="panel current-validation">
          <div className="panel-heading"><SlidersHorizontal size={18} aria-hidden="true" /><h2>{t("本次验证")}</h2></div>
          <div className="current-version" aria-live="polite">
            <FileCode size={19} aria-hidden="true" />
            <div><small>{t("当前策略版本")}</small>
              <strong>{selected?.name ?? t("尚未选择策略")}</strong>
              {selected && <code>{versionLabel(selected)}</code>}
            </div>
          </div>
          {archive && csrf && <SmokeTest key={selected.id} id={selected.id} scope={scope} csrf={csrf} open={competition.open} />}
          {catalog.isPending && <Loading>{t("正在读取数据目录…")}</Loading>}
          {catalog.isError && <Feedback error={catalog.error} retry={() => void catalog.refetch()} />}
          {teamDatasets.error && <Feedback error={teamDatasets.error} retry={() => void teamDatasets.refetch()} />}
          <label className="dataset-label" htmlFor="dataset"><Database size={15} aria-hidden="true" />{t("验证数据")}</label>
          <select id="dataset" value={dataset} disabled={!dataset || start.isPending}
            onChange={event => { setDataset(event.target.value); start.reset() }}>
            {!dataset && <option value="">{t("暂无可用数据集")}</option>}
            {datasets?.map(item => <option key={item.id} value={item.id}>{t(item.name)}</option>)}
          </select>
          {dataset && <p className="version"><code>{dataset}</code></p>}
          {quota ? <p className="feedback" role="alert">{t("本队今日验证额度已用完（北京时间）。")}</p>
            : start.error && <Feedback error={start.error} />}
          {uncertain && <p className="muted">{t("结果待核实。重试将复用原请求。")}</p>}
          <button id="start-validation" type="button" className="button primary" aria-disabled={!mayRun}
            onClick={() => {
              if (!mayRun || starting.current) return
              starting.current = true
              start.mutate({ item: selected, context: workspace('start-validation') })
            }}>
            <Play size={16} aria-hidden="true" />{start.isPending ? t("正在发起…") : uncertain || recoverable ? t("核实或重试") : t("发起验证")}
          </button>
          {csrf && <div className="validation-links">
            <Link to="/final-submission" className="text-link">{t("最终提交与回执")} <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </div>}
        </section>

        <section className="panel history-panel">
          <div className="history-head"><h2 id="history-title">{t("提交历史")}</h2>
          <details className="save-submission">
            <summary className="button secondary"><Plus size={17} aria-hidden="true" />{t("新建提交")} <ChevronDown className="disclosure-arrow" size={15} aria-hidden="true" /></summary>
            <form className="submission-form" onSubmit={event => {
              event.preventDefault()
              if (competition.open && name.trim() && baseline && !save.isPending) save.mutate()
            }}>
              <label htmlFor="submission-name">{t("提交名称")}</label>
              <input id="submission-name" required maxLength={80} value={name}
                onChange={event => setName(event.target.value)} disabled={save.isPending} />
              <label htmlFor="baseline">{t("内置策略")}</label>
              <select id="baseline" value={baseline} onChange={event => setBaseline(event.target.value)} disabled={!baseline || save.isPending}>
                {!baseline && <option value="">{t("暂无可选策略")}</option>}
                {catalog.data?.baselines.map(item => <option key={item.id} value={item.id}>{t(item.name)}</option>)}
              </select>
              {save.isError && <><Feedback error={save.error} /><button type="button" className="button secondary" onClick={() => void submissions.refetch()}>{t("核对提交历史")}</button></>}
              <button className="button secondary" disabled={!competition.open || !baseline || !name.trim() || save.isPending}>
                {save.isPending ? t("正在保存…") : t("保存提交")}
              </button>
            </form>
          </details></div>
          {save.isSuccess && <p className="success-message" role="status">{t("已保存 ·")} {versionLabel(save.data)}</p>}
          {submissions.isPending && <Loading>{t("正在读取提交记录…")}</Loading>}
          {submissions.isError && <Feedback error={submissions.error} retry={() => void submissions.refetch()} />}
          {submissions.data?.length === 0 && <div className="empty history-empty">
            <FolderOpen size={24} aria-hidden="true" />
            <strong>{page ? t("没有更多提交") : t("暂无提交")}</strong>
            {!page && competition.open && <p>{t("新建一个提交，开始第一次回测。")}</p>}
          </div>}
          {!!submissions.data?.length && (
            <div className="table-scroll" tabIndex={0} role="region" aria-label={t("提交历史")}>
              <table>
                <thead><tr><th scope="col">{t("策略版本")}</th><th scope="col" className="source-col">{t("来源")}</th><th scope="col">{t("提交时间")}</th><th scope="col">{t("选择")}</th></tr></thead>
                <tbody>{submissions.data.map(item => {
                  const recent = readLocal(validationStorageKey(scope, `recent.${item.id}`))
                  const active = selected?.id === item.id
                  const control = `recent-${item.id}`
                  return (
                    <tr key={item.id} className={active ? 'selected-row' : undefined}>
                      <th scope="row" className="submission-name"><span className="submission-entry"><FileCode size={17} aria-hidden="true" />{item.name}<code className="version-chip">{versionLabel(item)}</code></span></th>
                      <td className="source-col"><code>{item.source.kind === 'archive' ? 'ZIP' : item.source.baseline_id}</code></td>
                      <td><time dateTime={item.created_at}>{formatTime(item.created_at)}</time></td>
                      <td><div className="row-actions">
                        <label className="radio-hit"><input type="radio" name="submission" checked={active}
                          aria-label={t("选择 {0} {1}", item.name, versionLabel(item))} disabled={start.isPending}
                          onChange={() => { start.reset(); choose(item) }} /></label>
                        {recent && <Link id={control} className="text-link recent-link" to={`/runs/${recent}`}
                          state={{ workspace: workspace(control), submission: item }}
                          onClick={event => {
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                            event.preventDefault()
                            const context = workspace(control)
                            previousWorkspace.current = context
                            navigate(`/runs/${recent}`, { state: { workspace: context, submission: item } })
                          }}>{t("最近任务")}</Link>}
                      </div></td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          )}
          {(page > 0 || (submissions.data?.length ?? 0) === pageSize) && (
            <nav className="pagination" aria-label={t("提交分页")}>
              <button className="button secondary" disabled={!page} onClick={() => setPage(page - 1)}>{t("上一页")}</button>
              <span>{t("第")} {page + 1} {t("页")}</span>
              <button className="button secondary" disabled={submissions.data?.length !== pageSize}
                onClick={() => setPage(page + 1)}>{t("下一页")}</button>
            </nav>
          )}
        </section>
        {recentId && <section className="panel recent-panel"><div className="panel-heading"><h2>{t("本机最近验证")}</h2></div>
          {recent.error && <Feedback error={recent.error} retry={() => void recent.refetch()} />}
          {recent.data && <div className="grid gap-2"><strong>{recent.data.dataset_id}</strong><code>{recentId}</code>
            <Link id="last-run" className="text-link" to={`/runs/${recentId}`} state={{ workspace: workspace('last-run') }}
              onClick={() => { previousWorkspace.current = workspace('last-run') }}>{t("查看结果")} <ArrowUpRight size={14} /></Link></div>}
        </section>}
      </div>
    </>
  )
}

export function versionLabel(item: Submission) {
  return item.version == null ? item.id : `v${item.version}`
}
