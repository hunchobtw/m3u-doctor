/**
 * Zero-dependency XMLTV parser supporting .xml (and .xml.gz when read via io.mjs).
 * Extracts <channel id="...">, <display-name>, and <programme channel="..."> coverage counts.
 */

const ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'"
};

export function decodeXmlEntities(str) {
  if (!str || !str.includes('&')) return str || '';
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, code) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const cp = parseInt(code.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    if (code.startsWith('#')) {
      const cp = parseInt(code.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
    }
    return ENTITY_MAP[code] ?? match;
  });
}

export function parseXMLTV(xmlText) {
  const text = String(xmlText ?? '');
  const channels = new Map();
  const programmeCounts = new Map();

  // Match <channel id="...">...</channel> and self-closing <channel id="..." />
  const channelRe = /<channel\b[^>]*\bid=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/channel>|<channel\b[^>]*\bid=(["'])(.*?)\4[^>]*\/>/gi;
  let match;
  while ((match = channelRe.exec(text)) !== null) {
    const id = decodeXmlEntities((match[2] ?? match[5] ?? '').trim());
    const inner = match[3] ?? '';
    if (!id) continue;

    const displayNames = [];
    const nameRe = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi;
    let nameMatch;
    while ((nameMatch = nameRe.exec(inner)) !== null) {
      const name = decodeXmlEntities(nameMatch[1].trim());
      if (name && !displayNames.includes(name)) {
        displayNames.push(name);
      }
    }

    const iconMatch = /<icon\b[^>]*\bsrc=(["'])(.*?)\1/i.exec(inner);
    const existing = channels.get(id);
    if (existing) {
      for (const dn of displayNames) {
        if (!existing.displayNames.includes(dn)) existing.displayNames.push(dn);
      }
    } else {
      channels.set(id, {
        id,
        displayNames,
        icon: iconMatch ? decodeXmlEntities(iconMatch[2]) : ''
      });
    }
  }

  // Count <programme ... channel="..."> entries
  const progRe = /<programme\b[^>]*\bchannel=(["'])(.*?)\1/gi;
  let totalProgrammes = 0;
  while ((match = progRe.exec(text)) !== null) {
    const cid = decodeXmlEntities(match[2].trim());
    if (!cid) continue;
    totalProgrammes++;
    programmeCounts.set(cid, (programmeCounts.get(cid) || 0) + 1);
  }

  return {
    channels,
    programmeCounts,
    channelCount: channels.size,
    totalProgrammes
  };
}
