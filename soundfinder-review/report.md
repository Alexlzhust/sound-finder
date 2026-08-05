# 寻声 SoundFinder 审阅报告

| 项目 | 内容 |
|---|---|
| 日期 | 2026-08-05 |
| 正式地址 | https://soundfinder.vercel.app |
| Vercel 部署 ID | dpl_9pjDrACfoAqBJQ8musXPT4wbQnZF |
| 测试地址 | http://localhost:8432 |
| 浏览器会话 | soundfinder-review |
| Last.fm 实测地址 | http://127.0.0.1:8433 |
| Last.fm 浏览器会话 | soundfinder-lastfm |
| 自动配置实测地址 | http://127.0.0.1:8435 |
| 发版浏览器会话 | soundfinder-release-desktop / soundfinder-release-mobile |
| 范围 | 核心搜索、推荐反馈、结果页、桌面/移动端 |

## 汇总

| 严重程度 | 数量 |
|---|---:|
| 高 | 2 |
| 中 | 3 |
| 低 | 0 |
| **总计** | **5** |

修复复验：**5/5 已解决**。原始描述与截图保留为回归历史。

## 问题

### ISSUE-001：选择“无感”后歌曲仍保留在喜欢列表

| 字段 | 内容 |
|---|---|
| 严重程度 | 中 |
| 类别 | 功能 / 状态一致性 |
| URL | http://127.0.0.1:8432/ |
| 复现视频 | 未生成：本机缺少 ffmpeg；已保留逐步截图 |
| 状态 | 已修复 |

**说明**

对同一首候选先点“喜欢”，再点“无感”后，“喜欢”和“无感”同时处于选中态，卡片仍按喜欢态高亮，底部仍显示“已喜欢 1 首”。这首歌会继续进入下一轮推荐种子，与三态互斥的产品定义冲突。

**复现步骤**

1. 打开应用并搜索“周杰伦 晴天”。
   ![初始页](screenshots/issue-001-step-1.png)
2. 选择搜索结果中的《晴天》，开始推荐。
   ![搜索结果](screenshots/issue-001-step-2.png)
3. 在第一张推荐卡片点击“喜欢”。
   ![推荐卡片](screenshots/issue-001-step-3.png)
4. 再点击同一卡片的“无感”，观察两个按钮同时选中且底部仍显示“已喜欢 1 首”。
   ![错误状态](screenshots/issue-001-result.png)

**代码位置**：`public/index.html:371`。`无感`处理只清除 `跳过`，没有清除 `喜欢`、卡片喜欢态及 `state.liked`。

**修复证据**：`test/ui-state.test.js` 覆盖互斥转换；浏览器复验中喜欢后切换无感得到 `liked=0`、下一轮按钮禁用且仅 `.meh` 选中。
![修复后单一无感状态](screenshots/fixed-feedback-neutral.png)

### ISSUE-002：结果页播放会持续抛出 JavaScript 异常

| 字段 | 内容 |
|---|---|
| 严重程度 | 中 |
| 类别 | 控制台 / 性能 / 功能 |
| URL | http://127.0.0.1:8432/ |
| 复现视频 | N/A；异常由浏览器错误日志确认 |
| 状态 | 已修复 |

**说明**

结果页的播放按钮复用了推荐卡片的进度条逻辑，但结果行里没有 `.prog` 元素。点击任意最终推荐后，播放器每 200ms 抛出一次 `TypeError: Cannot read properties of null (reading 'style')`，直到暂停或播放结束。试听本身仍可播放，但页面持续执行异常定时器。

**复现步骤**

1. 完成或提前结束一轮推荐，进入结果页。
2. 点击“最终推荐”或“你全程喜欢的歌”右侧的播放按钮。
3. 观察按钮进入播放态。
   ![播放态](screenshots/issue-002-result-player-error.png)
4. 浏览器错误日志持续出现：`TypeError: Cannot read properties of null (reading 'style') at index.html:238:32`。

**代码位置**：`public/index.html:236-238` 与 `public/index.html:390-397`。`togglePlay()` 无条件操作进度条，而 `trackRow()` 没有创建进度条。

**修复证据**：`setProgress(null, ratio)` 回归测试通过；结果页连续播放最终推荐和喜欢歌曲后，浏览器错误与控制台消息均为空。
![修复后结果页播放](screenshots/fixed-result-playback.png)

### ISSUE-003：饥饿回填会重新推荐已明确跳过或无感的歌曲

| 字段 | 内容 |
|---|---|
| 严重程度 | 中 |
| 类别 | 推荐逻辑 / 功能 |
| URL | POST /api/recommend |
| 复现视频 | N/A；由接口级复现确认 |
| 状态 | 已修复 |

**说明**

前端只把所有展示过的歌曲统一放进 `exclude`，没有把“未表态”“无感”“跳过”分别传给服务端。服务端在新候选不足时完全忽略 `exclude` 做回填，所以无法兑现注释中“只复活展示过但未表态歌曲”的语义，用户明确否定过的歌也会再次出现。

**接口复现**

以《晴天》为种子第一次取得 6 首结果，再把这 6 首全部放入 `exclude` 调用相同接口；第二次返回的仍是完全相同的 6 首，重复率 100%。

**代码位置**：`server.js:279-285`。回填过滤条件只排除了种子，没有继续排除负反馈曲目；对应的前端请求在 `public/index.html:309-313` 也没有反馈分类字段。

**修复证据**：`test/recommendation.test.js` 证明 blocked 曲目不会参与回填；浏览器网络记录确认第二轮请求携带 `blocked:["七里香|周杰伦","搁浅|周杰伦"]`，返回候选不包含两首歌曲。

### ISSUE-004：iTunes 解析条件会把错误歌曲当成目标歌曲

| 字段 | 内容 |
|---|---|
| 严重程度 | 高 |
| 类别 | 推荐正确性 |
| URL | 内部 `resolveToItunes()` |
| 复现视频 | N/A；静态逻辑缺陷 |
| 状态 | 已修复 |

**说明**

候选解析使用“艺人匹配 **或** 歌名匹配”。因此目标歌在当前地区不可用、但搜索结果里存在该艺人的其他歌曲时，会直接返回错误歌曲；同名但艺人不同的歌曲也可能误命中。错误结果随后会继承原候选的相似度与推荐理由，用户很难发现数据已经串歌。

**代码位置**：`server.js:80-87`。这里应分别计算艺人兼容度和歌名兼容度，并要求二者同时达到阈值；弱匹配只能作为低置信度兜底并明确标记。

**修复证据**：`test/recommendation.test.js` 同时覆盖正确匹配、同艺人错歌、同歌名错艺人、空字段和版本后缀；只有艺人与歌名同时兼容才返回真。

### ISSUE-005：公开接口缺少资源上限，容易耗尽内存和第三方额度

| 字段 | 内容 |
|---|---|
| 严重程度 | 高（公开部署时） |
| 类别 | 稳定性 / 安全 / 性能 |
| URL | `/api/search`、`/api/recommend`、`/api/profile` |
| 复现视频 | N/A；服务端边界审计 |
| 状态 | 已修复 |

**说明**

POST 请求体会无限累积到字符串后再解析；接口没有速率限制、并发限制或响应缓存。`tagCache` 也是无 TTL、无容量上限的全局 `Map`，攻击者持续提交不同歌曲即可同时放大 Last.fm/iTunes 请求并永久增长进程内存。相似艺人补召回还会对每个种子串行请求最多 5 次 iTunes，最坏延迟可达数十秒。

**代码位置**：`server.js:21-37`、`server.js:120-150`、`server.js:192-235`、`server.js:309-332`。

建议在公开部署前增加：64KB 左右请求体上限、字段长度/类型校验、IP 速率限制、全局上游并发池、TTL/LRU 缓存，以及整条推荐请求的总超时。

**修复证据**：`test/runtime.test.js` 与 `test/server.test.js` 覆盖 TTL/LRU、最大并发、64 KiB 请求体、400、413、429 和 `Retry-After`；生产配置还增加 30 秒推荐截止时间与有界客户端计数。

## 已验证通过

- `npm test`：14 项自动化测试通过，0 失败。
- `npm run check` 与前端内联脚本语法检查通过。
- 无 Last.fm Key 的 iTunes 降级模式完成“搜索 -> 选种子 -> 推荐 -> 反馈 -> 第二轮 -> 结果 -> 试听”主流程。
- 使用真实 Last.fm API Key 联调后，`/api/health` 返回 `engine: "lastfm"`；`track.getSimilar`、`artist.getSimilar`、iTunes 曲目解析和 `/api/profile` 标签画像均返回有效数据。
- 使用无效 Last.fm Key 触发真实 HTTP 403 后，推荐接口自动降级到 iTunes，并正常返回 4 首候选。
- Last.fm 页面流程完成“搜索 -> 选种子 -> 推荐 -> 喜欢 -> 结果 -> 口味画像 -> 最终推荐”，浏览器错误与控制台消息均为空。
- 浏览器只请求本站 API、iTunes 图片和试听资源；Last.fm API Key 未出现在浏览器请求、项目文件或 Git 记录中。
- 390px 手机视口无横向溢出，6 张卡片均为 358px，每张卡最多一个反馈选中态。
- 桌面端与移动端浏览器错误日志为空。

## 自动配置与发版复验

- 未设置 `LASTFM_API_KEY` 环境变量时，服务从 Git 忽略的 `config.local.json` 自动加载 Key，启动日志与 `/api/health` 均报告 `engine=lastfm`。
- `npm test`：19 项测试通过，0 失败；`npm run check` 覆盖 `lib/config.js` 后通过。
- 真实接口取得 12 条可试听搜索结果、8 条推荐（2 条曲目相似召回、6 条相似艺人召回）和 4 个口味标签。
- 使用无效 Last.fm Key 触发真实 HTTP 403 后，接口自动降级并返回 4 条 iTunes 候选。
- 桌面端完成两轮流程，验证播放暂停、喜欢/无感/跳过互斥切换、负反馈不回流、口味画像、最终推荐及结果页试听；浏览器错误与控制台消息为空。
  ![桌面端最终结果](screenshots/release-lastfm-desktop-result.png)
- 390px 手机端以中文歌曲为种子完成推荐和结果流程，7 张卡片宽度均为 358px，无横向溢出、按钮文字裁切或内容重叠。
  ![手机端推荐](screenshots/release-lastfm-mobile-round1.png)
  ![手机端最终结果](screenshots/release-lastfm-mobile-result.png)
- `config.local.json` 已被 Git 忽略；Git 追踪文件与浏览器请求记录中均未出现 Last.fm API Key。
- 浏览器自动请求的 `/favicon.ico` 返回 404；不影响核心功能，作为低风险发布备注保留。
- 发布包 `dist/soundfinder-0.2.0-lastfm.zip` 包含本地运行文件和 Vercel 部署适配器，不包含 API Key；从独立解压目录注入 `LASTFM_API_KEY` 启动后，健康检查为 Last.fm，搜索返回 12 条。
- 发布包 SHA-256：`ddd89eeaea5705ae670a0a3ae8b352595b35a600db9c82b97ec4112804891659`。

## Vercel 正式上线复验

- 正式地址：<https://soundfinder.vercel.app>；部署状态为 `READY`，并已绑定生产别名。
- 修复 Vercel 自动识别根 `server.js` 后的导出契约问题；新增回归测试证明默认导出可直接作为请求处理函数，同时保留本地 `createHandler` 和 `createServer` 接口。
- `npm test`：24 项自动化测试通过，0 失败；`npm run check` 通过。
- 线上 `/`、`/ui-state.js`、`/api/health`、`/api/search`、`/api/recommend` 和 `/api/profile` 均成功响应；健康检查返回 `engine: "lastfm"`，推荐接口返回 Last.fm 引擎结果。
- 桌面端完成“搜索 -> 选择种子 -> 推荐 -> 试听”流程；浏览器控制台无错误，推荐请求返回 200，试听资源返回 206。
- 390px 手机端完成相同流程，首屏与推荐列表无横向溢出、文字裁切或控件重叠。
- Git 追踪文件和发布包均未包含 Last.fm API Key；Key 仅保存在本地忽略文件和 Vercel Sensitive 环境变量中。
- 自动请求的 `/favicon.ico` 仍返回 404，不影响核心功能。

## 偏爱风格上限复验

- `/api/profile` 保留现有累计得分排序、噪音过滤和展示名去重规则，最多返回 4 个风格标签。
- 最终页在渲染边界再次截取前 4 个标签，避免未来接口变更导致标签数量重新失控。
- `npm test`：26 项自动化测试通过，0 失败；`npm run check` 通过。
- 正式部署 `dpl_9pjDrACfoAqBJQ8musXPT4wbQnZF` 状态为 `READY`，并已绑定 <https://soundfinder.vercel.app>。
- 真实 Last.fm 画像请求返回 4 个最高分标签；线上健康检查返回 `engine: "lastfm"`。
- 桌面端完成“搜索 -> 选择种子 -> 推荐 -> 喜欢 -> 结果”，最终页 `.ptag` 数量为 4，浏览器控制台无错误。
- 390px 手机端完成相同流程，最终页 `.ptag` 数量为 4，页面 `scrollWidth` 为 390px，无横向溢出或标签重叠，浏览器控制台无错误。
- 发布包完整性检查无错误，且未包含 Last.fm API Key；SHA-256 已更新为上述校验值。

## 后续建议

1. 建立中英文固定推荐评测集，持续统计解析准确率、可试听率、重复率、艺人多样性和 P95 延迟。
2. 增加 localStorage 会话持久化和连续两轮高喜欢率的提前收敛提示。
3. 让搜索结果卡片支持键盘聚焦与 Enter/Space 选择，补齐动态状态的 ARIA 提示。
