import { useMutation } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { api } from '../api'
import { formatTime } from '../format'
import { Feedback } from '../ui'

export function DownloadLink({ kind, id, csrf }: { kind: 'dataset' | 'strategy' | 'report_attachment'; id: string; csrf: string }) {
  const link = useMutation({ mutationFn: () => api.downloadLink({ kind, id }, csrf), gcTime: 0 })
  return <div className="grid justify-items-start gap-2">
    <button type="button" className="button" disabled={link.isPending} onClick={() => link.mutate()}><Download size={14} />{link.data ? '更新下载链接' : '获取下载链接'}</button>
    {link.data && <a className="text-link" href={link.data.path} download>下载文件 · {formatTime(link.data.expires_at)} 前有效</a>}
    {link.error && <Feedback error={link.error} />}
  </div>
}
