import { parseM3U, serializeM3U, repairMojibake } from './parser.mjs';
import { normalizeNameKey, normalizeUrlKey } from './validator.mjs';

/**
 * Probe a single stream URL with HTTP HEAD, falling back to a small ranged GET
 * when origin servers reject HEAD (405 Method Not Allowed, 403, 501).
 */
export async function probeStreamUrl(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? 3000;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  if (!/^https?:\/\//i.test(url)) {
    return { url, alive: true, skipped: true, status: null, method: 'SKIP' };
  }

  const headers = {
    'User-Agent': 'm3u-doctor/1.0 (+https://github.com/hunchobtw/m3u-doctor)'
  };

  const tryMethod = async (method, extraHeaders = {}) => {
    const start = Date.now();
    const res = await fetchImpl(url, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { ...headers, ...extraHeaders }
    });
    // Cancel response body immediately so live streams don't hang
    if (res.body && typeof res.body.cancel === 'function') {
      res.body.cancel().catch(() => {});
    }
    return {
      status: res.status,
      ok: res.status >= 200 && res.status < 400,
      latencyMs: Date.now() - start,
      method
    };
  };

  try {
    const head = await tryMethod('HEAD');
    if (head.ok) {
      return { url, alive: true, ...head };
    }
    // Many IPTV/HLS origins reject HEAD with 403/405/501 — verify via ranged GET
    if (head.status === 405 || head.status === 403 || head.status === 501 || head.status === 400) {
      const get = await tryMethod('GET', { Range: 'bytes=0-1023' });
      return { url, alive: get.ok, ...get };
    }
    return { url, alive: false, ...head };
  } catch (err) {
    // Some servers reset TCP connections on HEAD; attempt a quick ranged GET fallback
    try {
      const get = await tryMethod('GET', { Range: 'bytes=0-1023' });
      return { url, alive: get.ok, ...get };
    } catch (getErr) {
      return {
        url,
        alive: false,
        status: null,
        method: 'GET',
        error: getErr?.name === 'TimeoutError' ? `Timeout (${timeoutMs}ms)` : (getErr?.message || err?.message || 'Network error')
      };
    }
  }
}

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  });

  await Promise.all(workers);
  return results;
}

/**
 * Clean, filter, deduplicate, sort, and optionally live-probe an M3U playlist.
 */
export async function cleanM3U(input, options = {}) {
  const parsed = typeof input === 'string' ? parseM3U(input) : input;
  const {
    dedupe = false,
    dedupeBy = 'url', // 'url' | 'name' | 'both'
    sortGroups = false,
    sortChannels = false,
    filterGroup = null,
    excludeGroup = null,
    fixEncoding = true,
    dropDead = false,
    timeoutMs = 3000,
    concurrency = 10,
    fetchImpl = globalThis.fetch
  } = options;

  let entries = parsed.entries.map((e) => ({
    ...e,
    attrs: { ...e.attrs },
    extras: [...(e.extras || [])],
    title: fixEncoding ? repairMojibake(e.title) : e.title,
    group: fixEncoding ? repairMojibake(e.group) : e.group
  }));

  const stats = {
    inputChannels: entries.length,
    removedByFilter: 0,
    removedByExclude: 0,
    removedDuplicates: 0,
    removedDead: 0,
    probedUrls: 0,
    outputChannels: 0
  };

  if (filterGroup) {
    const re = filterGroup instanceof RegExp ? filterGroup : new RegExp(filterGroup, 'i');
    const before = entries.length;
    entries = entries.filter((e) => re.test(e.group || ''));
    stats.removedByFilter = before - entries.length;
  }

  if (excludeGroup) {
    const re = excludeGroup instanceof RegExp ? excludeGroup : new RegExp(excludeGroup, 'i');
    const before = entries.length;
    entries = entries.filter((e) => !re.test(e.group || ''));
    stats.removedByExclude = before - entries.length;
  }

  if (dedupe) {
    const seenUrls = new Set();
    const seenNames = new Set();
    const kept = [];
    for (const entry of entries) {
      const uKey = normalizeUrlKey(entry.url);
      const nKey = normalizeNameKey(entry.title || entry.tvgName);
      let isDup = false;
      if (dedupeBy === 'url' || dedupeBy === 'both') {
        if (seenUrls.has(uKey)) isDup = true;
      }
      if (dedupeBy === 'name' || dedupeBy === 'both') {
        if (nKey && seenNames.has(nKey)) isDup = true;
      }
      if (isDup) {
        stats.removedDuplicates++;
      } else {
        seenUrls.add(uKey);
        if (nKey) seenNames.add(nKey);
        kept.push(entry);
      }
    }
    entries = kept;
  }

  let deadStreams = [];
  if (dropDead && entries.length > 0) {
    const uniqueUrls = [...new Set(entries.map((e) => e.url))];
    stats.probedUrls = uniqueUrls.length;
    const probeResults = await runWithConcurrency(uniqueUrls, Math.max(1, concurrency), (url) =>
      probeStreamUrl(url, { timeoutMs, fetchImpl })
    );
    const aliveMap = new Map(probeResults.map((r) => [r.url, r]));
    const kept = [];
    for (const entry of entries) {
      const probe = aliveMap.get(entry.url);
      if (probe && !probe.alive) {
        stats.removedDead++;
        deadStreams.push({
          title: entry.title,
          url: entry.url,
          status: probe.status,
          error: probe.error || `HTTP ${probe.status}`
        });
      } else {
        kept.push(entry);
      }
    }
    entries = kept;
  }

  if (sortGroups || sortChannels) {
    entries.sort((a, b) => {
      if (sortGroups) {
        const ga = (a.group || '\uFFFF').toLowerCase();
        const gb = (b.group || '\uFFFF').toLowerCase();
        if (ga !== gb) return ga.localeCompare(gb);
      }
      if (sortChannels) {
        return (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
      }
      return 0;
    });
  }

  stats.outputChannels = entries.length;

  const cleanedPlaylist = {
    ...parsed,
    entries
  };

  return {
    playlist: cleanedPlaylist,
    output: serializeM3U(cleanedPlaylist, { fixEncoding }),
    stats,
    deadStreams
  };
}
