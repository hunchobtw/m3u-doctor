import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { matchEPG, channelSimilarity } from '../src/epg-matcher.mjs';
import { readInputText } from '../src/io.mjs';
import { parseM3U } from '../src/parser.mjs';

test('channelSimilarity normalizes prefixes/suffixes and avoids numeric channel confusion', () => {
  assert.ok(channelSimilarity('US: ESPN 4K HEVC', 'espn.us') >= 0.9);
  assert.ok(channelSimilarity('FR | Arte HD 50fps', 'Arte') >= 0.9);
  assert.ok(channelSimilarity('France 2 HD', 'France 3 HD') < 0.75);
});

test('matchEPG computes match rate, proposes fuzzy matches, and exports fixed M3U', async () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="arte.fr" group-title="FR",Arte HD',
    'https://example.org/arte.m3u8',
    '#EXTINF:-1 tvg-id="FRANCE2.FR" group-title="FR",France 2 FHD',
    'https://example.org/f2.m3u8',
    '#EXTINF:-1 tvg-id="" group-title="Sports",UK: Eurosport 1 4K HEVC',
    'https://example.org/es1.m3u8',
    '#EXTINF:-1 group-title="Misc",Completely Unknown Feed',
    'https://example.org/unknown.m3u8'
  ].join('\n');

  const xmltv = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="arte.fr"><display-name>ARTE &amp; Culture</display-name></channel>
  <channel id="france2.fr"><display-name>France 2</display-name></channel>
  <channel id="eurosport1.uk"><display-name>Eurosport 1</display-name></channel>
  <channel id="unused.ch"><display-name>Orphan Channel</display-name></channel>
  <programme start="20261221120000 +0000" stop="20261221130000 +0000" channel="arte.fr"><title>Doc</title></programme>
  <programme start="20261221120000 +0000" stop="20261221130000 +0000" channel="eurosport1.uk"><title>Match</title></programme>
</tv>`;

  // Also test gzipped XMLTV reading via readInputText
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'm3u-doctor-test-'));
  const gzPath = path.join(tmpDir, 'guide.xml.gz');
  try {
    await fs.writeFile(gzPath, gzipSync(Buffer.from(xmltv, 'utf8')));
    const loadedXml = await readInputText(gzPath);
    assert.equal(loadedXml.wasGzipped, true);

    const res = matchEPG(m3u, loadedXml.text, { threshold: 0.65 });
    assert.equal(res.summary.totalChannels, 4);
    assert.equal(res.summary.matched, 2); // exact + case-insensitive
    assert.equal(res.summary.matchRate, 50);
    assert.equal(res.summary.fuzzySuggestions, 1);
    assert.equal(res.summary.potentialMatchRate, 75);
    assert.equal(res.suggestions[0].candidates[0].xmlId, 'eurosport1.uk');
    assert.ok(res.orphanXmlChannels.some((c) => c.id === 'unused.ch'));

    // Verify fixed M3U applied both case-insensitive normalization & fuzzy suggestion
    const fixedParsed = parseM3U(res.fixedM3U);
    assert.equal(fixedParsed.entries[1].tvgId, 'france2.fr');
    assert.equal(fixedParsed.entries[2].tvgId, 'eurosport1.uk');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
