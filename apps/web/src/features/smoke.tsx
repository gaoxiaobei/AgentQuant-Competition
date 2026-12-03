import { useLanguage } from '../i18n'
import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { FlaskConical } from 'lucide-react'
import { api, ApiError } from '../api'
import { isPending } from '../queries'
import { readLocal, validationStorageKey, writeLocal } from '../storage'
import { Feedback } from '../ui'

export function SmokeTest({ scope, id, csrf, open }: { scope: string; id: string; csrf: string; open: boolean }) {
  const { t } = useLanguage()
  const key = validationStorageKey(scope, 'smoke.' + id)
  const [runId, setRunId] = useState(() => readLocal(key))
  const [requestKey, setRequestKey] = useState(() => readLocal(key + '.request'))
  const query = useQuery({
    queryKey: ['participant', scope, 'smoke', runId],
    queryFn: ({ signal }) => api.smokeStatus(runId!, signal), enabled: !!runId,
    refetchInterval: q => !q.state.error && isPending(q.state.data) ? 2000 : false,
  })
  const start = useMutation({
    mutationFn: () => {
      const token = requestKey ?? crypto.randomUUID()
      setRequestKey(token)
      writeLocal(key + '.request', token)
      return api.smoke(id, token, csrf)
    },
    onSuccess: run => { writeLocal(key, run.id); setRunId(run.id) },
    onSettled: (_, error) => {
      if (!error || (error instanceof ApiError && error.status < 500 && error.status !== 408)) {
        writeLocal(key + '.request', null)
        setRequestKey(null)
      }
    },
  })
  const status = query.data?.status
  return <div className="grid gap-2"><button type="button" className="button secondary"
    disabled={start.isPending || (!!runId && (query.isPending || query.isError || isPending(query.data))) || (!open && !requestKey)}
    onClick={() => start.mutate()}><FlaskConical size={15} />{requestKey ? t("核实试运行请求") : t("沙箱试运行")}</button>
    {status && <p role="status">{({ QUEUED: t("等待沙箱"), RUNNING: t("沙箱运行中"), SUCCEEDED: t("试运行已通过"), FAILED: t("试运行失败") })[status]} {query.data?.error && t(query.data.error.message)}</p>}
    {start.error && <Feedback error={start.error} />}{query.error && <Feedback error={query.error} retry={() => void query.refetch()} />}
  </div>
}
