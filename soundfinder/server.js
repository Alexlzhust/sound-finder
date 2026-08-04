// 渐进式音乐推荐 Demo —— 轻量代理层
// 职责：① 隐藏/隔离数据源 ② 合并 Last.fm 相似推荐与 iTunes 试听 ③ 静态托管前端
// 无第三方依赖，Node >= 18（内置 fetch）即可运行。
//
// 环境变量：
//   PORT             服务端口（默认 8321）
//   LASTFM_API_KEY   Last.fm API Key；设置后推荐走 track.getSimilar，未设置走 iTunes 降级推荐
//   ITUNES_COUNTRY   iTunes  storefront（默认 CN）

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 8321);
const LASTFM_KEY = process.env.LASTFM_API_KEY || '';
const COUNTRY = process.env.ITUNES_COUNTRY || 'CN';
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- 工具 ----------

function fetchJSON(url, timeoutMs = 8000, retries = 1) {
  const attempt = (left) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    return fetch(url, { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .catch((e) => {
        if (left > 0) return attempt(left - 1);
        throw e;
      })
      .finally(() => clearTimeout(timer));
  };
  return attempt(retries);
}

function mapTrack(t) {
  return {
    id: t.trackId,
    name: t.trackName,
    artist: t.artistName,
    album: t.collectionName || '',
    artwork: (t.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
    preview: t.previewUrl || '',
    genre: t.primaryGenreName || '',
    artistId: t.artistId,
  };
}

const key = (name, artist) => `${(name || '').toLowerCase().trim()}|${(artist || '').toLowerCase().trim()}`;

// ---------- iTunes ----------

async function itunesSearch(term, limit = 10) {
  const url =
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}` +
    `&media=music&entity=song&limit=${limit}&country=${COUNTRY}`;
  const j = await fetchJSON(url);
  return (j.results || []).map(mapTrack).filter((t) => t.preview);
}

const VARIANT_RE = /live|karaoke|演唱会|现场|remix|翻唱|cover/i;
const norm = (s) => (s || '').toLowerCase().replace(/[\s,，、.·'']/g, '');
const baseName = (s) => norm(s).replace(/[（(].*$/, ''); // 去掉括号后缀（Live/featuring 等）

// 把一条 "艺人 - 歌名" 候选解析成 iTunes 上可试听的具体曲目；失败返回 null
// 优先正式录音室版，过滤 Live/Karaoke/Remix 变体
async function resolveToItunes(artist, trackName) {
  const queries = [`${artist} ${trackName}`, trackName];
  for (const q of queries) {
    let hits;
    try {
      hits = await itunesSearch(q, 6);
    } catch {
      continue;
    }
    if (!hits.length) continue;
    const a = norm(artist), n = baseName(trackName);
    const match = (h) =>
      norm(h.artist).includes(a) || a.includes(norm(h.artist)) ||
      baseName(h.name) === n || baseName(h.name).includes(n) || n.includes(baseName(h.name));
    const studio = hits.filter((h) => match(h) && !VARIANT_RE.test(h.name) && !VARIANT_RE.test(h.album));
    if (studio.length) return studio[0];
    const any = hits.find(match);
    if (any) return any;
  }
  return null;
}

// ---------- Last.fm ----------

async function lastfmSimilar(artist, trackName) {
  const url =
    `https://ws.audioscrobbler.com/2.0/?method=track.getsimilar` +
    `&artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(trackName)}` +
    `&api_key=${LASTFM_KEY}&format=json&limit=12&autocorrect=1`;
  const j = await fetchJSON(url, 8000, 2);
  const sims = j?.similartracks?.track || [];
  return sims.map((s) => ({
    name: s.name,
    artist: s.artist?.name || '',
    match: Math.round(parseFloat(s.match || 0) * 100),
  }));
}

// 相似艺人召回：中文歌 track.getSimilar 覆盖稀疏时的补充候选源
async function lastfmSimilarArtists(artist) {
  const url =
    `https://ws.audioscrobbler.com/2.0/?method=artist.getsimilar` +
    `&artist=${encodeURIComponent(artist)}` +
    `&api_key=${LASTFM_KEY}&format=json&limit=6&autocorrect=1`;
  const j = await fetchJSON(url, 8000, 2);
  return (j?.similarartists?.artist || []).map((a) => a.name).filter(Boolean);
}

// ---------- 细粒度风格标签（Last.fm track.getTopTags） ----------

const tagCache = new Map();
const TAG_ZH = {
  'k-pop': 'K-Pop', kpop: 'K-Pop', 'j-pop': 'J-Pop', 'c-pop': '华语流行', mandopop: '华语流行', cantopop: '粤语流行',
  pop: '流行', synthpop: '合成器流行', synthwave: '合成器浪潮', 'synth-pop': '合成器流行',
  rnb: 'R&B', 'r&b': 'R&B', 'hip hop': '嘻哈', 'hip-hop': '嘻哈', rap: '说唱', trap: '陷阱说唱',
  rock: '摇滚', 'pop rock': '流行摇滚', 'indie rock': '独立摇滚', alternative: '另类', indie: '独立',
  electronic: '电子', dance: '舞曲', edm: 'EDM', house: 'House', techno: 'Techno',
  'drum and bass': 'Drum & Bass', 'jersey club': 'Jersey Club',
  ballad: '情歌', soul: '灵魂乐', folk: '民谣', jazz: '爵士', blues: '蓝调',
  classical: '古典', metal: '金属', punk: '朋克', country: '乡村', reggae: '雷鬼', latin: '拉丁',
  soundtrack: '影视原声', 'singer-songwriter': '唱作人', acoustic: '不插电', 'lo-fi': 'Lo-Fi',
  chinese: '华语', korean: '韩语', japanese: '日语', mandarin: '华语',
};
const TAG_JUNK = /seen live|favou?rite|my |awesome|good|best|love$|check out|owned/i;

async function trackTags(artist, trackName) {
  const ck = key(trackName, artist);
  if (tagCache.has(ck)) return tagCache.get(ck);
  let tags = [];
  try {
    const url =
      `https://ws.audioscrobbler.com/2.0/?method=track.gettoptags` +
      `&artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(trackName)}` +
      `&api_key=${LASTFM_KEY}&format=json&autocorrect=1`;
    const j = await fetchJSON(url, 8000, 2);
    tags = (j?.toptags?.tag || [])
      .map((t) => (t.name || '').toLowerCase())
      .filter((t) => t && !TAG_JUNK.test(t));
  } catch { /* 忽略，返回空 */ }
  tagCache.set(ck, tags);
  return tags;
}

// ---------- 降级推荐（无 Last.fm key 时）----------
// 策略：同艺人更多作品（主） + 同流派搜索（辅）

async function fallbackSimilar(seed) {
  const out = [];
  try {
    const sameArtist = await itunesSearch(seed.artist, 25);
    out.push(
      ...sameArtist
        .filter((t) => t.artistId === seed.artistId && key(t.name, t.artist) !== key(seed.name, seed.artist))
        .slice(0, 6)
        .map((t) => ({ ...t, reason: `同是 ${seed.artist} 的作品`, match: 70 }))
    );
  } catch { /* ignore */ }
  if (out.length < 4 && seed.genre) {
    try {
      const sameGenre = await itunesSearch(seed.genre, 12);
      out.push(
        ...sameGenre
          .filter((t) => t.artistId !== seed.artistId && t.genre === seed.genre)
          .slice(0, 6)
          .map((t) => ({ ...t, reason: `同属「${seed.genre}」流派`, match: 45 }))
      );
    } catch { /* ignore */ }
  }
  return out;
}

// ---------- 推荐主逻辑 ----------
// 输入 seeds: [{name, artist, artistId, genre}]，exclude: ["name|artist", ...]，limit: 1~8（默认 8）
// 输出去重、附推荐理由、按种子交错（多样性重排）的候选

async function recommend(seeds, exclude, limit = 8) {
  limit = Math.max(1, Math.min(8, Number(limit) || 8));
  const seen = new Set(exclude || []);
  for (const s of seeds) seen.add(key(s.name, s.artist));
  const pool = [];
  const tasks = [];

  for (const seed of seeds.slice(0, 6)) {
    const src = key(seed.name, seed.artist);
    if (LASTFM_KEY) {
      tasks.push(
        lastfmSimilar(seed.artist, seed.name)
          .then(async (sims) => {
            const resolved = await Promise.all(
              sims.slice(0, 8).map((s) => resolveToItunes(s.artist, s.name).then((t) => ({ s, t })))
            );
            for (const { s, t } of resolved) {
              if (t) pool.push({ ...t, reason: `与你喜欢的《${seed.name}》相似`, match: s.match, src });
            }
          })
          .catch((e) => console.error('[lastfm]', seed.name, e.message))
      );
      // 补充：相似艺人的代表作品，增加新鲜候选
      tasks.push(
        lastfmSimilarArtists(seed.artist)
          .then(async (artists) => {
            for (const name of artists.slice(0, 5)) {
              if (norm(name) === norm(seed.artist)) continue;
              try {
                const hits = await itunesSearch(name, 6);
                const own = hits.filter(
                  (h) => (norm(h.artist).includes(norm(name)) || norm(name).includes(norm(h.artist)))
                    && !VARIANT_RE.test(h.name) && !VARIANT_RE.test(h.album)
                );
                for (const t of own.slice(0, 2)) {
                  pool.push({ ...t, reason: `和你喜欢的 ${seed.artist} 风格相近`, match: 60, src });
                }
              } catch { /* ignore */ }
            }
          })
          .catch((e) => console.error('[lastfm-artist]', seed.artist, e.message))
      );
    } else {
      tasks.push(
        fallbackSimilar(seed)
          .then((arr) => pool.push(...arr.map((t) => ({ ...t, src }))))
          .catch(() => {})
      );
    }
  }
  await Promise.all(tasks);

  // Last.fm 全部失败（网络抖动等）时降级到 iTunes 推荐，保证每轮不空
  if (LASTFM_KEY && !pool.length) {
    console.warn('[recommend] lastfm empty, using fallback');
    await Promise.all(
      seeds.slice(0, 4).map((seed) =>
        fallbackSimilar(seed)
          .then((arr) => pool.push(...arr.map((t) => ({ ...t, src: key(seed.name, seed.artist) }))))
          .catch(() => {})
      )
    );
  }

  // 多样性重排：按来源种子分组，轮转交错选取——
  // 避免单一新种子（如刚喜欢的一首中文歌）挤占全部名额，保留各口味分支的代表
  const seedKeys = new Set(seeds.map((s) => key(s.name, s.artist)));
  const used = new Set();
  function interleave(cands, cap) {
    const bySrc = new Map();
    for (const t of cands) {
      const k = key(t.name, t.artist);
      if (used.has(k)) continue;
      if (!bySrc.has(t.src || '')) bySrc.set(t.src || '', []);
      bySrc.get(t.src || '').push(t);
    }
    const queues = [...bySrc.values()].map((q) => q.sort((a, b) => (b.match || 0) - (a.match || 0)));
    const out = [];
    while (out.length < cap) {
      let progressed = false;
      for (const q of queues) {
        while (q.length && used.has(key(q[0].name, q[0].artist))) q.shift();
        if (!q.length) continue;
        const t = q.shift();
        used.add(key(t.name, t.artist));
        out.push(t);
        progressed = true;
        if (out.length >= cap) break;
      }
      if (!progressed) break;
    }
    return out;
  }

  // 第一遍：严格排除已出现过的
  const fresh = pool.filter((t) => !seen.has(key(t.name, t.artist)));
  const uniq = interleave(fresh, limit);
  // 饥饿回填：新鲜候选不足时，允许复活已展示过的（仍排除种子本身）
  if (uniq.length < Math.min(4, limit)) {
    uniq.push(...interleave(pool.filter((t) => !seedKeys.has(key(t.name, t.artist))), limit - uniq.length));
  }
  return uniq;
}

// ---------- HTTP 服务 ----------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);

  try {
    if (u.pathname === '/api/search') {
      const q = (u.searchParams.get('q') || '').trim();
      if (!q) return sendJSON(res, 400, { error: 'missing q' });
      return sendJSON(res, 200, { results: await itunesSearch(q, 12) });
    }

    if (u.pathname === '/api/recommend' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { seeds = [], exclude = [], limit } = JSON.parse(body || '{}');
      if (!seeds.length) return sendJSON(res, 400, { error: 'missing seeds' });
      const results = await recommend(seeds, exclude, limit);
      return sendJSON(res, 200, { engine: LASTFM_KEY ? 'lastfm' : 'fallback', results });
    }

    // 细粒度口味画像：聚合 liked 曲目的 Last.fm 社区标签
    if (u.pathname === '/api/profile' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { tracks = [] } = JSON.parse(body || '{}');
      if (!tracks.length) return sendJSON(res, 400, { error: 'missing tracks' });
      if (!LASTFM_KEY) return sendJSON(res, 200, { tags: [] });
      const scores = {};
      await Promise.all(
        tracks.slice(0, 10).map((t) =>
          trackTags(t.artist, t.name).then((tags) => {
            tags.slice(0, 5).forEach((tg, i) => { scores[tg] = (scores[tg] || 0) + (5 - i); });
          })
        )
      );
      const artistNorms = new Set(tracks.map((t) => norm(t.artist)));
      const tags = [];
      const usedLabels = new Set();
      for (const [tag, score] of Object.entries(scores).sort((a, b) => b[1] - a[1])) {
        if (/^\d{2,4}s?$/.test(tag)) continue; // 过滤年份类噪音标签
        if (artistNorms.has(norm(tag))) continue; // 过滤艺人名伪标签
        const label = TAG_ZH[tag] || tag;
        if (usedLabels.has(label)) continue;   // 按展示名去重（k-pop / kpop 只留一个）
        usedLabels.add(label);
        tags.push({ tag, label, score });
        if (tags.length >= 8) break;
      }
      return sendJSON(res, 200, { tags });
    }

    if (u.pathname === '/api/health') {
      return sendJSON(res, 200, { ok: true, engine: LASTFM_KEY ? 'lastfm' : 'fallback' });
    }

    if (u.pathname.startsWith('/api/')) return sendJSON(res, 404, { error: 'not found' });

    // 静态文件
    let p = path.normalize(u.pathname === '/' ? '/index.html' : u.pathname);
    const file = path.join(PUBLIC_DIR, p);
    if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    });
  } catch (e) {
    sendJSON(res, 502, { error: String(e.message || e) });
  }
});

server.listen(PORT, () => {
  console.log(`[demo] listening on :${PORT}, engine=${LASTFM_KEY ? 'lastfm' : 'fallback'}`);
});
