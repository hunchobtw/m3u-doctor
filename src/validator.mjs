import { parseM3U } from './parser.mjs';

const VALID_SCHEMES = new Set(['http:', 'https:', 'rtmp:', 'rtmps:', 'rtsp:', 'udp:', 'rtp:', 'mms:', 'mmsh:']);

function validateUrl(rawUrl) {
  if (!rawUrl || !rawUrl.trim()) {
    return { valid: false, reason: 'Empty stream URL' };
  }
  if (/\s/.test(rawUrl)) {
    return { valid: false, reason: 'URL contains unencoded whitespace' };
  }
  try {
    const parsed = new URL(rawUrl);
    if (!VALID_SCHEMES.has(parsed.protocol.toLowerCase())) {
      return { valid: false, reason: `Unsupported URL scheme "${parsed.protocol}"` };
    }
    return { valid: true, protocol: parsed.protocol.toLowerCase() };
  } catch {
    return { valid: false, reason: 'Malformed URL syntax' };
  }
}

export function normalizeUrlKey(rawUrl) {
  return String(rawUrl || '').trim().replace(/\/+$/, '');
}

export function normalizeNameKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Validate an M3U playlist (parsed object or raw string) and return structured diagnostics.
 */
export function validateM3U(input, options = {}) {
  const parsed = typeof input === 'string' ? parseM3U(input, options) : input;
  const errors = [];
  const warnings = [];

  if (!parsed.hasHeader) {
    errors.push({
      code: 'MISSING_HEADER',
      line: 1,
      message: 'Missing required #EXTM3U header on line 1'
    });
  } else if (parsed.headerLineNumber !== 1) {
    warnings.push({
      code: 'MISPLACED_HEADER',
      line: parsed.headerLineNumber,
      message: `#EXTM3U header appears on line ${parsed.headerLineNumber} instead of line 1`
    });
  }

  if (parsed.hasBom) {
    warnings.push({
      code: 'UTF8_BOM',
      line: 1,
      message: 'File begins with UTF-8 BOM (EF BB BF); some strict tvOS/STB parsers reject BOM headers'
    });
  }

  if (parsed.hasCrlf) {
    warnings.push({
      code: 'CRLF_LINE_ENDINGS',
      line: 1,
      message: 'File uses Windows CRLF (\\r\\n) line endings; LF (\\n) is recommended'
    });
  }

  for (const err of parsed.parseErrors) {
    errors.push({
      code: 'SYNTAX_ERROR',
      line: err.line,
      message: err.message
    });
  }

  for (const enc of parsed.encodingIssues) {
    const target = enc.hasReplacementChar ? errors : warnings;
    target.push({
      code: enc.hasReplacementChar ? 'BROKEN_ENCODING' : 'MOJIBAKE_ENCODING',
      line: enc.line,
      message: enc.hasReplacementChar
        ? `Broken UTF-8 replacement character (U+FFFD) on line ${enc.line}: "${enc.sample}"`
        : `Suspected Latin-1/UTF-8 mojibake on line ${enc.line}: "${enc.sample}"`
    });
  }

  const seenUrls = new Map();
  const seenNames = new Map();
  const duplicateUrls = [];
  const duplicateNames = [];
  const missingTvgId = [];
  const missingGroup = [];
  const invalidUrls = [];
  let insecureHttpCount = 0;

  for (const entry of parsed.entries) {
    const urlCheck = validateUrl(entry.url);
    if (!urlCheck.valid) {
      invalidUrls.push({ line: entry.urlLine, title: entry.title, url: entry.url, reason: urlCheck.reason });
      errors.push({
        code: 'INVALID_URL',
        line: entry.urlLine,
        message: `${urlCheck.reason}: ${entry.url}`
      });
    } else if (urlCheck.protocol === 'http:') {
      insecureHttpCount++;
    }

    const urlKey = normalizeUrlKey(entry.url);
    if (seenUrls.has(urlKey)) {
      duplicateUrls.push({
        url: entry.url,
        firstLine: seenUrls.get(urlKey),
        duplicateLine: entry.urlLine,
        title: entry.title
      });
    } else {
      seenUrls.set(urlKey, entry.urlLine);
    }

    const nameKey = normalizeNameKey(entry.title || entry.tvgName);
    if (nameKey) {
      if (seenNames.has(nameKey)) {
        duplicateNames.push({
          name: entry.title || entry.tvgName,
          firstLine: seenNames.get(nameKey),
          duplicateLine: entry.line
        });
      } else {
        seenNames.set(nameKey, entry.line);
      }
    } else {
      warnings.push({
        code: 'MISSING_TITLE',
        line: entry.line,
        message: `Channel at line ${entry.line} has an empty display title`
      });
    }

    if (!entry.tvgId || !entry.tvgId.trim()) {
      missingTvgId.push({ line: entry.line, title: entry.title, group: entry.group });
    }
    if (!entry.group || !entry.group.trim()) {
      missingGroup.push({ line: entry.line, title: entry.title });
    }
  }

  if (duplicateUrls.length > 0) {
    warnings.push({
      code: 'DUPLICATE_URLS',
      line: duplicateUrls[0].duplicateLine,
      count: duplicateUrls.length,
      message: `${duplicateUrls.length} duplicate stream URL(s) detected`
    });
  }

  if (duplicateNames.length > 0) {
    warnings.push({
      code: 'DUPLICATE_NAMES',
      line: duplicateNames[0].duplicateLine,
      count: duplicateNames.length,
      message: `${duplicateNames.length} duplicate channel name(s) detected`
    });
  }

  if (missingTvgId.length > 0) {
    warnings.push({
      code: 'MISSING_TVG_ID',
      line: missingTvgId[0].line,
      count: missingTvgId.length,
      message: `${missingTvgId.length}/${parsed.entries.length} channel(s) missing tvg-id (EPG guide matching impaired)`
    });
  }

  if (missingGroup.length > 0) {
    warnings.push({
      code: 'MISSING_GROUP',
      line: missingGroup[0].line,
      count: missingGroup.length,
      message: `${missingGroup.length}/${parsed.entries.length} channel(s) missing group-title`
    });
  }

  if (insecureHttpCount > 0) {
    warnings.push({
      code: 'INSECURE_HTTP',
      line: 1,
      count: insecureHttpCount,
      message: `${insecureHttpCount}/${parsed.entries.length} stream(s) use plain http:// instead of https://`
    });
  }

  const valid = errors.length === 0 && (!options.strict || warnings.length === 0);

  return {
    valid,
    summary: {
      totalChannels: parsed.entries.length,
      errors: errors.length,
      warnings: warnings.length,
      duplicateUrls: duplicateUrls.length,
      duplicateNames: duplicateNames.length,
      missingTvgId: missingTvgId.length,
      missingGroup: missingGroup.length,
      invalidUrls: invalidUrls.length,
      encodingIssues: parsed.encodingIssues.length,
      insecureHttpCount
    },
    errors,
    warnings,
    details: {
      duplicateUrls,
      duplicateNames,
      missingTvgId,
      invalidUrls,
      encodingIssues: parsed.encodingIssues
    }
  };
}
