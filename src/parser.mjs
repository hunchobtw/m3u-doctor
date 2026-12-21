/**
 * Zero-dependency M3U / M3U Plus parser & serializer.
 * Preserves header attributes, per-entry extra directives (#EXTVLCOPT, #KODIPROP, #EXTGRP),
 * line numbers, and structural/encoding diagnostics.
 */

const MOJIBAKE_RE = /(?:Ã[\x80-\xBF]|Â[\x80-\xBF]|â€[™œ“”–—]|â„¢|Ã©|Ã¨|Ãª|Ã |Ã§|Ã´|Ã»|Ã¯|Ã¼|Ã¶|Ã¤|Ã±)/;

/**
 * Attempt to repair classic UTF-8-decoded-as-Latin1 mojibake (e.g. "CafÃ©" -> "Café").
 * Only replaces when the repaired UTF-8 string is valid and contains fewer mojibake markers.
 */
export function repairMojibake(str) {
  if (!str || !MOJIBAKE_RE.test(str)) return str;
  try {
    const repaired = Buffer.from(str, 'latin1').toString('utf8');
    if (repaired.includes('\uFFFD')) return str;
    if (!MOJIBAKE_RE.test(repaired)) return repaired;
    return str;
  } catch {
    return str;
  }
}

export function hasMojibake(str) {
  return Boolean(str && (str.includes('\uFFFD') || MOJIBAKE_RE.test(str)));
}

/**
 * Parse key="value" and key=value attributes from an #EXTM3U or #EXTINF tag header.
 */
export function parseAttributes(attrString) {
  const attrs = {};
  const issues = [];
  if (!attrString || !attrString.trim()) {
    return { attrs, issues };
  }

  let i = 0;
  const len = attrString.length;
  while (i < len) {
    while (i < len && /\s/.test(attrString[i])) i++;
    if (i >= len) break;

    const keyStart = i;
    while (i < len && attrString[i] !== '=' && !/\s/.test(attrString[i])) i++;
    const key = attrString.slice(keyStart, i);

    while (i < len && /\s/.test(attrString[i])) i++;
    if (i >= len || attrString[i] !== '=') {
      // Stray token without '=', skip cleanly
      continue;
    }
    i++; // consume '='
    while (i < len && /\s/.test(attrString[i])) i++;

    let value = '';
    if (i < len && (attrString[i] === '"' || attrString[i] === "'")) {
      const quote = attrString[i];
      i++;
      const valStart = i;
      while (i < len && attrString[i] !== quote) i++;
      if (i >= len) {
        issues.push(`Unclosed quote for attribute "${key}"`);
        value = attrString.slice(valStart);
      } else {
        value = attrString.slice(valStart, i);
        i++; // consume closing quote
      }
    } else {
      const valStart = i;
      while (i < len && !/\s/.test(attrString[i])) i++;
      value = attrString.slice(valStart, i);
    }

    if (key) {
      attrs[key] = value;
    }
  }

  return { attrs, issues };
}

/**
 * Split an #EXTINF line into { duration, attrString, title, malformed }.
 * Respects quoted commas inside attribute values, e.g. group-title="News, Live".
 */
function splitExtInf(rawLine) {
  const body = rawLine.slice(8); // strip "#EXTINF:"
  let inQuote = null;
  let commaIdx = -1;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === ',') {
      commaIdx = i;
      break;
    }
  }

  if (commaIdx === -1) {
    return {
      duration: body.trim().split(/\s+/)[0] || '',
      attrString: '',
      title: '',
      malformed: 'Missing comma separator before channel title in #EXTINF'
    };
  }

  const left = body.slice(0, commaIdx).trim();
  const title = body.slice(commaIdx + 1).trim();

  const firstSpace = left.search(/\s/);
  const duration = firstSpace === -1 ? left : left.slice(0, firstSpace);
  const attrString = firstSpace === -1 ? '' : left.slice(firstSpace + 1).trim();

  let malformed = null;
  if (!/^-?\d+(?:\.\d+)?$/.test(duration)) {
    malformed = `Invalid duration "${duration}" in #EXTINF`;
  }

  return { duration, attrString, title, malformed };
}

/**
 * Parse M3U / M3U8 playlist text into structured playlist object.
 */
export function parseM3U(rawText, options = {}) {
  const text = String(rawText ?? '');
  const hasBom = options.hasBom ?? text.startsWith('\uFEFF');
  const cleanText = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const hasCrlf = cleanText.includes('\r\n');
  const lines = cleanText.split(/\r?\n/);

  let headerLine = null;
  let headerLineNumber = -1;
  let headerAttrs = {};
  const entries = [];
  const parseErrors = [];
  const encodingIssues = [];

  let pending = null;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1;
    const raw = lines[idx];
    const line = raw.trim();

    if (!line) continue;

    if (hasMojibake(line)) {
      encodingIssues.push({
        line: lineNo,
        sample: line.slice(0, 120),
        hasReplacementChar: line.includes('\uFFFD')
      });
    }

    if (line.startsWith('#EXTM3U')) {
      if (headerLineNumber === -1) {
        headerLine = line;
        headerLineNumber = lineNo;
        const headerRest = line.slice(7).trim();
        const { attrs, issues } = parseAttributes(headerRest);
        headerAttrs = attrs;
        for (const msg of issues) {
          parseErrors.push({ line: lineNo, message: msg });
        }
      }
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      if (pending) {
        parseErrors.push({
          line: pending.line,
          message: `Orphan #EXTINF without stream URL ("${pending.title || 'untitled'}")`
        });
      }
      const { duration, attrString, title, malformed } = splitExtInf(line);
      const { attrs, issues } = parseAttributes(attrString);
      if (malformed) {
        parseErrors.push({ line: lineNo, message: malformed });
      }
      for (const msg of issues) {
        parseErrors.push({ line: lineNo, message: msg });
      }
      pending = {
        line: lineNo,
        duration: duration || '-1',
        attrs,
        title,
        tvgId: attrs['tvg-id'] ?? '',
        tvgName: attrs['tvg-name'] ?? '',
        tvgLogo: attrs['tvg-logo'] ?? '',
        group: attrs['group-title'] ?? '',
        extras: []
      };
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      const extGrp = line.slice(8).trim();
      if (pending) {
        if (!pending.group && extGrp) {
          pending.group = extGrp;
          pending.attrs['group-title'] = extGrp;
        }
        pending.extras.push(line);
      }
      continue;
    }

    if (line.startsWith('#')) {
      // Preserve per-stream tags (#EXTVLCOPT, #KODIPROP, etc.) when attached to pending entry
      if (pending) {
        pending.extras.push(line);
      }
      continue;
    }

    // Stream URL / path line
    if (!pending) {
      parseErrors.push({
        line: lineNo,
        message: `Stream URL without preceding #EXTINF directive: ${line.slice(0, 100)}`
      });
      entries.push({
        line: lineNo,
        urlLine: lineNo,
        duration: '-1',
        attrs: {},
        title: '',
        tvgId: '',
        tvgName: '',
        tvgLogo: '',
        group: '',
        extras: [],
        url: line,
        missingExtInf: true
      });
      continue;
    }

    entries.push({
      ...pending,
      urlLine: lineNo,
      url: line,
      missingExtInf: false
    });
    pending = null;
  }

  if (pending) {
    parseErrors.push({
      line: pending.line,
      message: `Trailing #EXTINF at end of file without stream URL ("${pending.title || 'untitled'}")`
    });
  }

  return {
    hasHeader: headerLineNumber !== -1,
    headerLine,
    headerLineNumber,
    headerAttrs,
    hasBom,
    hasCrlf,
    totalLines: lines.length,
    entries,
    parseErrors,
    encodingIssues
  };
}

function escapeAttrValue(val) {
  return String(val ?? '').replace(/"/g, "'");
}

function formatAttrs(attrs) {
  const parts = [];
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null) continue;
    parts.push(`${k}="${escapeAttrValue(v)}"`);
  }
  return parts.join(' ');
}

/**
 * Serialize a parsed playlist back into clean UTF-8 LF M3U Plus text.
 */
export function serializeM3U(playlist, options = {}) {
  const fixEncoding = Boolean(options.fixEncoding);
  const cleanStr = (s) => (fixEncoding ? repairMojibake(s) : s);

  const lines = [];
  const headerAttrStr = formatAttrs(playlist.headerAttrs);
  lines.push(headerAttrStr ? `#EXTM3U ${headerAttrStr}` : '#EXTM3U');

  for (const entry of playlist.entries) {
    const attrs = { ...(entry.attrs || {}) };
    if (entry.tvgId !== undefined && (entry.tvgId || 'tvg-id' in attrs)) {
      attrs['tvg-id'] = cleanStr(entry.tvgId);
    }
    if (entry.tvgName) attrs['tvg-name'] = cleanStr(entry.tvgName);
    if (entry.tvgLogo) attrs['tvg-logo'] = entry.tvgLogo;
    if (entry.group) attrs['group-title'] = cleanStr(entry.group);

    for (const [k, v] of Object.entries(attrs)) {
      if (typeof v === 'string' && !k.includes('logo') && !k.includes('url')) {
        attrs[k] = cleanStr(v);
      }
    }

    const attrStr = formatAttrs(attrs);
    const duration = entry.duration || '-1';
    const title = cleanStr(entry.title || entry.tvgName || 'Untitled');
    lines.push(attrStr ? `#EXTINF:${duration} ${attrStr},${title}` : `#EXTINF:${duration},${title}`);

    for (const extra of entry.extras || []) {
      if (!extra.startsWith('#EXTGRP:')) {
        lines.push(extra);
      }
    }
    lines.push(entry.url);
  }

  return `${lines.join('\n')}\n`;
}
