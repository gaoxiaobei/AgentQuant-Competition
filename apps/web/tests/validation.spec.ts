import { expect, test } from '@playwright/test'

const identity = { id: 'user', username: 'lin', role: 'participant', team_id: 'team', captain: true, csrf_token: 'test-csrf' }
const versions = Array.from({ length: 8 }, (_, i) => ({
  id: 'sub-' + i, name: '因子排序', created_at: '2026-10-10T12:00:00Z', version: 8 - i,
  source: { kind: 'baseline', baseline_id: 'factor-rank' },
}))
const dataset = { name: '因子验证集', id: 'validation-v2' }
const run = { id: 'run-1', status: 'SUCCEEDED', submission_id: 'sub-1', dataset_id: dataset.id, rules_version: 'rules-v2', created_at: versions[0].created_at }

test('选版、验证、分区重试与返回工作台', async ({ page }, info) => {
  let failed = true
  let starts = 0
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname.slice(7)
    let body: unknown
    switch (path) {
      case '/me': body = identity; break
      case '/catalog': body = { baselines: [{ id: 'factor-rank', name: '因子排序' }], datasets: [] }; break
      case '/competitions/track-2/datasets': body = [dataset]; break
      case '/competitions/track-2': body = { phase: 'unconfigured', settings: null, rules_version: 'rules-v2', server_time: versions[0].created_at }; break
      case '/submissions': body = versions.slice(Number(url.searchParams.get('offset')), Number(url.searchParams.get('offset')) + Number(url.searchParams.get('limit') ?? 100)); break
      case '/runs':
        expect(route.request().postDataJSON()).toEqual({ submission_id: 'sub-1', dataset_id: dataset.id })
        expect(route.request().headers()['idempotency-key']).toBeTruthy()
        expect(route.request().headers()['x-csrf-token']).toBe(identity.csrf_token)
        starts++
        body = run
        break
      case '/runs/run-1': body = run; break
      case '/runs/run-1/metrics': body = { net_return: '0.125', max_drawdown: '0.041', initial_cash: '100000', final_equity: '112500', total_fees: '15' }; break
      case '/runs/run-1/equity': body = Array.from({ length: 12 }, (_, i) => ({ trading_date: '2026-10-' + String(i + 1).padStart(2, '0'), equity: 100000 + i * 1100 })); break
      case '/runs/run-1/trades':
        if (failed) return route.fulfill({ status: 403, json: { message: '成交读取失败' } })
        body = { total: 0, items: [], offset: 0, limit: 25 }; break
      default: throw new Error('Unexpected API ' + path)
    }
    await route.fulfill({ json: body })
  })
  await page.goto('/')
  await page.getByRole('radio', { name: '选择 因子排序 v7' }).focus()
  await page.keyboard.press('Space')
  await expect(page.getByRole('radio', { name: '选择 因子排序 v7' })).toBeChecked()
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.locator('.current-version')).toContainText('v7')
  await page.getByRole('button', { name: '上一页' }).click()
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(page.locator('#start-validation')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.screenshot({ path: info.outputPath('workspace.png') })
  await page.locator('#start-validation').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '验证结果' })).toBeVisible()
  await expect(page.getByText('+12.5%', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('成交读取失败')).toBeVisible()
  failed = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('本次验证无成交。')).toBeVisible()
  await expect(page.locator('.equity-chart canvas')).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: info.outputPath('result.png') })
  await page.getByRole('link', { name: '返回策略验证' }).click()
  await expect(page.locator('#start-validation')).toBeFocused()
  await expect(page.getByRole('radio', { name: '选择 因子排序 v7' })).toBeChecked()
  expect(starts).toBe(1)
})
