import { useLanguage, translate } from '../i18n'
import { useMutation } from '@tanstack/react-query'
import { api } from '../api'
import type { Schema } from '../api'
import { Feedback } from '../ui'

function optionalJson<T>(data: FormData, key: string): T | undefined {
  const text = String(data.get(key) ?? '').trim()
  if (!text) return
  try { return JSON.parse(text) as T } catch { throw new Error(translate("请检查交易与评分规则的 JSON 格式。")) }
}

export function Configuration({ csrf, refresh }: { csrf: string; refresh: () => Promise<unknown> }) {
  const { t } = useLanguage()
  const configure = useMutation({
    mutationFn: (form: FormData) => {
      const field = (key: string) => String(form.get(key) ?? '').trim()
      const time = (key: string) => field(key) ? field(key) + ':00+08:00' : undefined
      return api.configure({
        validation_deadline: time('deadline')!, official_ready_at: time('ready')!,
        daily_validation_limit: Number(field('limit')), max_worker_attempts: Number(field('attempts')),
        quant_weight_bps: Math.round(Number(field('weight')) * 100),
        official_dataset_id: field('dataset') || undefined,
        official_first_date: field('first') || undefined, official_last_date: field('last') || undefined,
        report_deadline: time('report'), report_supplement_deadline: time('supplement'),
        trading_rules: optionalJson<Schema['Rules-Input']>(form, 'trading'),
        scoring_rules: optionalJson<Schema['ScoringRules-Input']>(form, 'scoring'),
      }, csrf)
    },
    onSettled: refresh,
  })
  return <form className="submission-form config-form" onSubmit={e => {
    e.preventDefault()
    if (window.confirm(t("确认启用赛事配置？生效后将锁定。"))) configure.mutate(new FormData(e.currentTarget))
  }}>
    <h2>{t("赛程与配额")}</h2><div className="fields-grid">
      <label>{t("验证截止（北京时间）")}<input type="datetime-local" name="deadline" required /></label>
      <label>{t("正式数据就绪（北京时间）")}<input type="datetime-local" name="ready" required /></label>
      <label>{t("每队每日验证上限")}<input type="number" name="limit" min="1" max="1000" defaultValue="20" required /></label>
      <label>{t("最大执行尝试次数")}<input type="number" name="attempts" min="1" max="10" defaultValue="2" required /></label>
      <label>{t("量化权重（%）")}<input type="number" name="weight" min=".01" max="99.99" step=".01" required /></label>
    </div><details><summary>{t("正式数据、报告窗口与规则版本")}</summary><div className="fields-grid">
      <label>{t("正式数据 ID")}<input name="dataset" /></label>
      <label>{t("首个交易日")}<input type="date" name="first" /></label><label>{t("最后交易日")}<input type="date" name="last" /></label>
      <label>{t("报告截止（北京时间）")}<input type="datetime-local" name="report" /></label>
      <label>{t("补交截止（北京时间）")}<input type="datetime-local" name="supplement" /></label>
      <label>{t("交易规则 JSON")}<textarea name="trading" rows={4} /></label><label>{t("评分规则 JSON")}<textarea name="scoring" rows={4} /></label>
    </div></details>
    {configure.error && <Feedback error={configure.error} />}<button className="button primary" disabled={configure.isPending}>{t("启用赛事配置")}</button>
  </form>
}
