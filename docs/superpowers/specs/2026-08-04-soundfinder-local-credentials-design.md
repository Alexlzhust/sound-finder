# SoundFinder 本地 Last.fm 配置设计

## 目标

让本机与打包后的 SoundFinder 在不手动设置环境变量时也能启用 Last.fm，同时避免把 API Key 提交到 Git。保持原生 Node.js、零运行依赖，以及未配置 Key 时的 iTunes 降级能力。

## 方案比较

1. **Git 忽略的本地 JSON 配置（采用）**：启动时自动读取 `config.local.json`。直接运行即可使用，适合本机和打包交付，凭据不会进入版本历史。
2. **只使用环境变量**：安全且适合部署，但当前用户每次启动都要手动设置，无法满足“写进项目后直接运行”。
3. **硬编码进 `server.js`**：启动最简单，但 Key 永久进入 Git 和源码历史，后续轮换困难，不采用。

## 配置与优先级

项目新增 `config.local.example.json` 作为字段示例，并在 `.gitignore` 中忽略 `soundfinder/config.local.json`。实际本地文件使用以下结构：

```json
{
  "lastfmApiKey": "..."
}
```

运行时配置优先级为：`createServer()` 显式选项 > `LASTFM_API_KEY` 环境变量 > `config.local.json` > 空值。这样测试可注入配置，部署可覆盖本地文件，本地直接启动也无需额外命令。

## 组件与数据流

- `lib/config.js`：只负责读取、校验并解析本地配置，缺失文件返回空配置，格式错误或字段类型错误抛出带路径的明确错误。
- `server.js`：加载本地配置并按优先级解析 Last.fm Key；日志只输出推荐引擎名称，不输出 Key。
- `config.local.example.json`：可提交的无凭据模板。
- `config.local.json`：包含实际 API Key 的本地文件，由 Git 忽略；打包时需显式包含。

浏览器仍只请求本站 `/api/*`，Last.fm Key 只在 Node 服务端用于上游请求，不下发到前端。

## 测试设计

先为配置加载器增加失败测试，再实现：

- 文件缺失返回空配置。
- 有效 JSON 返回 API Key。
- 非法 JSON、非对象以及错误字段类型明确失败。
- 环境变量覆盖本地 Key，显式服务选项覆盖环境变量。
- 现有 14 项单元与接口测试全部通过。
- 真实 Last.fm 验证健康检查、相似歌曲、相似艺人、标签画像和失败回退。
- 浏览器验证桌面与 390px 手机视口的搜索、选种子、反馈、结果页、试听和控制台错误。
- 扫描 Git 与浏览器网络记录，确认 API Key 未进入提交或前端请求。

## 打包行为

源码归档需要包含 `soundfinder/config.local.json` 才能开箱使用 Last.fm。该文件含 API Key，归档只能用于受控分发；`Shared Secret` 不写入配置，也不参与当前功能。

发布包放入仓库外的 `dist/` 忽略目录，只包含运行所需的 `server.js`、`lib/`、`public/`、`package.json`、`HANDOFF.md` 和 `config.local.json`。解压后运行 `npm start` 即可启动，不需要安装第三方依赖。

## 公开部署

优先更新项目已有的 `https://peb57beb8.zhaomi.cn/`，保留朋友已经拿到的访问地址。部署后必须从公网重新验证健康接口、搜索、推荐、标签画像和浏览器主流程，不能只依赖本地结果。

当前仓库没有部署脚本、Git 远端、SSH 主机或托管平台登录会话。因此实现与打包可以独立完成；实际更新现有域名时，如果托管平台要求登录或选择项目，需要用户在浏览器中完成登录后再继续。若现有平台无法管理，不用临时隧道冒充长期上线结果，应改用用户可长期维护的 Node.js 托管服务。
