import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'm3u-doctor.mjs');
const SAMPLE_M3U = path.join(ROOT, 'examples', 'sample.m3u');
const SAMPLE_EPG = path.join(ROOT, 'examples', 'sample-epg.xml');

async function runCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [BIN, ...args], {
      env: { ...process.env, NO_COLOR: '1' }
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

test('CLI --version and --help work cleanly', async () => {
  const v = await runCli(['--version']);
  assert.equal(v.code, 0);
  assert.match(v.stdout.trim(), /^\d+\.\d+\.\d+$/);

  const h = await runCli(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.stdout, /validate/);
  assert.match(h.stdout, /epg-match/);
  assert.match(h.stdout, /--export-nativetv/);
});

test('CLI validate, stats, clean, and epg-match end-to-end on sample fixtures', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'm3u-doctor-cli-'));
  const cleanedPath = path.join(tmpDir, 'clean.m3u');
  const fixedPath = path.join(tmpDir, 'fixed.m3u');

  try {
    // 1. validate --json
    const val = await runCli(['validate', SAMPLE_M3U, '--json']);
    assert.equal(val.code, 0);
    const valJson = JSON.parse(val.stdout);
    assert.equal(valJson.valid, true);
    assert.equal(valJson.summary.totalChannels, 4);
    assert.equal(valJson.summary.missingTvgId, 1);

    // strict mode should exit 1 because of the missing tvg-id warning
    const strictVal = await runCli(['validate', SAMPLE_M3U, '--strict']);
    assert.equal(strictVal.code, 1);

    // 2. stats --json
    const st = await runCli(['stats', SAMPLE_M3U, '--json']);
    assert.equal(st.code, 0);
    const stJson = JSON.parse(st.stdout);
    assert.equal(stJson.summary.totalChannels, 4);
    assert.equal(stJson.summary.totalGroups, 3);

    // 3. clean with filter + sort + output file
    const cl = await runCli([
      'clean',
      SAMPLE_M3U,
      '-o',
      cleanedPath,
      '--dedupe',
      '--sort-groups',
      '--filter-group',
      'Open Cinema|Animation',
      '--json'
    ]);
    assert.equal(cl.code, 0);
    const clJson = JSON.parse(cl.stdout);
    assert.equal(clJson.stats.outputChannels, 3);
    const written = await fs.readFile(cleanedPath, 'utf8');
    assert.match(written, /^#EXTM3U/);

    // 4. epg-match with --write-fixed
    const epg = await runCli([
      'epg-match',
      SAMPLE_M3U,
      SAMPLE_EPG,
      '--write-fixed',
      fixedPath,
      '--json'
    ]);
    assert.equal(epg.code, 0);
    const epgJson = JSON.parse(epg.stdout);
    assert.equal(epgJson.summary.matchRate, 75);
    assert.equal(epgJson.summary.potentialMatchRate, 100);
    const fixedText = await fs.readFile(fixedPath, 'utf8');
    assert.match(fixedText, /tvg-id="tears\.of\.steel\.us"/);

    // 5. clean --export-nativetv with --preset-name and --epg-url
    const cleanPresetPath = path.join(tmpDir, 'cleaned.nativetv');
    const clPreset = await runCli([
      'clean',
      SAMPLE_M3U,
      '--dedupe',
      '--filter-group',
      'Open Cinema|Animation',
      '--export-nativetv',
      cleanPresetPath,
      '--preset-name',
      'Living Room Demo',
      '--epg-url',
      'https://example.org/guide.xml.gz',
      '--json'
    ]);
    assert.equal(clPreset.code, 0);
    const clPresetJson = JSON.parse(clPreset.stdout);
    assert.equal(clPresetJson.exportedNativeTV, cleanPresetPath);
    const presetObj = JSON.parse(await fs.readFile(cleanPresetPath, 'utf8'));
    assert.equal(presetObj.schema, 'com.samuelbinisti.nativeiptv.preset');
    assert.equal(presetObj.version, 1);
    assert.match(presetObj.generatedBy, /^m3u-doctor\/\d+\.\d+\.\d+$/);
    assert.ok(Date.parse(presetObj.createdAt) > 0);
    assert.equal(presetObj.source.name, 'Living Room Demo');
    assert.equal(presetObj.source.kind, 'm3u');
    assert.equal(presetObj.source.url, null);
    assert.equal(presetObj.source.epgURL, 'https://example.org/guide.xml.gz');
    assert.match(presetObj.playlistM3U, /^#EXTM3U\b/);
    assert.equal((presetObj.playlistM3U.match(/^#EXTINF:/gm) || []).length, 3);

    // 6. epg-match --export-nativetv embeds repaired tvg-ids
    const epgPresetPath = path.join(tmpDir, 'epg-repaired.nativetv');
    const epgPreset = await runCli([
      'epg-match',
      SAMPLE_M3U,
      SAMPLE_EPG,
      '--export-nativetv',
      epgPresetPath,
      '--epg-url',
      'https://example.org/sample-epg.xml'
    ]);
    assert.equal(epgPreset.code, 0);
    const epgPresetObj = JSON.parse(await fs.readFile(epgPresetPath, 'utf8'));
    assert.equal(epgPresetObj.schema, 'com.samuelbinisti.nativeiptv.preset');
    assert.equal(epgPresetObj.source.epgURL, 'https://example.org/sample-epg.xml');
    assert.match(epgPresetObj.playlistM3U, /tvg-id="tears\.of\.steel\.us"/);

    // 7. validate --export-nativetv
    const valPresetPath = path.join(tmpDir, 'validated.nativetv');
    const valPreset = await runCli([
      'validate',
      SAMPLE_M3U,
      '--export-nativetv',
      valPresetPath
    ]);
    assert.equal(valPreset.code, 0);
    const valPresetObj = JSON.parse(await fs.readFile(valPresetPath, 'utf8'));
    assert.equal(valPresetObj.schema, 'com.samuelbinisti.nativeiptv.preset');
    assert.equal(valPresetObj.source.name, 'sample');
    assert.equal(valPresetObj.source.epgURL, 'https://example.org/epg.xml');
    assert.match(valPresetObj.playlistM3U, /^#EXTM3U\b/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
