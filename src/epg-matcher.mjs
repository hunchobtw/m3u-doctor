import { parseM3U, serializeM3U } from './parser.mjs';
import { parseXMLTV } from './xmltv.mjs';

const NOISE_TOKENS = new Set([
  'hd', 'fhd', 'uhd', '4k', '8k', 'sd', 'hevc', 'h265', 'h264', 'av1', 'raw',
  '50fps', '60fps', '25fps', '30fps', 'hdr', 'hdr10', 'dv', 'dolby', 'atmos',
  'backup', 'bak', 'alt', 'vip', 'plus', 'live', 'tv', 'channel'
]);

const COUNTRY_PREFIX_RE = /^(?:[a-z]{2,3}\s*[:|\-\/]\s*|\[[a-z]{2,3}\]\s*|\([a-z]{2,3}\)\s*)/i;
const COUNTRY_SUFFIX_RE = /\.[a-z]{2,3}$/i;

/**
 * Normalize channel names and XMLTV IDs for resilient fuzzy matching.
 */
export function normalizeChannelLabel(raw) {
  let s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  // Strip country prefixes like "US: ", "FR | ", "[UK] "
  s = s.replace(COUNTRY_PREFIX_RE, '');
  // Strip trailing TLD-style suffix often used in XMLTV IDs (e.g. "espn.us", "arte.fr")
  s = s.replace(COUNTRY_SUFFIX_RE, '');
  // Remove bracketed tags like "(Backup)" or "[4K]"
  s = s.replace(/[\(\[\{][^)\]\}]*[\)\]\}]/g, ' ');
  // Replace non-alphanumeric separators with spaces
  s = s.replace(/[^a-z0-9+]+/g, ' ').trim();

  const tokens = s.split(/\s+/).filter((tok) => tok && !NOISE_TOKENS.has(tok));
  return tokens.join(' ').trim() || s;
}

function bigrams(str) {
  const clean = str.replace(/\s+/g, '');
  if (clean.length < 2) return [clean];
  const out = [];
  for (let i = 0; i < clean.length - 1; i++) {
    out.push(clean.slice(i, i + 2));
  }
  return out;
}

function diceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const bgA = bigrams(a);
  const bgB = bigrams(b);
  const counts = new Map();
  for (const g of bgA) counts.set(g, (counts.get(g) || 0) + 1);
  let overlap = 0;
  for (const g of bgB) {
    const c = counts.get(g) || 0;
    if (c > 0) {
      overlap++;
      counts.set(g, c - 1);
    }
  }
  return (2 * overlap) / (bgA.length + bgB.length);
}

function tokenJaccard(a, b) {
  const setA = new Set(a.split(/\s+/).filter(Boolean));
  const setB = new Set(b.split(/\s+/).filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const tok of setA) {
    if (setB.has(tok)) inter++;
  }
  return inter / (setA.size + setB.size - inter);
}

function levenshteinRatio(a, b) {
  const s = a.replace(/\s+/g, '');
  const t = b.replace(/\s+/g, '');
  if (!s && !t) return 1;
  if (!s || !t) return 0;
  if (s === t) return 1;
  const m = s.length;
  const n = t.length;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return 1 - prev[n] / Math.max(m, n);
}

export function channelSimilarity(labelA, labelB) {
  const a = normalizeChannelLabel(labelA);
  const b = normalizeChannelLabel(labelB);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const dice = diceSimilarity(a, b);
  const jaccard = tokenJaccard(a, b);
  const lev = levenshteinRatio(a, b);
  let score = 0.45 * dice + 0.30 * lev + 0.25 * jaccard;

  // Mild bonus when one normalized name cleanly starts with the other (e.g. "france 2" vs "france 24" penalized by digits!)
  const digitsA = a.replace(/\D+/g, '');
  const digitsB = b.replace(/\D+/g, '');
  if (digitsA !== digitsB) {
    // Prevent matching "BBC One" with "BBC Two" or "France 2" with "France 3" too aggressively
    score *= 0.72;
  }

  return Number(Math.min(1, Math.max(0, score)).toFixed(3));
}

/**
 * Analyze tvg-id match rate between an M3U playlist and an XMLTV guide,
 * returning exact matches, unmatched channels, and ranked fuzzy suggestions.
 */
export function matchEPG(m3uInput, xmltvInput, options = {}) {
  const parsedM3U = typeof m3uInput === 'string' ? parseM3U(m3uInput) : m3uInput;
  const parsedXML = typeof xmltvInput === 'string' ? parseXMLTV(xmltvInput) : xmltvInput;
  const threshold = options.threshold ?? 0.65;
  const maxSuggestions = options.maxSuggestions ?? 3;

  // Build XMLTV lookup indexes
  const exactMap = new Map();
  const lowerMap = new Map();
  const candidates = [];

  for (const [id, ch] of parsedXML.channels.entries()) {
    exactMap.set(id, ch);
    lowerMap.set(id.toLowerCase(), ch);
    const labels = [id, ...ch.displayNames];
    const normalizedLabels = [...new Set(labels.map(normalizeChannelLabel).filter(Boolean))];
    candidates.push({
      id,
      displayNames: ch.displayNames,
      programmes: parsedXML.programmeCounts.get(id) || 0,
      normalizedLabels
    });
  }

  const matched = [];
  const unmatched = [];
  const suggestions = [];
  const usedXmlIds = new Set();

  for (const entry of parsedM3U.entries) {
    const tvgId = (entry.tvgId || '').trim();
    if (tvgId && exactMap.has(tvgId)) {
      const programmes = parsedXML.programmeCounts.get(tvgId) || 0;
      usedXmlIds.add(tvgId);
      matched.push({
        line: entry.line,
        title: entry.title,
        tvgId,
        matchedXmlId: tvgId,
        matchType: 'exact',
        programmes
      });
      continue;
    }

    if (tvgId && lowerMap.has(tvgId.toLowerCase())) {
      const xmlCh = lowerMap.get(tvgId.toLowerCase());
      usedXmlIds.add(xmlCh.id);
      matched.push({
        line: entry.line,
        title: entry.title,
        tvgId,
        matchedXmlId: xmlCh.id,
        matchType: 'case-insensitive',
        programmes: parsedXML.programmeCounts.get(xmlCh.id) || 0
      });
      continue;
    }

    // Rank fuzzy candidates using channel title, tvg-name, and existing (broken) tvg-id
    const queryLabels = [entry.title, entry.tvgName, tvgId].filter(Boolean);
    const ranked = [];

    for (const cand of candidates) {
      let bestScore = 0;
      for (const q of queryLabels) {
        for (const cLabel of [cand.id, ...cand.displayNames]) {
          const s = channelSimilarity(q, cLabel);
          if (s > bestScore) bestScore = s;
        }
      }
      if (bestScore >= threshold) {
        ranked.push({
          xmlId: cand.id,
          displayName: cand.displayNames[0] || cand.id,
          score: bestScore,
          programmes: cand.programmes
        });
      }
    }

    ranked.sort((a, b) => b.score - a.score || b.programmes - a.programmes);
    const topMatches = ranked.slice(0, maxSuggestions);

    unmatched.push({
      line: entry.line,
      title: entry.title,
      group: entry.group,
      currentTvgId: tvgId || null,
      bestSuggestion: topMatches[0] || null
    });

    if (topMatches.length > 0) {
      suggestions.push({
        line: entry.line,
        title: entry.title,
        currentTvgId: tvgId || null,
        candidates: topMatches
      });
    }
  }

  const orphanXmlChannels = [];
  for (const [id, ch] of parsedXML.channels.entries()) {
    if (!usedXmlIds.has(id)) {
      orphanXmlChannels.push({
        id,
        displayName: ch.displayNames[0] || id,
        programmes: parsedXML.programmeCounts.get(id) || 0
      });
    }
  }

  const totalChannels = parsedM3U.entries.length;
  const matchedCount = matched.length;
  const matchRate = totalChannels > 0 ? Number(((matchedCount / totalChannels) * 100).toFixed(1)) : 0;
  const withProgrammes = matched.filter((m) => m.programmes > 0).length;

  // Build auto-fixed playlist using best suggestions >= threshold + case-insensitive fixes
  const fixByLine = new Map();
  for (const m of matched) {
    if (m.matchType === 'case-insensitive') {
      fixByLine.set(m.line, m.matchedXmlId);
    }
  }
  for (const s of suggestions) {
    if (s.candidates[0]) {
      fixByLine.set(s.line, s.candidates[0].xmlId);
    }
  }

  const fixedEntries = parsedM3U.entries.map((entry) => {
    const newId = fixByLine.get(entry.line);
    if (!newId) return entry;
    return {
      ...entry,
      tvgId: newId,
      attrs: { ...entry.attrs, 'tvg-id': newId }
    };
  });

  const fixedM3U = serializeM3U({ ...parsedM3U, entries: fixedEntries });

  return {
    summary: {
      totalChannels,
      xmltvChannels: parsedXML.channelCount,
      xmltvProgrammes: parsedXML.totalProgrammes,
      matched: matchedCount,
      matchedWithProgrammes: withProgrammes,
      unmatched: unmatched.length,
      fuzzySuggestions: suggestions.length,
      matchRate,
      potentialMatchRate:
        totalChannels > 0
          ? Number((((matchedCount + suggestions.length) / totalChannels) * 100).toFixed(1))
          : 0
    },
    matched,
    unmatched,
    suggestions,
    orphanXmlChannels,
    fixedM3U
  };
}
