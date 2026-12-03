import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { api, ApiError } from '../api'
import type { CompetitionSettings, Identity, Leaderboard } from '../api'
import { formatPercent, formatTime } from '../format'
import { competitionQuery, isPending } from '../queries'
import { Feedback, Loading } from '../ui'
import { CompetitionStatus, useCompetition } from './competition-status'
import { ResultReplay } from './result-replay'

const rehearsalDataset = 'synthetic-official-v1'

function parseOfficialSettings(text: string): CompetitionSettings | undefined {
  try {
    const settings: Partial<CompetitionSettings> | null = JSON.parse(text)
    if (!settings || typeof settings.official_dataset_id !== 'string'
      || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(settings.official_dataset_id)
      || settings.official_dataset_id === rehearsalDataset || settings.official_dataset_id === 'synthetic-v1'
      || typeof settings.trading_rules?.version !== 'string' || !settings.trading_rules.version.trim()
      || typeof settings.scoring_rules?.version !== 'string' || !settings.scoring_rules.version.trim()
      || settings.trading_rules.version === 'demo-v1' || settings.scoring_rules.version === 'demo-score-v1'
      || typeof settings.official_first_date !== 'string' || typeof settings.official_last_date !== 'string'
      || !Array.isArray(settings.official_trading_dates) || settings.official_trading_dates.length < 2
      || !Number.isInteger(settings.daily_validation_limit) || !Number.isInteger(settings.quant_weight_bps)
      || ![settings.validation_deadline, settings.official_ready_at, settings.official_last_decision_at, settings.report_deadline]
        .every(value => typeof value === 'string' && Number.isFinite(Date.parse(value)))) return undefined
    return settings as CompetitionSettings
  } catch {
    return undefined
  }
}

function SettingsSummary({ settings }: { settings: CompetitionSettings }) {
  return <dl className="metadata">
    <div><dt>赛事模式</dt><dd>{settings.official_dataset_id === rehearsalDataset ? '人工行情演练' : '正式比赛'}</dd></div>
    <div><dt>正式数据集</dt><dd><code>{settings.official_dataset_id}</code></dd></div>
    <div><dt>交易规则</dt><dd><code>{settings.trading_rules?.version ?? 'demo-v1'}</code></dd></div>
    <div><dt>评分版本</dt><dd><code>{settings.scoring_rules?.version ?? 'demo-score-v1'}</code></dd></div>
  </dl>
}

export function AdminCompetition() {
  const { csrf_token } = useOutletContext<Identity>()
  const competition = useCompetition()
  const client = useQueryClient()
  const [deadline, setDeadline] = useState('')
  const [official, setOfficial] = useState('')
  const [limit, setLimit] = useState('20')
  const [weight, setWeight] = useState('')
  const [mode, setMode] = useState<'' | 'rehearsal' | 'official'>('')
  const [configuration, setConfiguration] = useState('')
  const officialSettings = mode === 'official' ? parseOfficialSettings(configuration) : undefined
  const rehearsalSettings: CompetitionSettings = {
    official_dataset_id: rehearsalDataset,
    validation_deadline: deadline + ':00+08:00', official_ready_at: official + ':00+08:00',
    daily_validation_limit: Number(limit), quant_weight_bps: Math.round(Number(weight) * 100),
  }
  const settings = mode === 'rehearsal' ? rehearsalSettings : officialSettings
  const refresh = () => client.invalidateQueries({ queryKey: competitionQuery.queryKey })
  const configure = useMutation({
    mutationFn: (configured: CompetitionSettings) => api.configure(configured, csrf_token),
    onSettled: refresh,
  })
  const freeze = useMutation({ mutationFn: () => api.freeze(csrf_token), onSettled: refresh })
  const phase = competition.state?.phase
  return (
    <>
      <header className="page-heading"><h1>赛事配置与封榜</h1><CompetitionStatus competition={competition} /></header>
      <section className="panel submission-form">
        <AdminLinks />
        {competition.state?.settings && <SettingsSummary settings={competition.state.settings} />}
        {phase === 'unconfigured' && <form className="submission-form" onSubmit={event => {
          event.preventDefault()
          if (settings && !configure.isPending && !configure.isSuccess && !competition.query.isError
            && window.confirm(`确认锁定${mode === 'rehearsal' ? '人工行情演练' : '正式比赛'}配置（数据集 ${settings.official_dataset_id}）？`)) configure.mutate(settings)
        }}>
          <label>赛事模式<select required value={mode} onChange={event => {
            const selected = event.target.value
            setMode(selected === 'rehearsal' || selected === 'official' ? selected : '')
            configure.reset()
          }} disabled={configure.isPending || configure.isSuccess}>
            <option value="">请选择</option>
            <option value="rehearsal">人工行情演练</option>
            <option value="official">正式比赛</option>
          </select></label>
          {mode === 'rehearsal' && <>
            <label>验证截止（北京时间）<input type="datetime-local" required value={deadline} onChange={e => setDeadline(e.target.value)} /></label>
            <label>正式数据就绪（北京时间）<input type="datetime-local" required value={official} onChange={e => setOfficial(e.target.value)} /></label>
            <label>每队每日验证上限<input type="number" required min={1} max={1000} value={limit} onChange={e => setLimit(e.target.value)} /></label>
            <label>量化权重（%）<input type="number" required min={0.01} max={99.99} step={0.01} value={weight} onChange={e => setWeight(e.target.value)} /></label>
          </>}
          {mode === 'official' && <>
            <label>正式配置 JSON<textarea required rows={8} value={configuration} onChange={e => setConfiguration(e.target.value)}
              aria-describedby="official-settings-help" spellCheck={false} /></label>
            <p id="official-settings-help" className="muted">粘贴赛方批准的配置，含正式数据集、完整交易日历、末日决策时间、报告截止和规则版本。</p>
            {configuration.trim() && !officialSettings && <p role="status">请检查正式配置。正式比赛需要正式数据集和完整的赛程、交易及评分规则。</p>}
          </>}
          {settings && <SettingsSummary settings={settings} />}
          <button className="button primary" disabled={!settings || configure.isPending || configure.isSuccess || competition.query.isError}>保存赛事配置</button>
        </form>}
        {configure.isError && <Feedback error={configure.error} />}
        {phase && phase !== 'validation' && phase !== 'unconfigured' && !competition.query.isError && (
          <button className="button primary" disabled={freeze.isPending} onClick={() => {
            const message = phase === 'awaiting_freeze' ? '确认冻结各队最终选择？' : '确认重新读取原冻结摘要？'
            if (window.confirm(message)) freeze.mutate()
          }}>{phase === 'awaiting_freeze' ? '执行冻结' : '取回冻结摘要'}</button>
        )}
        {freeze.error && <Feedback error={freeze.error} />}
        {freeze.data && <p role="status">冻结 {freeze.data.entries} 支队伍 · {formatTime(freeze.data.frozen_at)}（北京时间）</p>}
      </section>
    </>
  )
}

function AdminLinks() {
  return <nav className="row-actions" aria-label="赛务导航">
    <Link className="text-link" to="/admin/competition">赛事配置</Link>
    <Link className="text-link" to="/admin/official-runs">正式批次</Link>
    <Link className="text-link" to="/admin/reports">报告与分配</Link>
    <Link className="text-link" to="/admin/leaderboards">榜单预览</Link>
  </nav>
}

export function OfficialBatches() {
  const { csrf_token } = useOutletContext<Identity>()
  const navigate = useNavigate()
  const [batchId, setBatchId] = useState('')
  const create = useMutation({
    mutationFn: () => api.createOfficialBatch(csrf_token),
    onSuccess: batch => navigate(`/admin/official-runs/${batch.id}`),
  })
  return (
    <>
      <header className="page-heading"><h1>正式批次</h1><AdminLinks /></header>
      <section className="panel submission-form">
        <form className="submission-form" onSubmit={event => {
          event.preventDefault()
          if (batchId.trim()) navigate(`/admin/official-runs/${encodeURIComponent(batchId.trim())}`)
        }}>
          <label>批次 ID<input required value={batchId} onChange={event => setBatchId(event.target.value)} /></label>
          <button className="button secondary">打开已知批次</button>
        </form>
        <button className="button primary" disabled={create.isPending}
          onClick={() => { if (window.confirm('取回已有批次。若没有批次且条件满足，此操作会立即创建一个正式批次。')) create.mutate() }}>
          创建或恢复正式批次
        </button>
        {create.error && <Feedback error={create.error} />}
      </section>
    </>
  )
}

export function OfficialBatch() {
  const { id, csrf_token } = useOutletContext<Identity>()
  const { batchId = '' } = useParams()
  const competition = useCompetition()
  const batch = useQuery({
    queryKey: ['admin', id, 'track-2', 'batch', batchId],
    queryFn: ({ signal }) => api.officialBatch(batchId, signal),
    refetchInterval: ({ state }) => !state.error && state.data?.runs.some(item => isPending(item.run)) ? 5000 : false,
  })
  const [resultId, setResultId] = useState('')
  const result = useQuery({
    queryKey: ['admin', id, 'track-2', 'run-result', resultId],
    queryFn: ({ signal }) => api.officialResult(resultId, signal),
    enabled: !!resultId,
  })
  const retry = useMutation({
    mutationFn: ({ runId, reason }: { runId: string; reason: string }) => api.retryOfficialRun(runId, reason, csrf_token),
    onSettled: () => batch.refetch(),
  })
  const exclude = useMutation({
    mutationFn: ({ runId, reason, failed }: { runId: string; reason: string; failed: boolean }) =>
      api.excludeRun(runId, { reason, status: failed ? 'OFFICIAL_RUN_FAILED' : 'REPORT_MISSING' }, csrf_token),
  })
  const runs = batch.data?.runs ?? []
  return (
    <>
      <header className="page-heading"><h1>正式批次详情</h1><AdminLinks /></header>
      {batch.isPending && <Loading>正在读取正式批次…</Loading>}
      {batch.isError && <Feedback error={batch.error} retry={() => void batch.refetch()} />}
      {batch.data && <section className="panel">
        <h2>批次与任务</h2>
        <p><code>{batch.data.id}</code> · {batch.data.dataset_id}</p>
        <p><code>{batch.data.dataset_sha256}</code></p>
        {retry.error && <Feedback error={retry.error} />}
        {retry.data && <p role="status">已核实第 {retry.data.attempt} 次尝试 · <code>{retry.data.run.id}</code></p>}
        {exclude.error && <Feedback error={exclude.error} />}
        {exclude.data && <p role="status">已登记未排名 · <code>{exclude.data.team_id}</code></p>}
        <div className="table-scroll" tabIndex={0} role="region" aria-label="正式尝试">
          <table><thead><tr><th>队伍 ID</th><th>尝试</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>{runs.map(item => {
              const latest = !runs.some(other => other.team_id === item.team_id && other.attempt > item.attempt)
              const failed = item.run.status === 'FAILED'
              const done = item.run.status === 'SUCCEEDED'
              const writable = latest && competition.state?.phase === 'evaluating' && !competition.query.isError
              return <tr key={item.run.id}>
                <th scope="row"><code>{item.team_id}</code></th><td>{item.attempt}{latest ? ' · 最新' : ' · 历史'}</td>
                <td>{item.run.status}{failed && item.run.error && <> · {item.run.error.message}</>}</td>
                <td><div className="row-actions">
                  {done && <button className="button secondary" onClick={() => setResultId(item.run.id)}>查看结果</button>}
                  {writable && failed && <button className="button secondary" disabled={retry.isPending} onClick={() => {
                    const reason = window.prompt('填写重跑原因')
                    if (reason?.trim()) retry.mutate({ runId: item.run.id, reason: reason.trim() })
                  }}>重跑</button>}
                  {writable && (done || failed) && <button className="button secondary" disabled={exclude.isPending} onClick={() => {
                    const reason = window.prompt(failed ? '填写正式任务失败的处置理由' : '核对报告列表后填写确认缺交的理由')
                    if (reason?.trim()) exclude.mutate({ runId: item.run.id, reason: reason.trim(), failed })
                  }}>{failed ? '确认评测失败' : '确认缺交'}</button>}
                </div></td>
              </tr>
            })}</tbody>
          </table>
        </div>
        {retry.error && retry.variables && <button className="button secondary" onClick={() => {
          if (retry.variables) retry.mutate(retry.variables)
        }}>核实原重跑请求</button>}
        {resultId && <section>
          <h2>正式结果</h2><p><code>{resultId}</code></p>
          {result.isPending && <Loading>正在读取正式结果…</Loading>}
          {result.error && <Feedback error={result.error} retry={() => void result.refetch()} />}
          {result.data && <p>净收益率 {formatPercent(result.data.metrics.net_return)} · 最大回撤 {formatPercent(result.data.metrics.max_drawdown)} · {result.data.trades.length} 笔成交</p>}
          {result.data && <ResultReplay key={resultId} scope={`admin:${id}`} runId={resultId} officialResult={result.data} />}
        </section>}
      </section>}
    </>
  )
}

export function AdminReports() {
  const { id, csrf_token } = useOutletContext<Identity>()
  const competition = useCompetition()
  const reports = useQuery({ queryKey: ['admin', id, 'track-2', 'reports'], queryFn: ({ signal }) => api.reports(true, signal), staleTime: 15_000 })
  const [reportId, setReportId] = useState('')
  const [reviewerId, setReviewerId] = useState('')
  const report = reports.data?.find(item => item.id === reportId)
  const assign = useMutation({ mutationFn: () => api.assignReview({ report_id: reportId, reviewer_id: reviewerId.trim() }, csrf_token) })
  return (
    <>
      <header className="page-heading"><h1>报告与评委分配</h1><AdminLinks /></header>
      <section className="panel">
        {reports.isPending && <Loading>正在读取报告…</Loading>}
        {reports.error && <Feedback error={reports.error} retry={() => void reports.refetch()} />}
        {reports.data?.length === 0 && <p className="empty">暂无报告。</p>}
        <form className="submission-form" onSubmit={event => {
          event.preventDefault()
          if (report && competition.state && competition.state.phase !== 'published' && !assign.isPending
            && window.confirm(`分配「${report.title}」v${report.version} 给评委 ${reviewerId.trim()}？`)) assign.mutate()
        }}>
          <label>报告版本<select required value={reportId} onChange={event => { setReportId(event.target.value); assign.reset() }}>
            <option value="">选择报告</option>
            {reports.data?.map(item => <option key={item.id} value={item.id}>{item.title} · v{item.version} · {item.team_id}</option>)}
          </select></label>
          {report && <div className="report-content">{report.body}</div>}
          <label>评委 ID<input required value={reviewerId} onChange={event => setReviewerId(event.target.value)} /></label>
          <button className="button primary" disabled={!report || !competition.state || competition.state.phase === 'published' || assign.isPending}>分配评委</button>
          {assign.error && <Feedback error={assign.error} />}
          {assign.data && <p role="status">分配已确认 · <code>{assign.data.id}</code></p>}
        </form>
      </section>
    </>
  )
}

const blockers: Record<string, { to: string; label: string }> = {
  REVIEWS_INCOMPLETE: { to: '/admin/reports', label: '去分配评委' },
  REPORTS_INCOMPLETE: { to: '/admin/official-runs', label: '确认缺交' },
  OFFICIAL_RUNS_INCOMPLETE: { to: '/admin/official-runs', label: '查看正式批次' },
}

export function AdminLeaderboards() {
  const { csrf_token } = useOutletContext<Identity>()
  const [snapshot, setSnapshot] = useState<Leaderboard>()
  const [stale, setStale] = useState(false)
  const confirmed = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const competition = useCompetition()
  const preview = useMutation({
    mutationFn: () => api.previewLeaderboard(csrf_token),
    onSuccess: value => { setSnapshot(value); setStale(false) },
  })
  const publish = useMutation({
    mutationFn: async (recover: boolean) => {
      const id = snapshot!.id
      if (recover) {
        try { return await api.leaderboard() }
        catch (error) {
          if (!(error instanceof ApiError && error.code === 'LEADERBOARD_UNPUBLISHED')) throw error
        }
      }
      return api.publishLeaderboard(id, csrf_token)
    },
    onSuccess: value => { setSnapshot(value); confirmed.current?.close(); void competition.query.refetch() },
    onError: error => {
      if (error instanceof ApiError && (error.code === 'LEADERBOARD_STALE' || (error.code && blockers[error.code]))) {
        setStale(true)
        confirmed.current?.close()
      }
    },
  })
  const error = publish.error ?? preview.error
  const redirect = error instanceof ApiError && error.code ? blockers[error.code] : undefined
  const published = !!snapshot?.published_at || competition.state?.phase === 'published'
  return (
    <>
      <header className="page-heading"><h1>榜单预览与发布</h1><AdminLinks /></header>
      <section className="panel">
        {published && <Link to="/leaderboard" className="text-link">查看已发布榜单</Link>}
        {!published && <button className="button secondary" disabled={preview.isPending || publish.isPending}
          onClick={() => { publish.reset(); preview.mutate() }}>{snapshot ? '重新生成预览' : '生成预览'}</button>}
        {error && <Feedback error={error} />}
        {redirect && <Link to={redirect.to} className="text-link">{redirect.label}</Link>}
        {stale && <p role="status">请处理阻塞后重新生成并确认预览。</p>}
        {snapshot && <LeaderboardTable snapshot={snapshot} />}
        {!!snapshot && !published && <button ref={opener} className="button primary" disabled={stale || preview.isPending}
          onClick={() => confirmed.current?.showModal()}>确认发布</button>}
      </section>
      <dialog ref={confirmed} onClose={() => opener.current?.focus()} onCancel={event => { if (publish.isPending) event.preventDefault() }} aria-labelledby="publish-title">
        <h2 id="publish-title">确认发布榜单</h2><p>发布后将锁定正式结果、报告与评分。</p><p><code>{snapshot?.id}</code></p>
        {publish.error && !stale && <Feedback error={publish.error} />}
        <div className="row-actions"><form method="dialog"><button autoFocus className="button secondary" disabled={publish.isPending}>取消</button></form>
          <button className="button primary" disabled={publish.isPending || stale} onClick={() => publish.mutate(publish.isError)}>
            {publish.error ? '核实或恢复发布' : '发布榜单'}
          </button></div>
      </dialog>
    </>
  )
}

export function LeaderboardTable({ snapshot }: { snapshot: Leaderboard }) {
  return <>
    <p><code>{snapshot.id}</code> · {snapshot.published_at ? `发布于 ${formatTime(snapshot.published_at)}（北京时间）` : '预览'}</p>
    <div className="table-scroll" tabIndex={0} role="region" aria-label="正式排名">
      <table><thead><tr><th>名次</th><th>队伍</th><th className="numeric">总分</th><th className="numeric">净收益率</th><th className="numeric">量化分</th><th className="numeric">报告分</th></tr></thead>
        <tbody>{snapshot.entries.map(item => <tr key={item.team_id}><td>{item.rank}</td><th scope="row">{item.team_name}</th>
          <td className="numeric">{item.total_score}</td><td className="numeric">{formatPercent(item.net_return)}</td>
          <td className="numeric">{item.quant_score}</td><td className="numeric">{item.report_score}</td></tr>)}</tbody></table>
    </div>
    {!!snapshot.unranked?.length && <><h2>未排名队伍</h2><ul>{snapshot.unranked.map(item =>
      <li key={item.team_id}>{item.team_name} · {item.status === 'REPORT_MISSING' ? '缺交报告' : '正式任务失败'}</li>)}</ul></>}
  </>
}

export function PublicLeaderboard() {
  const board = useQuery({
    queryKey: ['public', 'track-2', 'leaderboard'],
    queryFn: async ({ signal }) => {
      try { return await api.leaderboard(signal) }
      catch (error) {
        if (error instanceof ApiError && error.code === 'LEADERBOARD_UNPUBLISHED') return null
        throw error
      }
    },
    staleTime: 30_000,
    refetchInterval: ({ state }) => state.data === null && !state.error ? 60_000 : false,
  })
  return <>
    <header className="page-heading"><h1>正式榜单</h1></header>
    <section className="panel">
      {board.isPending && <Loading>正在读取榜单…</Loading>}
      {board.error && <Feedback error={board.error} retry={() => void board.refetch()} />}
      {board.data === null && <p className="empty">榜单尚未发布。</p>}
      {board.data && <LeaderboardTable snapshot={board.data} />}
    </section>
  </>
}
