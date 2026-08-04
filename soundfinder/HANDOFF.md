# 寻声 SoundFinder —— 项目交接说明

> 给接手这个项目的开发 agent / 工程师：请先完整读完本文档再动手改代码。
> 最后更新：2026-08-04（与线上 Demo 代码同步）

## 这是什么

一个「渐进式收敛」音乐推荐 Web Demo。用户输入 1~3 首喜欢的歌 → 系统每轮推荐 6~8 首相似曲（30 秒试听）→ 用户用 ❤️/😐/⏭ 轻反馈 → 以喜欢的歌为新种子进入下一轮 → 3 轮后收敛出最终结果：口味画像 + 最终推荐（1~3 首新歌）+ 全程喜欢的歌单。

线上 Demo（部署在云机上，仅作参考）：https://peb57beb8.zhaomi.cn/

## 本地运行

```bash
# Node >= 18，无第三方依赖，不需要 npm install
npm start
# 浏览器打开 http://localhost:8321

# 回归测试与语法检查
npm test
npm run check
```

项目会自动读取同目录下 Git 忽略的 `config.local.json`。Last.fm Key 的优先级为：`createServer()` 显式选项 > `LASTFM_API_KEY` 环境变量 > `config.local.json`。当前功能不使用 Last.fm `Shared Secret`。

没有环境变量或本地 Key 时也能运行——自动降级为 iTunes 同艺人/同流派推荐（质量较差但流程完整）。
可选环境变量：`ITUNES_COUNTRY`（默认 CN）。

## Vercel 部署

- Vercel 项目根目录是本文件所在的 `soundfinder/`。
- `public/` 由 Vercel 静态托管，`/api/*` 由 `api/[...path].js` 处理。
- Preview 与 Production 都需要设置 `LASTFM_API_KEY` 环境变量。
- `.vercelignore` 会排除 `config.local.json`，本地 Key 文件不会上传到 Vercel。

## 架构（原生 Node.js，零运行依赖）

```
server.js          后端代理层（Node 原生 http，零依赖）
lib/               推荐纯逻辑与有界运行时工具
public/index.html  前端单页（原生 JS，无构建步骤）
public/ui-state.js 可测试的反馈状态与播放辅助逻辑
test/              Node.js 内置测试，无第三方测试框架
```

**数据流：**

```
浏览器 → /api/search?q=          → iTunes Search API（搜索 + 30s 试听 + 封面）
浏览器 → POST /api/recommend     → Last.fm track.getSimilar（相似曲召回，主）
         {seeds, exclude, blocked, limit} → Last.fm artist.getSimilar（相似艺人代表作，辅）
                                 → 每条候选回 iTunes 解析出可试听曲目
                                 → 去重 → 多样性重排（按种子轮转交错）→ 返回 ≤limit 首
浏览器 → POST /api/profile       → Last.fm track.getTopTags 聚合 → 细粒度风格标签（带中文映射）
         {tracks}
```

**为什么这样设计（重要，别轻易推翻）：**

1. **推荐引擎与数据源解耦**。Spotify 在 2024-11 对新应用关闭了 recommendations/audio-features 端点，不可依赖；Last.fm 也可能变。换数据源只改 server.js 里的召回函数。
2. **试听只能走 iTunes**（免费、无 key、中文曲库好）。这是版权合规底线：全曲播放不做。
3. **零构建、零依赖**是 Demo 阶段的有意选择，改完刷新生效。如果要上 React/Vue 重构，属于产品化决策，先和负责人确认。

## 推荐引擎核心机制（2026-08-04 版）

| 机制 | 位置 | 说明 |
|------|------|------|
| 相似曲召回 | `lastfmSimilar()` | track.getSimilar，主候选源，带 match 分数 |
| 相似艺人召回 | `lastfmSimilarArtists()` | artist.getSimilar → 取相似艺人代表作，补充新鲜候选（中文歌 track 级相似稀疏时尤其重要） |
| iTunes 解析 | `resolveToItunes()` | 候选回 iTunes 换试听链接；艺人和歌名必须同时匹配，优先录音室版，过滤 Live/Karaoke/Remix |
| 多样性重排 | `lib/recommendation.js` | 候选按输入种子顺序轮转交错；多种子重复召回会合并，结果不依赖网络返回顺序 |
| 饥饿回填 | `recommend()` 末尾 | 新鲜候选不足时允许复活"展示过但未表态"的歌，保证每轮不空 |
| 降级兜底 | `fallbackSimilar()` | Last.fm 整体失败时降级 iTunes 同艺人/同流派推荐 |
| 细粒度画像 | `/api/profile` + `trackTags()` | track.getTopTags 聚合，中文映射（TAG_ZH），过滤年份/艺人名/同义噪音标签 |

**前端种子策略**（index.html `nextRound()`）：每轮种子 = 最初锚点 ≤2 首 + 最近喜欢 ≤3 首（去重后 ≤6 个），保证早期口味不掉队。

## 已踩过的坑（改代码前先读）

1. **部分网络访问 Last.fm 偶发 `fetch failed`**（IPv6 出口不稳）→ `fetchJSON` 带重试（Last.fm 调用 ret=2）；整体失败有降级兜底。不要删掉这些防御。
2. **Last.fm 返回繁体中文**（如「周杰倫」「修煉愛情」），iTunes 搜索能处理部分繁简转换，但仍有候选解析失败 → 每轮凑不满 8 首属正常现象。
3. **Last.fm 会把艺人名归一**（如 The Weeknd → Abel Tesfaye），显示怪但数据正确；待做：艺人名映射美化。
4. **Last.fm 标签有噪音**：年份标签（2019）、艺人名伪标签、同义标签（kpop/k-pop）→ `/api/profile` 已做过滤和按展示名去重，新增映射改 `TAG_ZH`。
5. **iTunes 用「艺人+歌名」AND 搜索**，对不上时返回不相关结果 → 必须走 `resolveToItunes` 的匹配校验。

## 下一步路线（按优先级）

**M2 推荐质量**
- [ ] 提升繁体候选的 iTunes 解析率（可加 OpenCC 繁简转换）
- [ ] 艺人名归一映射（Abel Tesfaye → The Weeknd 这类）
- [x] 😐 无感与 ⏭ 跳过会通过 `blocked` 回传，后续召回和饥饿回填均硬排除该曲目
- [ ] 连续两轮 ❤️ 率 ≥50% 时提示提前收敛

**M3 体验**
- [ ] 结果页分享卡片（生成图片）
- [ ] localStorage 持久化会话，刷新不丢
- [ ] 收敛过程可视化

**远期**
- [ ] 用户反馈数据积累后，用音频 embedding（CLAP/Essentia）自建向量库替代 Last.fm
- [ ] 账号体系、歌单导出到 Spotify/网易云（需各自 OAuth）

完整 PRD 见 `music-recommendation-prd.md`。

## API 速查

| 端点 | 说明 |
|------|------|
| `GET /api/search?q=关键词` | iTunes 曲目数组（含 preview/artwork） |
| `POST /api/recommend` body: `{seeds:[{name,artist,artistId,genre}], exclude:["歌名\|艺人"], blocked:["歌名\|艺人"], limit:1~8}` | `exclude` 表示展示过，`blocked` 表示明确负反馈且永不回填；返回 `{engine, results}` |
| `POST /api/profile` body: `{tracks:[{name,artist}]}` | `{tags:[{tag,label,score}]}` 细粒度风格标签 |
| `GET /api/health` | `{ok, engine: "lastfm"\|"fallback"}` |

请求体上限为 64 KiB。搜索默认每 IP 每分钟 60 次，推荐与画像合计每分钟 20 次；超限返回 `429` 和 `Retry-After`。第三方请求共享最多 8 个并发槽，搜索、标签和解析缓存都有 TTL 与容量上限。
