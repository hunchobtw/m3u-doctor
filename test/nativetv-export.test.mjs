import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NATIVETV_PRESET_SCHEMA,
  NATIVETV_PRESET_VERSION,
  extractEpgUrlFromM3U,
  buildNativeTVPreset,
  serializeNativeTVPreset
} from '../src/index.mjs';

test('extractEpgUrlFromM3U reads url-tvg and x-tvg-url headers safely', () => {
  const m3u1 = '#EXTM3U url-tvg="https://epg.example.org/guide.xml.gz,https://backup.example.org/b.xml"\n#EXTINF:-1,Demo\nhttps://cdn.example.org/live.m3u8\n';
  assert.equal(extractEpgUrlFromM3U(m3u1), 'https://epg.example.org/guide.xml.gz');

  const m3u2 = '\uFEFF#EXTM3U x-tvg-url="http://192.168.1.10:8080/xmltv.xml"\n#EXTINF:-1,Local\nhttp://192.168.1.10/ch1.ts\n';
  assert.equal(extractEpgUrlFromM3U(m3u2), 'http://192.168.1.10:8080/xmltv.xml');

  const invalid = '#EXTM3U url-tvg="javascript:alert(1)"\n';
  assert.equal(extractEpgUrlFromM3U(invalid), null);
});

test('buildNativeTVPreset produces valid v1 .nativetv schema payload', () => {
  const m3u = '#EXTM3U url-tvg="https://guide.example.org/epg.xml.gz"\n#EXTINF:-1 tvg-id="demo.1" group-title="Cinema",Sintel 4K\nhttps://streams.example.org/sintel.m3u8\n';
  const preset = buildNativeTVPreset(m3u, {
    version: '1.0.0',
    sourceInput: '/tmp/homelab-channels.m3u8',
    createdAt: '2026-12-22T00:00:00.000Z'
  });

  assert.equal(preset.schema, NATIVETV_PRESET_SCHEMA);
  assert.equal(preset.schema, 'com.samuelbinisti.nativeiptv.preset');
  assert.equal(preset.version, NATIVETV_PRESET_VERSION);
  assert.equal(preset.version, 1);
  assert.equal(preset.generatedBy, 'm3u-doctor/1.0.0');
  assert.equal(preset.createdAt, '2026-12-22T00:00:00.000Z');
  assert.deepEqual(preset.source, {
    name: 'homelab-channels',
    kind: 'm3u',
    url: null,
    epgURL: 'https://guide.example.org/epg.xml.gz'
  });
  assert.equal(preset.playlistM3U, m3u);

  const json = serializeNativeTVPreset(preset);
  assert.ok(json.endsWith('\n'));
  assert.deepEqual(JSON.parse(json), preset);
});

test('buildNativeTVPreset respects explicit presetName, epgUrl, and remote sourceUrl', () => {
  const m3u = '#EXTINF:-1,Tears of Steel\nhttps://streams.example.org/tos.m3u8';
  const preset = buildNativeTVPreset(m3u, {
    version: '1.0.0',
    presetName: 'Apple TV Living Room',
    sourceInput: 'https://provider.example.org/playlist.m3u',
    epgUrl: 'https://provider.example.org/xmltv.xml.gz'
  });

  assert.equal(preset.source.name, 'Apple TV Living Room');
  assert.equal(preset.source.kind, 'm3u');
  assert.equal(preset.source.url, 'https://provider.example.org/playlist.m3u');
  assert.equal(preset.source.epgURL, 'https://provider.example.org/xmltv.xml.gz');
  assert.match(preset.playlistM3U, /^#EXTM3U\n#EXTINF:-1,Tears of Steel\n/);
});
