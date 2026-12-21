import test from 'node:test';
import assert from 'node:assert/strict';
import { parseM3U, serializeM3U, repairMojibake } from '../src/parser.mjs';
import { validateM3U } from '../src/validator.mjs';
import { computeStats } from '../src/stats.mjs';

test('parseM3U parses header attributes, quoted commas, and preserves extra directives', () => {
  const input = [
    '#EXTM3U x-tvg-url="https://epg.example.com/guide.xml.gz"',
    '#EXTINF:-1 tvg-id="ch.news" tvg-name="News, Live" group-title="News, World" tvg-logo="https://img.example.com/n.png",World News 4K',
    '#EXTVLCOPT:http-user-agent=CustomPlayer/1.0',
    'https://cdn.example.com/live/news.m3u8'
  ].join('\n');

  const parsed = parseM3U(input);
  assert.equal(parsed.hasHeader, true);
  assert.equal(parsed.headerAttrs['x-tvg-url'], 'https://epg.example.com/guide.xml.gz');
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].group, 'News, World');
  assert.equal(parsed.entries[0].title, 'World News 4K');
  assert.deepEqual(parsed.entries[0].extras, ['#EXTVLCOPT:http-user-agent=CustomPlayer/1.0']);

  const serialized = serializeM3U(parsed);
  assert.match(serialized, /#EXTM3U x-tvg-url="https:\/\/epg\.example\.com\/guide\.xml\.gz"/);
  assert.match(serialized, /#EXTVLCOPT:http-user-agent=CustomPlayer\/1\.0/);
});

test('validateM3U detects missing header, duplicates, missing tvg-id, invalid URLs, BOM, and mojibake', () => {
  const mojibakeTitle = Buffer.from('Cinéma Français', 'utf8').toString('latin1'); // "CinÃ©ma FranÃ§ais"
  const input = [
    `\uFEFF#EXTINF:-1 tvg-id="" group-title="Movies",${mojibakeTitle}`,
    'http://stream.example.com/1.ts',
    '#EXTINF:-1 tvg-id="dup.1" group-title="Movies",Channel One',
    'http://stream.example.com/1.ts',
    '#EXTINF:-1 tvg-id="dup.2" group-title="Movies",Channel One',
    'not a valid url',
    '#EXTINF:-1 group-title="Broken",Corrupt \uFFFD Name',
    'https://stream.example.com/ok.m3u8'
  ].join('\r\n');

  const report = validateM3U(input);
  assert.equal(report.valid, false);

  const errorCodes = new Set(report.errors.map((e) => e.code));
  const warnCodes = new Set(report.warnings.map((w) => w.code));

  assert.ok(errorCodes.has('MISSING_HEADER'));
  assert.ok(errorCodes.has('INVALID_URL'));
  assert.ok(errorCodes.has('BROKEN_ENCODING'));

  assert.ok(warnCodes.has('UTF8_BOM'));
  assert.ok(warnCodes.has('CRLF_LINE_ENDINGS'));
  assert.ok(warnCodes.has('MOJIBAKE_ENCODING'));
  assert.ok(warnCodes.has('DUPLICATE_URLS'));
  assert.ok(warnCodes.has('DUPLICATE_NAMES'));
  assert.ok(warnCodes.has('MISSING_TVG_ID'));
  assert.ok(warnCodes.has('INSECURE_HTTP'));

  assert.equal(report.summary.duplicateUrls, 1);
  assert.equal(report.summary.duplicateNames, 1);
  assert.equal(repairMojibake(mojibakeTitle), 'Cinéma Français');
});

test('validateM3U passes cleanly on valid UTF-8 LF playlist', () => {
  const input = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="bbb.cc" tvg-logo="https://example.org/bbb.png" group-title="Cinema",Big Buck Bunny 4K',
    'https://example.org/bbb/master.m3u8',
    ''
  ].join('\n');

  const loose = validateM3U(input);
  const strict = validateM3U(input, { strict: true });
  assert.equal(loose.valid, true);
  assert.equal(strict.valid, true);
  assert.equal(strict.errors.length, 0);
  assert.equal(strict.warnings.length, 0);
});

test('computeStats accurately categorizes groups, resolutions, protocols, and formats', () => {
  const input = [
    '#EXTM3U x-tvg-url="https://example.org/epg.xml"',
    '#EXTINF:-1 tvg-id="a" tvg-logo="https://example.org/a.png" catchup="default" group-title="Sports",Arena 4K UHD',
    'https://cdn.example.org/live/arena.m3u8',
    '#EXTINF:-1 tvg-id="b" group-title="Sports",Arena 2 1080p FHD',
    'http://cdn.example.org/live/arena2.ts',
    '#EXTINF:-1 group-title="News",News 720p HD',
    'https://cdn.example.org/movie/123.mkv'
  ].join('\n');

  const stats = computeStats(input);
  assert.equal(stats.summary.totalChannels, 3);
  assert.equal(stats.summary.totalGroups, 2);
  assert.equal(stats.summary.epgCoverage.count, 2);
  assert.equal(stats.summary.logoCoverage.count, 1);
  assert.equal(stats.summary.catchupCoverage.count, 1);
  assert.equal(stats.groups[0].name, 'Sports');
  assert.equal(stats.groups[0].count, 2);
  assert.ok(stats.resolutions.some((r) => r.name === '4K / UHD' && r.count === 1));
  assert.ok(stats.formats.some((f) => f.name === 'HLS (.m3u8)' && f.count === 1));
  assert.ok(stats.formats.some((f) => f.name === 'MPEG-TS (.ts)' && f.count === 1));
});
