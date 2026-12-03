import { expect, test } from '@playwright/test'

test('同一版本的多次验证和旧任务都能从历史恢复', async ({ page }) => {
  const user = { id: 'u', team_id: 't', username: 'trader', role: 'participant', captain: true, csrf_token: 'csrf' }
  const date = '2026-12-01T10:00:00Z'
  await page.addInitScript(() => {
    localStorage.setItem('agentquant.u:t.history.a', '2026-12-01T10:00:00Z')
    localStorage.setItem('agentquant.u:t.history.b', '2026-12-02T10:00:00Z')
    localStorage.setItem('agentquant.u:t.recent.s', 'a')
    localStorage.setItem('agentquant.u:t.last-run', 'c')
    localStorage.setItem('agentquant.other:t.history.private', '2026-12-03T10:00:00Z')
  })
  const requested: string[] = []
  await page.route('**/api/v1/me', r => r.fulfill({ json: user }))
  await page.route('**/api/v1/submissions', r => r.fulfill({ json: [{ id: 's', name: '迭代策略', version: 3 }] }))
  await page.route('**/api/v1/runs/*', r => {
    const id = new URL(r.request().url()).pathname.split('/').pop()!
    requested.push(id)
    return r.fulfill({ json: { id, submission_id: 's', dataset_id: 'v1', status: 'FAILED', created_at: date } })
  })
  await page.goto('/runs')
  await expect(page.locator('.history-entry a')).toHaveCount(3)
  await expect(page.locator('.history-entry a').first()).toHaveAttribute('href', '/runs/b')
  expect(requested.sort()).toEqual(['a', 'b', 'c'])
})

test('创建队伍后刷新能再次复制组队码，交接后移除队长操作', async ({ page }) => {
  let created = false
  let captain = true
  const code = 'team-'.padEnd(40, 'x')
  const identity = () => ({ id: 'u', role: 'participant', username: 'lin', csrf_token: 'csrf', captain: created && captain, team_id: created ? 't' : null })
  const team = () => ({ id: 't', name: '新研究组', members: [{ id: 'u', username: 'lin', captain }, { id: 'v', username: 'chen', captain: !captain }] })
  await page.route('**/api/v1/me', r => r.fulfill({ json: identity() }))
  await page.route('**/api/v1/teams', r => {
    expect(r.request().postDataJSON()).toEqual({ name: '新研究组' })
    created = true
    return r.fulfill({ json: { ...team(), invite_code: code } })
  })
  await page.route('**/teams/t', r => r.fulfill({ json: team() }))
  await page.route('**/teams/t/captain', r => {
    expect(r.request().postDataJSON()).toEqual({ member_id: 'v' })
    captain = false
    return r.fulfill({ json: team() })
  })
  await page.goto('/team')
  await expect(page.getByRole('button', { name: '加入队伍' })).toBeVisible()
  await page.getByLabel('队名').fill('新研究组')
  await page.getByRole('button', { name: '创建队伍' }).click()
  await expect(page.getByText(code)).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: '复制组队码' })).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '移交队长' }).click()
  await expect(page.getByRole('button', { name: '移交队长' })).toHaveCount(0)
  await expect(page.getByText(code)).toHaveCount(0)
  await expect(page.locator('.member-list li').filter({ hasText: 'chen' })).toContainText('队长')
})
