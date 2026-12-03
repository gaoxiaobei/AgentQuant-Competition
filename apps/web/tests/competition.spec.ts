import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const now = '2026-09-01T00:00:00Z'
async function session(page: Page, role: string, phase: string) {
  await page.route('**/api/v1/me', r => r.fulfill({ json: { id: 'user', role, username: 'lin', team_id: 'team', captain: true, csrf_token: 'csrf' } }))
  await page.route('**/api/v1/competitions/track-2', r => r.fulfill({ json: { phase, server_time: now, settings: null } }))
}

test('最终选择冲突后重新核对，再按最新修订提交', async ({ page }) => {
  await session(page, 'participant', 'unconfigured')
  const versions = [1, 2, 3].map(version => ({ id: 's' + version, name: '策略', version, created_at: now, source: { kind: 'baseline', baseline_id: 'cash' } }))
  await page.route('**/api/v1/submissions', r => r.fulfill({ json: versions }))
  let revision = 1
  await page.route('**/final-selection', async r => {
    if (r.request().method() === 'PUT') {
      expect(r.request().postDataJSON()).toEqual({ submission_id: 's3', revision })
      revision++
      if (revision === 2) return r.fulfill({ status: 409, json: { code: 'SELECTION_CONFLICT', message: '另一位队长已更新选择' } })
    }
    await r.fulfill({ json: { team_id: 'team', revision, submission_id: 's' + revision } })
  })
  await page.goto('/final-submission')
  await page.getByLabel('提交版本').selectOption('s3')
  const confirm = page.getByRole('button', { name: '确认最终版本' })
  await confirm.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '确认写入' }).click()
  await expect(dialog).toContainText('v2')
  await expect(dialog).toContainText('v3')
  await dialog.getByRole('button', { name: '核对最新版本' }).click()
  await dialog.getByRole('button', { name: '确认写入' }).click()
  await expect(confirm).toBeFocused()
  await expect(page.getByText('最终版本已更新。')).toBeVisible()
  expect(revision).toBe(3)
})

test('预览后报告变更阻塞发布，并可重新生成', async ({ page }) => {
  await session(page, 'organizer', 'evaluating')
  const board = { id: 'board', batch_id: 'batch', created_at: now, entries: [], unranked: [], published_at: null }
  let previews = 0
  await page.route('**/api/v1/admin/leaderboards', async r => {
    previews++
    await r.fulfill({ json: { ...board, id: 'board-' + previews } })
  })
  await page.route('**/evidence', r => r.fulfill({ json: { fingerprint: 'sha', scoring_rules: { version: 'v1' }, source_refs: ['report:v2'] } }))
  await page.route('**/publish', async r => {
    if (previews === 1) return r.fulfill({ status: 409, json: { code: 'REVIEWS_INCOMPLETE', message: '补交的报告仍待评审' } })
    await r.fulfill({ json: { ...board, published_at: now } })
  })
  await page.goto('/admin/leaderboards')
  await page.getByRole('button', { name: '生成预览' }).click()
  await page.getByRole('button', { name: '确认发布' }).click()
  await page.getByRole('button', { name: '发布榜单', exact: true }).click()
  await expect(page.getByRole('link', { name: '去分配评委' })).toBeVisible()
  await expect(page.getByRole('button', { name: '确认发布' })).toBeDisabled()
  await page.getByRole('button', { name: '重新生成预览' }).click()
  await page.getByRole('button', { name: '确认发布' }).click()
  await page.getByRole('button', { name: '发布榜单', exact: true }).click()
  await expect(page.getByRole('link', { name: '查看已发布榜单' })).toBeVisible()
})

test('附件登记后随新报告提交，评审按版本读取', async ({ page }) => {
  await session(page, 'participant', 'frozen')
  await page.route('**/freeze-receipt', r => r.fulfill({ json: { team_id: 'team' } }))
  const report = { id: 'r', title: '因子回测', body: '实验结果', created_at: now, version: 2, attachment_ids: ['att-1'] }
  let saved = false
  await page.route('**/api/v1/reports', r => {
    if (r.request().method() === 'POST') {
      expect(r.request().postDataJSON()).toEqual({ title: report.title, body: report.body, attachment_ids: report.attachment_ids })
      saved = true
      return r.fulfill({ json: report })
    }
    return r.fulfill({ json: saved ? [report] : [] })
  })
  await page.route('**/report-attachments?*', r => {
    expect(r.request().headers()['content-type']).toBe('application/octet-stream')
    expect(r.request().postData()).toBe('evidence')
    return r.fulfill({ json: { id: 'att-1', name: 'results.txt', size_bytes: 8, sha256: 'sha' } })
  })
  await page.goto('/reports')
  await page.getByLabel('标题').fill(report.title)
  await page.getByLabel('正文').fill(report.body)
  await page.locator('input[type=file]').setInputFiles({ name: 'results.txt', mimeType: 'text/plain', buffer: Buffer.from('evidence') })
  await expect(page.getByText('results.txt')).toBeVisible()
  await page.getByRole('button', { name: '提交报告' }).click()
  await expect(page.getByText('报告 v2 已保存。')).toBeVisible()
  await page.getByText(/因子回测 · v2/).click()
  await expect(page.getByRole('button', { name: '获取下载链接' })).toBeVisible()
})
