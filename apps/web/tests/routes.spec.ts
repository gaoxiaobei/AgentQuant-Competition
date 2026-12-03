import { expect, test } from '@playwright/test'

const date = '2026-10-10T00:00:00Z'
const report = { id: 'report', title: '因子研究', team_id: 'team', attachment_ids: [], version: 2, body: '分组回测与交易成本', created_at: date }
const assignment = { id: 'review', reviewer_id: 'user', report, rubric_version: 'v2', review: null }
const groups = {
  anonymous: { '/login': '账号登录', '/register': '邀请码注册', '/competition': '赛事总览', '/leaderboard': '正式榜单' },
  participant: { '/data': '数据与工具', '/team': '我的队伍', '/reports': '我的报告', '/submissions/upload': '上传策略 ZIP', '/final-submission': '最终提交与回执' },
  organizer: { '/admin/competition': '赛事配置与冻结', '/admin/official-runs': '正式批次', '/admin/official-runs/batch': '正式批次详情', '/admin/reports': '报告与评委分配', '/admin/leaderboards': '榜单预览与发布', '/admin/operations': '运行监控' },
  reviewer: { '/reviews': '我的评审', '/reviews/review': '报告评分' },
}
for (const [role, pages] of Object.entries(groups)) {
  test(role + ' 页面布局与读取', async ({ page }, info) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/v1/**', async r => {
      const path = new URL(r.request().url()).pathname.slice(7)
      if (role === 'anonymous' && path === '/me') return r.fulfill({ status: 401, json: { code: 'LOGIN_REQUIRED' } })
      const records: Record<string, unknown> = {
        '/me': { role, id: 'user', username: 'lin', team_id: 'team', captain: true, csrf_token: 'test' },
        '/teams/team': { id: 'team', name: '因子研究组', members: [{ id: 'user', username: 'lin', captain: true }] },
        '/competitions/track-2': { phase: 'unconfigured', server_time: date, settings: null, rules_version: 'rules-v2' },
        '/competitions/track-2/datasets': [{ id: 'validation-v2', name: '公开验证数据' }],
        '/catalog': { datasets: [], baselines: [{ id: 'cash', name: '维持空仓' }] },
        '/submissions': [], '/reports': [report], '/admin/reports': [report],
        '/reviews/assignments': [assignment],
        '/admin/audit-events': [],
        '/admin/operations': { workers: [], database_volume: { available_bytes: 1 }, queued: 0, running: 0, succeeded: 10, failed: 0, late_data_batches: 0 },
        '/admin/official-runs/batch': { id: 'batch', dataset_id: 'official', dataset_sha256: 'd'.repeat(64), runs: [] },
      }
      if (path.endsWith('/leaderboard')) return r.fulfill({ status: 404, json: { code: 'LEADERBOARD_UNPUBLISHED' } })
      if (path.endsWith('/final-selection')) return r.fulfill({ status: 404, json: { code: 'SELECTION_NOT_FOUND' } })
      if (!(path in records)) throw Error('Unexpected request ' + path)
      await r.fulfill({ json: records[path] })
    })
    for (const [path, heading] of Object.entries(pages)) {
      await page.goto(path)
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
      await expect(page.getByText(/正在读取|正在打开/)).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true)
      await page.screenshot({ path: info.outputPath(path.slice(1).replaceAll('/', '-') + '.png') })
    }
    expect(errors).toEqual([])
  })
}
