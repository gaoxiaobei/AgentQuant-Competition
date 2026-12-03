# AgentQuant 比赛前端

React、TypeScript、Vite 和 React Router 驱动比赛工作台。Tailwind CSS 通过 PostCSS 编译，数据集与内置策略选择器使用 Radix Select，图标使用 Lucide，TanStack Query 管理远程状态，成功的验证结果按需加载 ECharts。

## 本地运行

从仓库根目录运行下列命令。Vite 默认把同源的 `/api` 转发到 `127.0.0.1:8000`。验证任务需要配套 worker，启动方式见[项目说明](../../README.md)。

```sh
npm ci --prefix apps/web
npm --prefix apps/web run dev
```

通过环境变量 `AGENTQUANT_API_URL` 指定其他本地 API 地址。构建命令为 `npm --prefix apps/web run build`。

## 工作区

| 文件 | 职责 |
| --- | --- |
| `src/layout.tsx`、`src/main.tsx` | 公共导航、移动端抽屉、权限路由与页面入口 |
| `src/ui-tokens.css`、`src/styles.css` | 深浅主题、Tailwind 与响应式布局。主题入口是 HTML 根元素的 `data-theme` |
| `src/api.ts`、`src/api.generated.ts` | HTTP 传输与 OpenAPI 类型；契约更新后运行 `npm --prefix apps/web run generate:api` |
| `src/session.ts`、`src/queries.ts` | 身份切换、按队伍隔离的查询、轮询与缓存失效 |
| `src/features/` | 工作台、结果、赛程、数据、队伍、ZIP、最终选择、报告、评审与组织者页面 |

顶栏可选浅色、深色或跟随系统，也可切换简体中文、繁體中文、English。默认深色和简体中文，浏览器在本地保存选择。回放控件、图例和 Trace 下载提示随界面语言切换。赛程统一使用北京时间。语言资源位于 `src/locales/`。

「数据与工具」提供选手文档、SDK 和可复现的策略 ZIP 与 Trace。策略 ZIP 与 Trace 直接引用仓库的 `entrants/`。部署需从 `dist` 提供静态文件，包括 `/resources/` 和 `/agentquant.svg`，再对前端路由回退到 `index.html`。

## 与后端的约定

- 匿名工作台使用公共样例目录。组队账号读取该队可见的版本目录。目录项只有名称和 ID，训练集和验证集的运行资格由创建任务接口判定。日上限来自赛程配置，额度耗尽由服务端 429 确认。
- 验证请求保存幂等键。ZIP 登记 ID 和确认键保存在当前浏览器的账号与队伍作用域，重新打开页面可查询登记并继续。PENDING 仍需选择原文件，UPLOADED 可直接确认，READY 可保存版本。
- 队长用修订号确认最终选择。ZIP 版本需要通过服务端对当前沙箱环境的检查。任务页的指标、净值、成交各自读取并重试，成交页码使用服务端总数。
- 报告附件先上传原始字节，发布报告时关联返回的 ID。已提交评分按分配的报告版本锁定；榜单看最新报告与正式尝试。榜单按已知版本查询发布结果，正式数据纠正通过新批次追溯旧版。
- 已知正式批次可直接打开；恢复入口需明确确认，符合条件时会创建批次。评委分配使用评委 ID。榜单预览刷新后可重新生成。当前契约未提供批次列表、评委目录、剩余额度或跨设备验证历史列表。

## 验证

```sh
cd apps/web
npx playwright install chromium
npm test
```

也可设置 `CHROME_BIN` 指向本机 Chrome。测试在 1440×960 和 390×844 运行，检查角色页面、选版与结果返回、单区失败、上传恢复、修订冲突、跨截止确认、报告附件及发榜阻塞。截图在 `test-results/`。

对已启动的本地演示实例可运行 `node scripts/check-live.mjs http://127.0.0.1:5173`。该脚本会保存一个内置策略并创建一次验证，请对测试数据库运行。
