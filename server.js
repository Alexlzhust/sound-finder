// 渐进式音乐推荐 Demo —— 轻量代理层
// 职责：① 隐藏/隔离数据源 ② 合并 Last.fm 相似推荐与 iTunes 试听 ③ 静态托管前端
// 无第三方依赖，Node >= 18（内置 fetch）即可运行。
//
// 环境变量：
//   PORT             服务端口（默认 8321）
//   LASTFM_API_KEY   Last.fm API Key；优先于 config.local.json
//   ITUNES_COUNTRY   iTunes  storefront（默认 CN）

const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadLastfmKey } = require('./lib/config');
const {
  baseTrackName,
  isTrackMatch,
  normalize,
  selectCandidates,
  trackKey,
} = require('./lib/recommendation');
const {
  AppError,
  BoundedCache,
  FixedWindowLimiter,
  Semaphore,
  readJsonBody,
} = require('./lib/runtime');

const PORT = Number(process.env.PORT || 8321);
const ENV_LASTFM_KEY = loadLastfmKey({
  environment: process.env.LASTFM_API_KEY,
  filePath: path.join(__dirname, 'config.local.json'),
});
const ENV_COUNTRY = process.env.ITUNES_COUNTRY || 'CN';
const PUBLIC_DIR = path.join(__dirname, 'public');
const BODY_LIMIT = 64 * 1024;
const PROFILE_TAG_LIMIT = 4;
const MIN_ROUND_CANDIDATES = 6;

function createRuntime(options = {}) {
  const rateLimits = options.rateLimits || {};
  return {
    country: options.country || ENV_COUNTRY,
    lastfmKey: options.lastfmKey ?? ENV_LASTFM_KEY,
    fetchImpl: options.fetchImpl || globalThis.fetch,
    upstream: new Semaphore(options.upstreamConcurrency || 8),
    searchCache: new BoundedCache({ max: 500, ttlMs: 5 * 60 * 1000 }),
    tagCache: new BoundedCache({ max: 1000, ttlMs: 24 * 60 * 60 * 1000 }),
    resolveCache: new BoundedCache({ max: 1000, ttlMs: 6 * 60 * 60 * 1000 }),
    searchLimiter: new FixedWindowLimiter({
      limit: rateLimits.search || 60,
      windowMs: 60 * 1000,
      maxClients: 10000,
    }),
    recommendationLimiter: new FixedWindowLimiter({
      limit: rateLimits.recommendation || 20,
      windowMs: 60 * 1000,
      maxClients: 10000,
    }),
  };
}

// ---------- 工具 ----------

function fetchJSON(runtime, url, timeoutMs = 8000, retries = 1, signal) {
  const attempt = async (left) => {
    if (signal?.aborted) throw new AppError(504, 'recommendation timed out');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const abortFromParent = () => ctrl.abort();
    signal?.addEventListener('abort', abortFromParent, { once: true });
    try {
      return await runtime.upstream.run(async () => {
        const r = await runtime.fetchImpl(url, { signal: ctrl.signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      });
    } catch (error) {
      if (signal?.aborted) throw new AppError(504, 'recommendation timed out');
      if (left > 0) return attempt(left - 1);
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abortFromParent);
    }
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

const key = (name, artist) => trackKey({ name, artist });

// ---------- iTunes ----------

async function itunesSearch(runtime, term, limit = 10, signal) {
  const cacheKey = `${runtime.country}|${normalize(term)}|${limit}`;
  const cached = runtime.searchCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const url =
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}` +
    `&media=music&entity=song&limit=${limit}&country=${runtime.country}`;
  const j = await fetchJSON(runtime, url, 8000, 1, signal);
  const results = (j.results || []).map(mapTrack).filter((t) => t.preview);
  return runtime.searchCache.set(cacheKey, results);
}

const VARIANT_RE = /live|karaoke|演唱会|现场|remix|翻唱|cover/i;
const norm = normalize;
const baseName = baseTrackName;

// 把一条 "艺人 - 歌名" 候选解析成 iTunes 上可试听的具体曲目；失败返回 null
// 优先正式录音室版，过滤 Live/Karaoke/Remix 变体
async function resolveToItunes(runtime, artist, trackName, signal) {
  const cacheKey = `${runtime.country}|${normalize(artist)}|${baseName(trackName)}`;
  const cached = runtime.resolveCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const queries = [`${artist} ${trackName}`, trackName];
  for (const q of queries) {
    let hits;
    try {
      hits = await itunesSearch(runtime, q, 6, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      continue;
    }
    if (!hits.length) continue;
    const match = (h) => isTrackMatch(h, artist, trackName);
    const studio = hits.filter((h) => match(h) && !VARIANT_RE.test(h.name) && !VARIANT_RE.test(h.album));
    if (studio.length) return runtime.resolveCache.set(cacheKey, studio[0]);
    const any = hits.find(match);
    if (any) return runtime.resolveCache.set(cacheKey, any);
  }
  runtime.resolveCache.set(cacheKey, null, 5 * 60 * 1000);
  return null;
}

// ---------- Last.fm ----------

async function lastfmSimilar(runtime, artist, trackName, signal) {
  const url =
    `https://ws.audioscrobbler.com/2.0/?method=track.getsimilar` +
    `&artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(trackName)}` +
    `&api_key=${runtime.lastfmKey}&format=json&limit=12&autocorrect=1`;
  const j = await fetchJSON(runtime, url, 8000, 2, signal);
  const sims = j?.similartracks?.track || [];
  return sims.map((s) => ({
    name: s.name,
    artist: s.artist?.name || '',
    match: Math.round(parseFloat(s.match || 0) * 100),
  }));
}

// 相似艺人召回：中文歌 track.getSimilar 覆盖稀疏时的补充候选源
async function lastfmSimilarArtists(runtime, artist, signal) {
  const url =
    `https://ws.audioscrobbler.com/2.0/?method=artist.getsimilar` +
    `&artist=${encodeURIComponent(artist)}` +
    `&api_key=${runtime.lastfmKey}&format=json&limit=6&autocorrect=1`;
  const j = await fetchJSON(runtime, url, 8000, 2, signal);
  return (j?.similarartists?.artist || []).map((a) => a.name).filter(Boolean);
}

// ---------- 细粒度风格标签（Last.fm track.getTopTags） ----------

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

async function trackTags(runtime, artist, trackName, signal) {
  const ck = key(trackName, artist);
  const cached = runtime.tagCache.get(ck);
  if (cached !== undefined) return cached;
  let tags = [];
  try {
    const url =
      `https://ws.audioscrobbler.com/2.0/?method=track.gettoptags` +
      `&artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(trackName)}` +
      `&api_key=${runtime.lastfmKey}&format=json&autocorrect=1`;
    const j = await fetchJSON(runtime, url, 8000, 2, signal);
    tags = (j?.toptags?.tag || [])
      .map((t) => (t.name || '').toLowerCase())
      .filter((t) => t && !TAG_JUNK.test(t));
  } catch { /* 忽略，返回空 */ }
  return runtime.tagCache.set(ck, tags);
}

function sameArtist(track, seed) {
  if (track.artistId && seed.artistId && track.artistId === seed.artistId) return true;
  const trackArtist = norm(track.artist);
  const seedArtist = norm(seed.artist);
  return Boolean(trackArtist && seedArtist
    && (trackArtist === seedArtist || trackArtist.includes(seedArtist) || seedArtist.includes(trackArtist)));
}

function discoveryTerm(genre) {
  return /^(国语流行|國語流行|华语流行|華語流行|mandopop)$/i.test(genre || '')
    ? '华语流行'
    : genre;
}

async function genreDiscovery(runtime, seed, signal) {
  if (!seed.genre) return [];
  const hits = await itunesSearch(runtime, discoveryTerm(seed.genre), 30, signal);
  const artistCounts = new Map();
  const results = [];
  for (const track of hits) {
    if (sameArtist(track, seed) || VARIANT_RE.test(track.name) || VARIANT_RE.test(track.album)) continue;
    if (track.genre && norm(track.genre) !== norm(seed.genre)) continue;
    const artist = norm(track.artist);
    const count = artistCounts.get(artist) || 0;
    if (!artist || count >= 2) continue;
    artistCounts.set(artist, count + 1);
    results.push({ ...track, reason: `同属「${seed.genre}」流派`, match: 45 });
    if (results.length >= 8) break;
  }
  return results;
}

// ---------- 降级推荐（无 Last.fm key 时）----------
// 策略：跨艺人同流派发现（主） + 同艺人更多作品（辅）

async function fallbackSimilar(runtime, seed, signal) {
  const out = [];
  try {
    out.push(...await genreDiscovery(runtime, seed, signal));
  } catch { /* ignore */ }
  try {
    const sameArtistTracks = await itunesSearch(runtime, seed.artist, 25, signal);
    out.push(
      ...sameArtistTracks
        .filter((t) => t.artistId === seed.artistId && key(t.name, t.artist) !== key(seed.name, seed.artist))
        .slice(0, 3)
        .map((t) => ({ ...t, reason: `同是 ${seed.artist} 的作品`, match: 70 }))
    );
  } catch { /* ignore */ }
  return out;
}

// ---------- 推荐主逻辑 ----------
// 输入 seeds: [{name, artist, artistId, genre}]，exclude: ["name|artist", ...]，limit: 1~8（默认 8）
// 输出去重、附推荐理由、按种子交错（多样性重排）的候选

async function recommend(runtime, seeds, exclude, blocked, limit = 8, signal) {
  limit = Math.max(1, Math.min(8, Number(limit) || 8));
  const seen = new Set(exclude || []);
  for (const s of seeds) seen.add(key(s.name, s.artist));
  const pool = [];
  const tasks = [];

  for (const seed of seeds.slice(0, 6)) {
    const src = key(seed.name, seed.artist);
    if (runtime.lastfmKey) {
      tasks.push(
        lastfmSimilar(runtime, seed.artist, seed.name, signal)
          .then(async (sims) => {
            const resolved = await Promise.all(
              sims.slice(0, 8).map((s) =>
                resolveToItunes(runtime, s.artist, s.name, signal).then((t) => ({ s, t }))
              )
            );
            for (const { s, t } of resolved) {
              if (t) pool.push({ ...t, reason: `与你喜欢的《${seed.name}》相似`, match: s.match, src });
            }
          })
          .catch((e) => console.error('[lastfm]', seed.name, e.message))
      );
      // 补充：相似艺人的代表作品，增加新鲜候选
      tasks.push(
        lastfmSimilarArtists(runtime, seed.artist, signal)
          .then(async (artists) => {
            for (const name of artists.slice(0, 5)) {
              if (norm(name) === norm(seed.artist)) continue;
              try {
                const hits = await itunesSearch(runtime, name, 6, signal);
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
        fallbackSimilar(runtime, seed, signal)
          .then((arr) => pool.push(...arr.map((t) => ({ ...t, src }))))
          .catch(() => {})
      );
    }
  }
  await Promise.all(tasks);
  if (signal?.aborted) throw new AppError(504, 'recommendation timed out');

  // Last.fm 全部失败（网络抖动等）时降级到 iTunes 推荐，保证每轮不空
  if (runtime.lastfmKey && !pool.length) {
    console.warn('[recommend] lastfm empty, using fallback');
    await Promise.all(
      seeds.slice(0, 4).map((seed) =>
        fallbackSimilar(runtime, seed, signal)
          .then((arr) => pool.push(...arr.map((t) => ({ ...t, src: key(seed.name, seed.artist) }))))
          .catch(() => {})
      )
    );
  }
  if (signal?.aborted) throw new AppError(504, 'recommendation timed out');

  const seedKeys = seeds.map((s) => key(s.name, s.artist));
  const selectionOptions = {
    pool,
    seedKeys,
    seen,
    blocked: new Set(blocked || []),
    limit,
    minimumFresh: 4,
  };
  let selected = selectCandidates(selectionOptions);

  // Last.fm 有少量结果时也要回填；否则一个成功解析的同艺人候选会阻止整个降级路径。
  const target = Math.min(limit, MIN_ROUND_CANDIDATES);
  if (runtime.lastfmKey && selected.length < target) {
    await Promise.all(
      seeds.slice(0, 4).map((seed) =>
        genreDiscovery(runtime, seed, signal)
          .then((arr) => pool.push(...arr.map((t) => ({ ...t, src: key(seed.name, seed.artist) }))))
          .catch(() => {})
      )
    );
    if (signal?.aborted) throw new AppError(504, 'recommendation timed out');
    selected = selectCandidates(selectionOptions);
  }

  // 多样性重排保持输入种子顺序；饥饿回填只复活未表态歌曲，明确负反馈是硬排除。
  return selected;
}

// ---------- HTTP 服务 ----------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

function sendJSON(res, code, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

function cleanString(value, field, maxLength, required = true) {
  if (typeof value !== 'string') throw new AppError(400, `${field} must be a string`);
  const cleaned = value.trim();
  if (required && !cleaned) throw new AppError(400, `${field} is required`);
  if (cleaned.length > maxLength) throw new AppError(400, `${field} is too long`);
  return cleaned;
}

function cleanTrack(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError(400, `${field} must be an object`);
  }
  const track = {
    name: cleanString(value.name, `${field}.name`, 160),
    artist: cleanString(value.artist, `${field}.artist`, 160),
  };
  if (value.genre !== undefined && value.genre !== '') {
    track.genre = cleanString(value.genre, `${field}.genre`, 80, false);
  }
  if (value.artistId !== undefined && value.artistId !== null) {
    if (!Number.isSafeInteger(value.artistId)) throw new AppError(400, `${field}.artistId must be an integer`);
    track.artistId = value.artistId;
  }
  return track;
}

function cleanTrackArray(value, field, maxItems, required = true) {
  if (!Array.isArray(value)) throw new AppError(400, `${field} must be an array`);
  if (required && !value.length) throw new AppError(400, `${field} must not be empty`);
  if (value.length > maxItems) throw new AppError(400, `${field} has too many items`);
  return value.map((item, index) => cleanTrack(item, `${field}[${index}]`));
}

function cleanKeyArray(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new AppError(400, `${field} must be an array`);
  if (value.length > 500) throw new AppError(400, `${field} has too many items`);
  return value.map((item, index) => cleanString(item, `${field}[${index}]`, 321));
}

function validateRecommendBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'body must be an object');
  }
  const limit = body.limit === undefined ? 8 : body.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 8) {
    throw new AppError(400, 'limit must be an integer from 1 to 8');
  }
  return {
    seeds: cleanTrackArray(body.seeds, 'seeds', 6),
    exclude: cleanKeyArray(body.exclude, 'exclude'),
    blocked: cleanKeyArray(body.blocked, 'blocked'),
    limit,
  };
}

function validateProfileBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'body must be an object');
  }
  return cleanTrackArray(body.tracks, 'tracks', 10);
}

function enforceRateLimit(limiter, req) {
  const client = req.socket.remoteAddress || 'unknown';
  const result = limiter.consume(client);
  if (!result.allowed) {
    throw new AppError(429, 'too many requests', { 'Retry-After': String(result.retryAfterSeconds) });
  }
}

async function handleRequest(runtime, req, res) {
  const u = new URL(req.url, 'http://localhost');

  try {
    if (u.pathname === '/api/search' && req.method === 'GET') {
      enforceRateLimit(runtime.searchLimiter, req);
      const q = cleanString(u.searchParams.get('q') || '', 'q', 120);
      return sendJSON(res, 200, { results: await itunesSearch(runtime, q, 12) });
    }

    if (u.pathname === '/api/recommend' && req.method === 'POST') {
      enforceRateLimit(runtime.recommendationLimiter, req);
      const body = validateRecommendBody(await readJsonBody(req, BODY_LIMIT));
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30 * 1000);
      try {
        const results = await recommend(
          runtime,
          body.seeds,
          body.exclude,
          body.blocked,
          body.limit,
          controller.signal
        );
        return sendJSON(res, 200, { engine: runtime.lastfmKey ? 'lastfm' : 'fallback', results });
      } finally {
        clearTimeout(timer);
      }
    }

    // 细粒度口味画像：聚合 liked 曲目的 Last.fm 社区标签
    if (u.pathname === '/api/profile' && req.method === 'POST') {
      enforceRateLimit(runtime.recommendationLimiter, req);
      const tracks = validateProfileBody(await readJsonBody(req, BODY_LIMIT));
      if (!runtime.lastfmKey) return sendJSON(res, 200, { tags: [] });
      const scores = {};
      await Promise.all(
        tracks.map((t) =>
          trackTags(runtime, t.artist, t.name).then((tags) => {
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
        if (tags.length >= PROFILE_TAG_LIMIT) break;
      }
      return sendJSON(res, 200, { tags });
    }

    if (u.pathname === '/api/health' && req.method === 'GET') {
      return sendJSON(res, 200, { ok: true, engine: runtime.lastfmKey ? 'lastfm' : 'fallback' });
    }

    if (u.pathname.startsWith('/api/')) return sendJSON(res, 404, { error: 'not found' });

    // 静态文件
    const requestPath = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname);
    const file = path.resolve(PUBLIC_DIR, `.${requestPath}`);
    if (file !== PUBLIC_DIR && !file.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
      res.writeHead(403);
      return res.end();
    }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
    });
  } catch (error) {
    const isKnown = error instanceof AppError;
    const statusCode = isKnown ? error.statusCode : error?.name === 'AbortError' ? 504 : 502;
    const message = isKnown ? error.message : statusCode === 504 ? 'request timed out' : 'upstream request failed';
    sendJSON(res, statusCode, { error: message }, isKnown ? error.headers : {});
  }
}

function createHandler(options = {}) {
  const runtime = createRuntime(options);
  return (req, res) => handleRequest(runtime, req, res);
}

function createServer(options = {}) {
  return http.createServer(createHandler(options));
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, () => {
    console.log(`[demo] listening on :${PORT}, engine=${ENV_LASTFM_KEY ? 'lastfm' : 'fallback'}`);
  });
}

const handler = createHandler();
handler.createHandler = createHandler;
handler.createServer = createServer;

module.exports = handler;
