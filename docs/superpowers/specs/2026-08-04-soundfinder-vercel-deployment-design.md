# SoundFinder Vercel 部署设计

## 目标

将已经完成本地配置、推荐逻辑修复和全面测试的 SoundFinder 部署到 Vercel，获得朋友可长期访问的 HTTPS 地址。保留现有 `npm start` 本地运行方式和零运行依赖。

## 方案选择

1. **Vercel Serverless（采用）**：静态前端由 CDN 托管，`/api/*` 进入一个复用现有后端逻辑的 Node.js Function。需要少量适配，但无需常驻服务器。
2. **Render / Railway 常驻 Node 服务**：几乎无需改代码，但免费实例可能休眠，首次访问等待更明显。
3. **公网隧道**：无需平台账号，但依赖本机持续开机，不满足长期上线目标。

## 架构

`server.js` 新增 `createHandler(options)`，为一组请求复用同一个 runtime、缓存、限流器和并发池。现有 `createServer(options)` 改为基于该 handler 创建 Node HTTP 服务，因此本地行为不变。

`api/[...path].js` 导出 `createHandler()` 的返回值，承接 Vercel 上的 `/api/search`、`/api/recommend`、`/api/profile` 和 `/api/health`。`public/` 由 Vercel 作为静态资源目录直接发布。

项目增加 `vercel.json`，为 API Function 设置足够覆盖现有 30 秒推荐截止时间的执行时限；增加 `.vercelignore`，明确排除本地 Key、测试素材和非运行文档。

## 配置

本地继续读取 Git 忽略的 `config.local.json`。Vercel 的 Preview 与 Production 环境通过平台环境变量设置 `LASTFM_API_KEY`，不上传 `config.local.json`。`Shared Secret` 仍不使用。

## 测试

- 先增加失败测试，要求 Serverless 入口存在并导出请求处理函数。
- 验证 `createHandler()` 通过临时 HTTP 服务正确处理 `/api/health`，且导入模块不会启动监听端口。
- 运行全部单元测试和语法检查。
- 使用 Vercel Preview 验证健康检查、搜索、推荐、画像、静态页面与浏览器主流程。
- Production 部署后在桌面和 390px 手机视口重复验收，检查控制台、网络错误和 API Key 暴露。

## 发布流程

在 `soundfinder/` 目录使用 Vercel CLI 登录并创建项目，分别设置 Preview 与 Production 的 `LASTFM_API_KEY`。先部署 Preview 并通过验收，再部署 Production。最终把生产 URL、部署时间和验收结果写入审阅报告。
