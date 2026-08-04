Alex，这是 Last.fm 的申请页，三个字段直接照抄即可：

**Application name**（如果页面上有这一项）
```
SoundFinder
```

**Application description**
```
A personal music discovery web app. Users enter songs they like, preview 30-second similar-track recommendations, and refine results over a few feedback rounds. Uses track.getSimilar and artist.getSimilar for candidate generation only; no user data is stored.
```

**Callback URL**
```
https://peb57beb8.zhaomi.cn/
```

**Application homepage**
```
https://peb57beb8.zhaomi.cn/
```

两点说明：

1. **Callback URL 随便填我们的 Demo 地址就行** —— 我们用的是服务端直连 `track.getSimilar`，不走用户 OAuth 登录，这个字段实际不会被调用，Last.fm 只是要求必填。
2. Description 用英文写通过率更稳，上面那段强调了"只做相似曲召回、不存用户数据"，符合 Last.fm 的审核偏好。

拿到 key 之后直接发给我，我会：把它配进服务环境变量 → 重启服务 → 用真实请求验证 `engine` 从 `fallback` 切换成 `lastfm`，推荐质量立刻升级。