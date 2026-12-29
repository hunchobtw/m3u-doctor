# m3u-doctor

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](#)

A fast, **zero-dependency** Node.js CLI to **validate, clean, deduplicate, live-probe, analyze, and XMLTV EPG-match** `.m3u` / `.m3u8` playlists locally — built for IPTV, Homelab, Dispatcharr, Threadfin, Plex/Jellyfin Live TV, Apple TV, and Android TV power users.

Everything runs **100% locally** on your machine. Your playlists and credentials never leave your network.

---

## Features

- **`validate`** — Audits `#EXTM3U` syntax, UTF-8 BOM/CRLF pitfalls, mojibake & broken encodings (`U+FFFD`), duplicate URLs & channel names, missing `tvg-id` / `group-title`, and malformed URLs. Supports local files, `.gz`, `stdin`, and HTTP(S) URLs.
- **`clean`** — Filters groups via include/exclude regex (`--filter-group`, `--exclude-group`), deduplicates by URL/name/both (`--dedupe`), sorts groups & channels (`--sort-groups`, `--sort-channels`), repairs Latin-1/UTF-8 mojibake, preserves `#EXTVLCOPT` / `#KODIPROP` directives, optionally checks stream liveness (`--drop-dead`) with HTTP `HEAD` + ranged `GET` fallback, and exports ready-to-import **`.nativetv`** presets (`--export-nativetv`).
- **`epg-match`** — Parses `.xml` and gzipped `.xml.gz` XMLTV guides natively (no `libxml2` needed), computes exact & case-insensitive `tvg-id` coverage, ranks **fuzzy channel match suggestions**, and can export a repaired `.m3u` (`--write-fixed`) or `.nativetv` preset (`--export-nativetv`).
- **`stats`** — Generates instant ASCII bar charts and JSON telemetry by group, inferred resolution (`4K/UHD`, `1080p`, `720p`, `SD`), protocol (`https`/`http`/`rtsp`), stream container (`.m3u8`, `.ts`, VOD), and EPG/logo/catch-up coverage.
- **Scriptable & CI-ready** — Every command supports `--json` and deterministic exit codes (`0` pass, `1` errors / `--strict` warnings).

---

## Installation

### Run instantly with `npx`
```bash
npx m3u-doctor stats playlist.m3u
```

### Install globally via npm
```bash
npm install -g m3u-doctor
```

### Install via Homebrew Tap (macOS / Linux)
```bash
brew tap hunchobtw/tap
brew install m3u-doctor
```
*(Formula included in [`homebrew/m3u-doctor.rb`](./homebrew/m3u-doctor.rb).)*

---

## Quick Start & Examples

### 1. Validate a playlist (local file, gzipped file, stdin, or URL)
```bash
m3u-doctor validate playlist.m3u
m3u-doctor validate https://example.org/playlist.m3u --strict --json
```

```text
m3u-doctor validate examples/sample.m3u  [PASS]
Channels: 4  |  Errors: 0  |  Warnings: 1

Warnings:
  ▲ [line 6] (MISSING_TVG_ID) 1/4 channel(s) missing tvg-id (EPG guide matching impaired)
```

### 2. Clean, filter, deduplicate, sort & drop dead streams
```bash
m3u-doctor clean raw.m3u -o clean.m3u \
  --dedupe \
  --sort-groups \
  --sort-channels \
  --filter-group "Sports|News|Cinema" \
  --drop-dead \
  --timeout 3000 \
  --concurrency 12
```

> **Tip:** Many IPTV/HLS origins reject HTTP `HEAD` with `403` or `405`. When `--drop-dead` encounters `403`/`405`/`501`, `m3u-doctor` automatically retries with a tiny ranged `GET` (`Range: bytes=0-1023`) and cancels the body stream immediately so live streams never hang.

### 3. Audit & auto-repair XMLTV EPG matching (`.xml` and `.xml.gz`)
```bash
m3u-doctor epg-match playlist.m3u guide.xml.gz --threshold 0.65 --write-fixed fixed.m3u
```

```text
m3u-doctor epg-match
  Playlist  : examples/sample.m3u (4 channels)
  XMLTV     : examples/sample-epg.xml (5 channels, 4 programmes)
  Match rate: 75% (3/4 matched; 3 with programmes)
  Potential : 100% after applying 1 fuzzy suggestion(s)

Fuzzy Match Suggestions:
  [line 6] US: Tears of Steel HD (missing tvg-id) → tears.of.steel.us (100%) [1 progs]

✔ Wrote EPG-repaired playlist to fixed.m3u
```

### 4. Inspect playlist stats
```bash
m3u-doctor stats playlist.m3u --top 15
```

```text
m3u-doctor stats examples/sample.m3u
  Channels: 4  |  Unique URLs: 4  |  Groups: 3
  Coverage: tvg-id 75% (3)  |  logos 75%  |  catch-up 0%

Top Groups (3/3):
  Open Cinema        ████████████████████      2 ( 50.0%)
  Animation          ██████████░░░░░░░░░░      1 ( 25.0%)
  Reference Streams  ██████████░░░░░░░░░░      1 ( 25.0%)
```

### 5. Export a `.nativetv` preset for Native IPTV (Apple TV, iOS & macOS)
```bash
m3u-doctor clean raw.m3u \
  --dedupe \
  --sort-groups \
  --export-nativetv living-room.nativetv \
  --preset-name "Living Room TV" \
  --epg-url "https://example.org/guide.xml.gz"
```

`--export-nativetv <out.nativetv>` also works with `validate` and `epg-match` (embedding the EPG-repaired M3U directly). It writes a schema v1 JSON file (`com.samuelbinisti.nativeiptv.preset`) containing `source` metadata and the cleaned `playlistM3U` — open it directly with Native IPTV on Mac, iPhone, or iPad (and sync via private E2EE iCloud to Apple TV 4K).

---

## Programmatic API (ESM)

You can also use `m3u-doctor` directly from Node.js scripts or Homelab cron jobs:

```js
import { parseM3U, validateM3U, cleanM3U, matchEPG, computeStats, buildNativeTVPreset } from 'm3u-doctor';

const report = validateM3U(m3uString);
const { output, stats } = await cleanM3U(m3uString, {
  dedupe: true,
  sortGroups: true,
  filterGroup: 'Sports|News'
});
const epg = matchEPG(output, xmltvString, { threshold: 0.7 });
const preset = buildNativeTVPreset(epg.fixedM3U, {
  presetName: 'Homelab TV',
  epgUrl: 'https://example.org/guide.xml.gz'
});
```

---

## Works great with Native IPTV (Apple & Android)

Once your playlist and XMLTV EPG are clean, you can load them directly into any strict BYOP player — including **[Native IPTV](https://nativetv.app/)** on **Apple TV 4K, iPhone, iPad & Mac** ([App Store `id6810691537`](https://apps.apple.com/app/id6810691537)) and **Android, Android TV & Google TV** ([Google Play `com.samuelbinisti.nativeiptv`](https://play.google.com/store/apps/details?id=com.samuelbinisti.nativeiptv)):

- **Zero publisher servers**: playlists and credentials stay local on your devices (Apple Keychain / private E2EE iCloud on Apple platforms, plus portable `.nibackup` export/import across Apple and Android / Android TV).
- **8 unified protocols**: M3U/M3U8 + XMLTV `.gz`, Xtream Codes, Plex, Jellyfin, Emby, SMBv3 NAS, WebDAV, FTP/DLNA.
- **Need browser-based tools?** Try the 16 free, 100% client-side web utilities at **[nativetv.app/tools/](https://nativetv.app/tools/)** (M3U Validator, Merger & Editor, EPG Matcher, XMLTV Timezone Shifter, M3U8 & HLS Stream Tester, Catch-Up & Timeshift Tester, Apple TV 4K Codec Checker, [NAS SMBv3/WebDAV URL Builder](https://nativetv.app/tools/nas-smb-url-builder/), and [5-Year Media Player Cost Calculator](https://nativetv.app/tools/player-cost-calculator/)).

*(Strict BYOP: `m3u-doctor` and Native IPTV are media utilities only and never provide, host, or recommend TV channels, streams, or playlists.)*

---

## Development & Tests

```bash
npm test
npm run smoke
```

## License

[MIT](./LICENSE) © 2026 Samuel Binisti
