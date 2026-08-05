const VARIANT_SUFFIX_RE = /[（(].*$/;
const PUNCTUATION_RE = /[\s,，、.·'’"“”_-]/g;

function normalize(value) {
  return String(value || '').toLowerCase().replace(PUNCTUATION_RE, '');
}

function baseTrackName(value) {
  return normalize(String(value || '').replace(VARIANT_SUFFIX_RE, ''));
}

function compatible(actual, expected) {
  const a = normalize(actual);
  const e = normalize(expected);
  return Boolean(a && e && (a === e || a.includes(e) || e.includes(a)));
}

function isTrackMatch(candidate, expectedArtist, expectedTrack) {
  if (!candidate || !normalize(expectedArtist) || !baseTrackName(expectedTrack)) return false;
  return compatible(candidate.artist, expectedArtist)
    && compatible(baseTrackName(candidate.name), baseTrackName(expectedTrack));
}

function trackKey(item) {
  return `${String(item?.name || '').toLowerCase().trim()}|${String(item?.artist || '').toLowerCase().trim()}`;
}

function mergeCandidates(pool, seedOrder) {
  const sourceIndex = new Map(seedOrder.map((source, index) => [source, index]));
  const merged = new Map();
  for (const item of pool) {
    const key = trackKey(item);
    const current = merged.get(key);
    if (!current) {
      merged.set(key, { ...item, sources: [item.src].filter(Boolean) });
      continue;
    }

    const sources = [...current.sources];
    if (item.src && !sources.includes(item.src)) sources.push(item.src);
    const itemScore = item.match || 0;
    const currentScore = current.match || 0;
    const itemSourceIndex = sourceIndex.get(item.src) ?? 999;
    const currentSourceIndex = sourceIndex.get(current.src) ?? 999;
    const best = itemScore > currentScore || (itemScore === currentScore && itemSourceIndex < currentSourceIndex)
      ? item
      : current;
    merged.set(key, { ...best, match: Math.max(currentScore, itemScore), sources });
  }

  return [...merged.values()]
    .map((item) => {
      const sources = item.sources.sort(
        (a, b) => (sourceIndex.get(a) ?? 999) - (sourceIndex.get(b) ?? 999)
      );
      return { ...item, src: sources[0] || '', sources };
    })
    .sort((a, b) => (b.match || 0) - (a.match || 0) || trackKey(a).localeCompare(trackKey(b)));
}

function interleave(candidates, seedKeys, used, cap) {
  const groups = new Map(seedKeys.map((source) => [source, []]));
  for (const item of candidates) {
    const source = item.sources?.[0] || item.src || '';
    if (!groups.has(source)) groups.set(source, []);
    groups.get(source).push(item);
  }

  const queues = [...groups.values()].map((queue) =>
    queue.sort((a, b) => (b.match || 0) - (a.match || 0) || trackKey(a).localeCompare(trackKey(b)))
  );
  const result = [];
  while (result.length < cap) {
    let progressed = false;
    for (const queue of queues) {
      while (queue.length && used.has(trackKey(queue[0]))) queue.shift();
      if (!queue.length) continue;
      const item = queue.shift();
      used.add(trackKey(item));
      result.push(item);
      progressed = true;
      if (result.length === cap) break;
    }
    if (!progressed) break;
  }
  return result;
}

function selectCandidates({ pool, seedKeys, seen, blocked, limit, minimumFresh }) {
  const merged = mergeCandidates(pool, seedKeys);
  const seedSet = new Set(seedKeys);
  const used = new Set();
  const allowed = (item) => !blocked.has(trackKey(item)) && !seedSet.has(trackKey(item));
  const fresh = merged.filter((item) => allowed(item) && !seen.has(trackKey(item)));
  const result = interleave(fresh, seedKeys, used, limit);

  if (result.length < Math.min(minimumFresh, limit)) {
    result.push(...interleave(
      merged.filter((item) => allowed(item)),
      seedKeys,
      used,
      limit - result.length
    ));
  }
  return result;
}

module.exports = {
  baseTrackName,
  isTrackMatch,
  mergeCandidates,
  normalize,
  selectCandidates,
  trackKey,
};
