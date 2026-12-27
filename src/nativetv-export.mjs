import path from 'node:path';
import { isRemoteUrl } from './io.mjs';

export const NATIVETV_PRESET_SCHEMA = 'com.samuelbinisti.nativeiptv.preset';
export const NATIVETV_PRESET_VERSION = 1;

function validateHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function extractEpgUrlFromM3U(playlistM3U) {
  if (typeof playlistM3U !== 'string' || !playlistM3U.trim()) return null;
  const firstLine = playlistM3U.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || '';
  if (!/^#EXTM3U/i.test(firstLine)) return null;
  const match = firstLine.match(/(?:url-tvg|x-tvg-url)="([^"]+)"/i);
  if (!match || !match[1]) return null;
  const firstUrl = match[1].split(',')[0].trim();
  return validateHttpUrl(firstUrl);
}

function derivePresetName(sourceInput) {
  if (typeof sourceInput !== 'string' || !sourceInput.trim() || sourceInput === 'stdin' || sourceInput === '-') {
    return 'm3u-doctor Playlist';
  }
  const trimmed = sourceInput.trim();
  if (isRemoteUrl(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.hostname || 'm3u-doctor Playlist';
    } catch {
      return 'm3u-doctor Playlist';
    }
  }
  const base = path
    .basename(trimmed)
    .replace(/\.(?:gz|m3u8|m3u)$/gi, '')
    .replace(/\.(?:m3u8|m3u)$/gi, '')
    .trim();
  return base || 'm3u-doctor Playlist';
}

function normalizePlaylistM3U(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!clean) return '#EXTM3U\n';
  if (/^#EXTM3U\b/i.test(clean)) {
    return `${clean}\n`;
  }
  return `#EXTM3U\n${clean}\n`;
}

/**
 * Build a Native IPTV `.nativetv` preset payload (schema v1).
 *
 * @param {string} playlistM3U
 * @param {{
 *   version?: string,
 *   createdAt?: string,
 *   presetName?: string | null,
 *   sourceInput?: string | null,
 *   sourceUrl?: string | null,
 *   epgUrl?: string | null
 * }} [options]
 */
export function buildNativeTVPreset(playlistM3U, options = {}) {
  const normalizedM3U = normalizePlaylistM3U(playlistM3U);
  const version = options.version || '1.1.0';
  const createdAt = options.createdAt || new Date().toISOString();

  const presetName =
    typeof options.presetName === 'string' && options.presetName.trim()
      ? options.presetName.trim()
      : derivePresetName(options.sourceInput);

  const sourceUrl =
    validateHttpUrl(options.sourceUrl) ??
    (isRemoteUrl(options.sourceInput) ? validateHttpUrl(options.sourceInput) : null);

  const epgURL =
    validateHttpUrl(options.epgUrl) ??
    extractEpgUrlFromM3U(normalizedM3U) ??
    null;

  return {
    schema: NATIVETV_PRESET_SCHEMA,
    version: NATIVETV_PRESET_VERSION,
    generatedBy: `m3u-doctor/${version}`,
    createdAt,
    source: {
      name: presetName,
      kind: 'm3u',
      url: sourceUrl,
      epgURL
    },
    playlistM3U: normalizedM3U
  };
}

export function serializeNativeTVPreset(preset) {
  return `${JSON.stringify(preset, null, 2)}\n`;
}
