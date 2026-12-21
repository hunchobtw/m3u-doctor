import { parseM3U } from './parser.mjs';

function detectResolution(entry) {
  const haystack = `${entry.title || ''} ${entry.group || ''} ${entry.url || ''}`;
  if (/\b(8k|4320p)\b/i.test(haystack)) return '8K';
  if (/\b(4k|uhd|2160p)\b/i.test(haystack)) return '4K / UHD';
  if (/\b(1080p?|fhd|full\s*hd)\b/i.test(haystack)) return '1080p / FHD';
  if (/\b(720p?|hd)\b/i.test(haystack)) return '720p / HD';
  if (/\b(576p|480p|sd)\b/i.test(haystack)) return 'SD';
  return 'Unspecified';
}

function detectProtocolAndFormat(rawUrl) {
  let protocol = 'invalid';
  let format = 'Other';
  try {
    const u = new URL(rawUrl);
    protocol = u.protocol.replace(':', '').toLowerCase();
    const path = u.pathname.toLowerCase();
    if (path.endsWith('.m3u8') || path.includes('.m3u8')) format = 'HLS (.m3u8)';
    else if (path.endsWith('.ts')) format = 'MPEG-TS (.ts)';
    else if (path.endsWith('.mpd')) format = 'DASH (.mpd)';
    else if (/\.(mp4|m4v|mov)$/i.test(path)) format = 'MP4 / VOD';
    else if (/\.(mkv|avi|webm)$/i.test(path)) format = 'MKV / Container VOD';
    else if (/\/(live|movie|series)\/[^/]+\/[^/]+\/\d+/i.test(path)) format = 'Xtream Path';
    else format = 'Extensionless / Live';
  } catch {
    protocol = 'invalid';
    format = 'Invalid URL';
  }
  return { protocol, format };
}

function sortCounts(map) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }));
}

/**
 * Compute channel, group, resolution, protocol, container, and metadata stats for an M3U playlist.
 */
export function computeStats(input, options = {}) {
  const parsed = typeof input === 'string' ? parseM3U(input) : input;
  const topGroupsLimit = options.top ?? 20;

  const groups = new Map();
  const resolutions = new Map();
  const protocols = new Map();
  const formats = new Map();
  const uniqueUrls = new Set();

  let withTvgId = 0;
  let withLogo = 0;
  let withCatchup = 0;

  for (const entry of parsed.entries) {
    uniqueUrls.add(entry.url);

    const groupName = entry.group || '(Ungrouped)';
    groups.set(groupName, (groups.get(groupName) || 0) + 1);

    const res = detectResolution(entry);
    resolutions.set(res, (resolutions.get(res) || 0) + 1);

    const { protocol, format } = detectProtocolAndFormat(entry.url);
    protocols.set(protocol, (protocols.get(protocol) || 0) + 1);
    formats.set(format, (formats.get(format) || 0) + 1);

    if (entry.tvgId && entry.tvgId.trim()) withTvgId++;
    if (entry.tvgLogo && entry.tvgLogo.trim()) withLogo++;
    if (entry.attrs['catchup'] || entry.attrs['catchup-source'] || entry.attrs['tvg-rec']) {
      withCatchup++;
    }
  }

  const total = parsed.entries.length;
  const pct = (n) => (total > 0 ? Number(((n / total) * 100).toFixed(1)) : 0);
  const sortedGroups = sortCounts(groups);

  return {
    summary: {
      totalChannels: total,
      uniqueUrls: uniqueUrls.size,
      duplicateUrls: Math.max(0, total - uniqueUrls.size),
      totalGroups: groups.size,
      epgCoverage: { count: withTvgId, percent: pct(withTvgId) },
      logoCoverage: { count: withLogo, percent: pct(withLogo) },
      catchupCoverage: { count: withCatchup, percent: pct(withCatchup) },
      epgUrlsInHeader: [
        parsed.headerAttrs['x-tvg-url'],
        parsed.headerAttrs['url-tvg']
      ].filter(Boolean)
    },
    groups: sortedGroups.slice(0, topGroupsLimit),
    allGroupsCount: sortedGroups.length,
    resolutions: sortCounts(resolutions),
    protocols: sortCounts(protocols),
    formats: sortCounts(formats)
  };
}
