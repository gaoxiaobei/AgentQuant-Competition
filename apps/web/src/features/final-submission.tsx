import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { api, ApiError } from '../api'
import type { Submission } from '../api'
import { formatTime } from '../format'
import { runQuery, smokeQuery, submissionsQuery } from '../queries'
import type { ValidationAccess } from '../session'
import { readLocal, validationStorageKey } from '../storage'
import { Feedback, Loading } from '../ui'
import { CompetitionStatus, useCompetition } from './competition-status'
import { versionLabel } from './workspace'

export default function FinalSubmission() {
  const { scope, csrf, captain } = useOutletContext<ValidationAccess>()
  const competition = useCompetition()
  const client = useQueryClient()
  const key = ['participant', scope, 'final-selection']
  const selection = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      try { return await api.selection(signal) }
      catch (error) {
        if (error instanceof ApiError && error.code === 'SELECTION_NOT_FOUND') return null
        throw error
      }
    },
  })
  const submissions = useQuery(submissionsQuery(scope))
  const [candidateId, setCandidate] = useState('')
  const candidate = submissions.data?.find(item => item.id === candidateId)
  const smoke = useQuery(smokeQuery(scope, candidate?.source.kind === 'archive' ? candidate.id : undefined))
  const current = submissions.data?.find(item => item.id === selection.data?.submission_id)
  const phase = competition.state?.phase
  const cutoff = !!phase && phase !== 'validation' && phase !== 'unconfigured'
  const receipt = useQuery({
    queryKey: ['participant', scope, 'freeze-receipt', phase],
    enabled: cutoff,
    queryFn: async ({ signal }) => {
      try { return await api.receipt(signal) }
      catch (error) {
        if (error instanceof ApiError && error.code === 'FREEZE_RECEIPT_NOT_FOUND') return null
        throw error
      }
    },
  })
  const recent = candidate && readLocal(validationStorageKey(scope, `recent.${candidate.id}`))
  const run = useQuery({ ...runQuery(scope, recent || ''), enabled: !!recent })
  const success = run.data?.status === 'SUCCEEDED' && run.data.submission_id === candidateId ? run.data : undefined
  const dialog = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const [acknowledgedRevision, acknowledge] = useState<number>()
  const revision = selection.data?.revision ?? 0
  const save = useMutation({
    mutationFn: (confirmedRevision: number) => api.choose({ submission_id: candidateId, revision: confirmedRevision }, csrf!),
    onSuccess: (value) => {
      client.setQueryData(key, value)
      dialog.current?.close()
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === 'VALIDATION_CLOSED') {
        await competition.query.refetch()
      } else {
        await selection.refetch()
      }
    },
  })
  const ready = candidate?.source.kind === 'baseline' || smoke.data?.passed
  const canConfirm = competition.open && captain && csrf && candidate && ready
    && selection.isSuccess && !selection.isFetching && !save.isPending
  const changed = acknowledgedRevision !== undefined && acknowledgedRevision !== revision

  return (
    <>
      <header className="page-heading">
        <Link to="/" className="text-link">返回策略验证</Link>
        <h1>最终提交与回执</h1>
        <CompetitionStatus competition={competition} />
      </header>
      <section className="panel">
        <h2>当前生效版本</h2>
        {selection.isPending && <Loading>正在读取最终选择…</Loading>}
        {selection.isError && <Feedback error={selection.error} retry={() => void selection.refetch()} />}
        {selection.isSuccess && <p><Version item={current} fallback={selection.data?.submission_id} />{selection.data && <> · 修订 {revision}</>}</p>}
        {save.isSuccess && <p className="success-message" role="status">最终版本已更新。</p>}
      </section>
      <section className="panel final-panel">
        <h2>待确认版本</h2>
        {!captain && <p className="muted">由队长确认最终版本。</p>}
        {submissions.isError && <Feedback error={submissions.error} retry={() => void submissions.refetch()} />}
        <label htmlFor="final-candidate">提交版本</label>
        <select id="final-candidate" value={candidateId} onChange={event => { setCandidate(event.target.value); save.reset() }} disabled={!captain || !competition.open}>
          <option value="">选择版本</option>
          {submissions.data?.map(item => <option key={item.id} value={item.id}>
            {item.name} · {versionLabel(item)}{item.source.kind === 'archive' ? ' · ZIP' : ''}
          </option>)}
        </select>
        {candidate?.source.kind === 'archive' && !smoke.data?.passed && <p className="muted">
          ZIP 通过当前环境的沙箱试运行后可以确认。 <Link to="/">前往策略验证</Link>
        </p>}
        {smoke.error && <Feedback error={smoke.error} retry={() => void smoke.refetch()} />}
        {candidate && <p className="muted">{success ? `已验证 · 数据 ${success.dataset_id} · 规则 ${success.rules_version}` : '成功验证记录暂不可核实。'}</p>}
        <button ref={opener} type="button" className="button primary" aria-disabled={!canConfirm}
          onClick={() => {
            if (!canConfirm) return
            save.reset()
            acknowledge(revision)
            dialog.current?.showModal()
          }}>确认最终版本</button>
      </section>
      {cutoff && (
        <section className="panel final-panel">
          <h2>冻结回执</h2>
          {receipt.isPending && <Loading>正在读取回执…</Loading>}
          {receipt.isError && <Feedback error={receipt.error} retry={() => void receipt.refetch()} />}
          {receipt.data === null && <p className="empty">{phase === 'awaiting_freeze' ? '等待冻结' : '本队无冻结记录'}</p>}
          {receipt.data && <dl className="metadata">
            <div><dt>冻结版本</dt><dd><Version item={submissions.data?.find(item => item.id === receipt.data?.submission_id)} fallback={receipt.data.submission_id} /></dd></div>
            <div><dt>提交 ID</dt><dd><code>{receipt.data.submission_id}</code></dd></div>
            <div><dt>规则版本</dt><dd><code>{receipt.data.rules_version}</code></dd></div>
            <div><dt>冻结时间（北京时间）</dt><dd>{formatTime(receipt.data.frozen_at)}</dd></div>
          </dl>}
        </section>
      )}
      <dialog ref={dialog} aria-labelledby="confirm-final-title" onClose={() => opener.current?.focus()}
        onCancel={event => { if (save.isPending) event.preventDefault() }}>
        <h2 id="confirm-final-title">确认最终版本</h2>
        <p><Version item={current} fallback={selection.data?.submission_id} /> → <Version item={candidate} /></p>
        {competition.state?.settings && <p>截止 {formatTime(competition.state.settings.validation_deadline)}（北京时间）</p>}
        {!competition.open && <p role="status">当前阶段无法更改最终版本。</p>}
        {save.isError && <Feedback error={save.error} />}
        {changed && <p role="status">生效版本已更新。请核对后重新确认。</p>}
        <div className="row-actions">
          <form method="dialog"><button autoFocus className="button secondary" disabled={save.isPending}>取消</button></form>
          <button type="button" className="button primary" aria-disabled={!canConfirm}
            onClick={() => {
              if (!canConfirm) return
              if (changed) { acknowledge(revision); save.reset(); return }
              save.mutate(acknowledgedRevision ?? revision)
            }}>{save.isPending ? '正在确认…' : changed ? '核对最新版本' : '确认写入'}</button>
        </div>
      </dialog>
    </>
  )
}

function Version({ item, fallback }: { item?: Submission; fallback?: string }) {
  if (item) return <strong>{item.name} · {versionLabel(item)}</strong>
  return fallback ? <code>{fallback}</code> : <>尚未选择</>
}
