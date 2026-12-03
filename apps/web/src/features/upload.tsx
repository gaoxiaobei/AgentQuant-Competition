import { useMutation, useQueryClient } from '@tanstack/react-query'
import { UploadCloud } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { api, ApiError } from '../api'
import type { Upload } from '../api'
import type { ValidationAccess } from '../session'
import { DownloadLink } from './download-link'
import { Feedback } from '../ui'
import { CompetitionStatus, useCompetition } from './competition-status'

export default function StrategyUpload() {
  const { scope, csrf } = useOutletContext<ValidationAccess>()
  const competition = useCompetition()
  const client = useQueryClient()
  const registered = useRef<Upload | undefined>(undefined)
  const confirmation = useRef('')
  const fileInput = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const [name, setName] = useState('')
  const [issue, setIssue] = useState('')
  const [upload, setUpload] = useState<Upload>()
  const [recover, setRecover] = useState(false)
  const transfer = useMutation({
    mutationFn: async () => {
      if (!file || !csrf) throw new Error('请先选择 ZIP 文件。')
      if (!registered.current) {
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
        const sha256 = Array.from(hash, value => value.toString(16).padStart(2, '0')).join('')
        registered.current = await api.registerUpload({ size_bytes: file.size, sha256 }, csrf)
        confirmation.current = crypto.randomUUID()
      }
      let state = await api.upload(registered.current.id)
      setUpload(state)
      if (state.status === 'PENDING') {
        if (!competition.open) throw new Error('上传已截止。此登记尚未写入文件。')
        await api.putUpload(state.id, file, csrf)
        state = await api.upload(state.id)
      }
      if (state.status !== 'READY') state = await api.completeUpload(state.id, confirmation.current, csrf)
      return state
    },
    onSuccess: state => { setUpload(state); setRecover(false) },
    onError: error => {
      setRecover(true)
      if (error instanceof ApiError && error.code === 'VALIDATION_CLOSED') void competition.query.refetch()
    },
  })
  const save = useMutation({
    mutationFn: () => api.submit({ name: name.trim(), source: { kind: 'archive', upload_id: upload!.id } }, csrf),
    onSuccess: () => client.invalidateQueries({ queryKey: ['participant', scope, 'submissions'] }),
    onError: error => {
      if (error instanceof ApiError && error.code === 'VALIDATION_CLOSED') void competition.query.refetch()
    },
  })

  function pick(next?: File) {
    if (transfer.isPending || save.isPending) return
    if (next && (!next.name.toLowerCase().endsWith('.zip') || !next.size || next.size > 2 * 1024 * 1024)) {
      setIssue('请选择不超过 2 MiB 的非空 ZIP 文件。')
      return
    }
    setIssue('')
    setFile(next)
    setUpload(undefined)
    setRecover(false)
    registered.current = undefined
    transfer.reset()
    save.reset()
    if (!next && fileInput.current) fileInput.current.value = ''
  }

  return (
    <>
      <header className="page-heading"><Link to="/" className="text-link">返回策略验证</Link><h1>上传策略 ZIP</h1>
      </header>
      <CompetitionStatus competition={competition} />
      <section className="panel submission-form upload-form" onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); pick(event.dataTransfer.files[0]) }}>
        <p>压缩包最多 2 MiB，解压最多 16 MiB，最多 128 项，根目录须有 strategy.py。</p>
        <label className="drop-target" htmlFor="strategy-zip"><UploadCloud size={30} />选择或拖入 ZIP</label>
        <input ref={fileInput} id="strategy-zip" type="file" accept=".zip,application/zip" disabled={transfer.isPending || save.isPending}
          onChange={event => pick(event.target.files?.[0])} />
        {issue && <p className="feedback" role="alert">{issue}</p>}
        {file && <p>{file.name} · {file.size} 字节</p>}
        {upload && <p>已登记 <code>{upload.id}</code> · {upload.status === 'READY' ? '结构校验通过' : '等待结构校验'}<br /><code>{upload.sha256}</code></p>}
        {upload?.status === 'READY' && csrf && <DownloadLink kind="strategy" id={upload.id} csrf={csrf} />}
        {transfer.isError && <Feedback error={transfer.error} />}
        {recover && !registered.current && <p className="muted">原登记结果无法核实。再次操作会请求新登记。</p>}
        <div className="row-actions">
          <button type="button" className="button primary" disabled={!file || transfer.isPending || upload?.status === 'READY'
            || (!competition.open && !registered.current)} onClick={() => transfer.mutate()}>
            {transfer.isPending ? '正在上传与校验…' : recover ? '核实或重试上传' : '上传并校验'}
          </button>
          {file && <button type="button" className="button secondary" disabled={transfer.isPending || save.isPending} onClick={() => pick()}>
            清除本地文件
          </button>}
        </div>
        {upload?.status === 'READY' && (
          <form className="submission-form" onSubmit={event => {
            event.preventDefault()
            if (competition.open && name.trim() && !save.isPending && !save.isSuccess) save.mutate()
          }}>
            <label htmlFor="zip-name">提交名称</label>
            <input id="zip-name" value={name} onChange={event => setName(event.target.value)} maxLength={80} required />
            {save.isError && <Feedback error={save.error} />}
            {save.isError && <Link to="/" className="text-link">核对提交历史</Link>}
            <button className="button primary" disabled={!competition.open || !name.trim() || save.isPending || save.isSuccess}>保存 ZIP 版本</button>
            {save.data && <p role="status">已保存 v{save.data.version} · <Link className="text-link" to="/" state={{ selected: save.data, scope }}>前往沙箱试运行</Link></p>}
          </form>
        )}
      </section>
    </>
  )
}
