# 寻声 SoundFinder

从一首喜欢的歌出发，通过多轮试听和轻反馈，逐步收敛出更符合当前口味的新歌。

[在线体验](https://soundfinder.vercel.app) · [问题反馈](https://github.com/Alexlzhust/sound-finder/issues)

![寻声的歌曲搜索界面](.github/assets/soundfinder-search.png)

## 功能

- 通过 iTunes 搜索歌曲、展示封面并提供试听片段
- 使用 Last.fm 相似曲和相似艺人数据生成候选
- 支持“喜欢 / 无感 / 跳过”三种轻量反馈，连续三轮调整推荐
- 聚合听歌反馈生成最多 4 个风格标签和最终推荐
- Last.fm 不可用时自动降级为 iTunes 同艺人、同流派推荐
- 同时适配桌面端和移动端

## 工作方式

```text
歌曲搜索 -> iTunes Search API
相似召回 -> Last.fm API -> iTunes 试听匹配
用户反馈 -> 去重、负反馈过滤、多样性重排 -> 下一轮
最终画像 -> Last.fm 标签聚合 -> 最多 4 个风格标签
```

应用使用原生 Node.js 和浏览器 JavaScript，没有生产依赖，也不需要构建步骤。API Key 只在服务端读取，不会发送到浏览器。

## 本地运行

需要 Node.js 18 或更高版本。

```bash
git clone https://github.com/Alexlzhust/sound-finder.git
cd sound-finder
cp config.local.example.json config.local.json
# 编辑 config.local.json，填入自己的 Last.fm API Key
npm start
```

打开 [http://localhost:8321](http://localhost:8321)。没有配置 Last.fm Key 时应用仍可运行，但会使用质量较低的降级推荐。

也可以通过环境变量配置：

```bash
LASTFM_API_KEY=your_key ITUNES_COUNTRY=CN npm start
```

配置优先级为 `LASTFM_API_KEY` 环境变量，其次是本地 `config.local.json`。这两个文件均不会提交到 GitHub。

## 测试

```bash
npm test
npm run check
```

测试覆盖配置读取、推荐排序与过滤、运行时限制、HTTP API、前端状态和 Vercel 入口。GitHub Actions 会在每次推送和 Pull Request 时运行同样的检查。

## 部署到 Vercel

1. 在 Vercel 中导入此 GitHub 仓库。
2. Framework Preset 选择 `Other`，Root Directory 保持仓库根目录。
3. 为 Production 和 Preview 添加 `LASTFM_API_KEY` 环境变量。
4. 可选添加 `ITUNES_COUNTRY`，默认值为 `CN`。
5. 部署。静态页面由 `public/` 提供，`api/[...path].js` 处理服务端 API。

本地凭据、测试文件和文档不会进入 Vercel 部署包。

## 项目结构

```text
api/                 Vercel Serverless 入口
lib/                 推荐逻辑、配置与运行时工具
public/              单页前端
test/                Node.js 内置测试
server.js            本地 HTTP 服务及核心 API
vercel.json          Vercel 函数配置
```

## API

| 端点 | 用途 |
| --- | --- |
| `GET /api/health` | 服务状态与当前推荐引擎 |
| `GET /api/search?q=关键词` | 搜索可试听曲目 |
| `POST /api/recommend` | 根据种子、历史展示及负反馈生成推荐 |
| `POST /api/profile` | 根据喜欢的歌曲生成口味画像 |

推荐接口有请求频率、请求体大小、上游并发和缓存容量限制，以减少第三方 API 抖动对体验的影响。
