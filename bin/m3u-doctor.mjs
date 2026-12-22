#!/usr/bin/env node

import { createRequire } from 'node:module';
import { readInputText, writeOutputText } from '../src/io.mjs';
import { parseM3U } from '../src/parser.mjs';
import { validateM3U } from '../src/validator.mjs';
import { cleanM3U } from '../src/cleaner.mjs';
import { matchEPG } from '../src/epg-matcher.mjs';
import { computeStats } from '../src/stats.mjs';
import { createStyler, renderBarChart } from '../src/format.mjs';
import { buildNativeTVPreset, serializeNativeTVPreset } from '../src/nativetv-export.mjs';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');

const HELP_TEXT = `
m3u-doctor v${pkg.version} — Zero-dependency M3U/M3U8 & XMLTV CLI for IPTV and Homelab setups

USAGE
  m3u-doctor <command> [arguments] [options]

COMMANDS
  validate <file|url|->
      Validate EXTM3U syntax, duplicate URLs/names, missing tvg-id, and broken encodings.
      Options: --strict, --export-nativetv <out.nativetv>, --preset-name <name>, --epg-url <url>, --json, --no-color

  clean <file|url|-> [-o <clean.m3u>]
      Normalize, filter, deduplicate, sort, and optionally live-probe stream URLs.
      Options:
        -o, --output <path>            Write cleaned playlist to file (defaults to stdout)
        --export-nativetv <out>        Export a Native IPTV v1 .nativetv JSON preset file
        --preset-name <name>           Custom source name inside the .nativetv preset
        --epg-url <url>                Optional XMLTV EPG URL embedded in the .nativetv preset
        --dedupe                       Remove duplicate entries
        --dedupe-by <mode>             Deduplication key: url (default), name, or both
        --sort-groups                  Sort entries alphabetically by group-title
        --sort-channels                Sort channel titles alphabetically (within groups if --sort-groups)
        --filter-group <regex>         Keep only matching group-title (case-insensitive regex)
        --exclude-group <regex>        Drop matching group-title (case-insensitive regex)
        --no-fix-encoding              Disable automatic UTF-8 mojibake repair
        --drop-dead                    Probe streams with HTTP HEAD (ranged GET fallback) and drop dead URLs
        --timeout <ms>                 Per-stream probe timeout in ms (default: 3000)
        --concurrency <n>              Parallel stream probes (default: 10)
        --json                         Emit summary report as JSON (requires -o or --export-nativetv)

  epg-match <m3u> <xmltv.xml[.gz]>
      Audit tvg-id match rate against an XMLTV guide and suggest fuzzy channel matches.
      Options:
        --threshold <0..1>             Minimum fuzzy similarity score (default: 0.65)
        --write-fixed <out.m3u>        Save a repaired M3U with suggested tvg-ids applied
        --export-nativetv <out>        Export the EPG-repaired playlist as a .nativetv preset
        --preset-name <name>           Custom source name inside the .nativetv preset
        --epg-url <url>                XMLTV EPG URL embedded in the .nativetv preset
        --json                         Emit machine-readable JSON report

  stats <file|url|->
      Summarize channel counts by group, inferred resolution, protocol, and EPG coverage.
      Options:
        --top <n>                 Max groups shown in breakdown (default: 20)
        --json                    Emit machine-readable JSON report

GLOBAL OPTIONS
  -h, --help                      Show help
  -v, --version                   Show version
  --no-color                      Disable ANSI colors
`;

function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  const VALUE_FLAGS = new Set([
    '-o', '--output',
    '--export-nativetv',
    '--preset-name',
    '--epg-url',
    '--dedupe-by',
    '--filter-group',
    '--exclude-group',
    '--timeout',
    '--concurrency',
    '--threshold',
    '--write-fixed',
    '--top'
  ]);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--') && arg.includes('=')) {
      const eq = arg.indexOf('=');
      flags[arg.slice(0, eq)] = arg.slice(eq + 1);
      continue;
    }
    if (VALUE_FLAGS.has(arg)) {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error(`Missing value for option ${arg}`);
      }
      flags[arg] = next;
      i++;
      continue;
    }
    if (arg.startsWith('-')) {
      flags[arg] = true;
      continue;
    }
    positionals.push(arg);
  }

  return { positionals, flags };
}

async function cmdValidate(positionals, flags) {
  const target = positionals[0];
  if (!target) {
    throw new Error('Usage: m3u-doctor validate <file|url|-> [--strict] [--json]');
  }
  const strict = Boolean(flags['--strict']);
  const asJson = Boolean(flags['--json']);
  const exportNativeTvPath = flags['--export-nativetv'] || null;
  const styler = createStyler(Boolean(flags['--no-color']));

  const input = await readInputText(target);
  const parsed = parseM3U(input.text, { hasBom: input.hasBom });
  const result = validateM3U(parsed, { strict });

  if (exportNativeTvPath) {
    const preset = buildNativeTVPreset(input.text, {
      version: pkg.version,
      presetName: flags['--preset-name'] || null,
      sourceInput: input.source,
      epgUrl: flags['--epg-url'] || null
    });
    await writeOutputText(exportNativeTvPath, serializeNativeTVPreset(preset));
  }

  if (asJson) {
    process.stdout.write(
      `${JSON.stringify(
        { source: input.source, ...(exportNativeTvPath ? { exportedNativeTV: exportNativeTvPath } : {}), ...result },
        null,
        2
      )}\n`
    );
    return result.valid ? 0 : 1;
  }

  const badge = result.valid ? styler.green('PASS') : styler.red('FAIL');
  console.log(`${styler.bold('m3u-doctor validate')} ${styler.dim(input.source)}  [${badge}]`);
  console.log(
    `Channels: ${styler.bold(result.summary.totalChannels)}  |  Errors: ${
      result.summary.errors ? styler.red(result.summary.errors) : styler.green(0)
    }  |  Warnings: ${
      result.summary.warnings ? styler.yellow(result.summary.warnings) : styler.green(0)
    }`
  );

  if (result.errors.length > 0) {
    console.log(`\n${styler.red(styler.bold('Errors:'))}`);
    for (const err of result.errors.slice(0, 25)) {
      console.log(`  ${styler.red('✖')} [line ${err.line}] (${err.code}) ${err.message}`);
    }
    if (result.errors.length > 25) {
      console.log(styler.dim(`  ... and ${result.errors.length - 25} more error(s)`));
    }
  }

  if (result.warnings.length > 0) {
    console.log(`\n${styler.yellow(styler.bold('Warnings:'))}`);
    for (const warn of result.warnings.slice(0, 25)) {
      console.log(`  ${styler.yellow('▲')} [line ${warn.line}] (${warn.code}) ${warn.message}`);
    }
    if (result.warnings.length > 25) {
      console.log(styler.dim(`  ... and ${result.warnings.length - 25} more warning(s)`));
    }
  }

  if (result.details.duplicateUrls.length > 0) {
    console.log(`\n${styler.bold('Duplicate URLs (first 10):')}`);
    for (const d of result.details.duplicateUrls.slice(0, 10)) {
      console.log(`  - line ${d.duplicateLine} duplicates line ${d.firstLine}: ${d.title || '(untitled)'} (${d.url})`);
    }
  }

  if (exportNativeTvPath) {
    console.log(`\n${styler.green('✔')} Exported Native IPTV preset to ${styler.bold(exportNativeTvPath)}`);
  }

  return result.valid ? 0 : 1;
}

async function cmdClean(positionals, flags) {
  const target = positionals[0];
  if (!target) {
    throw new Error('Usage: m3u-doctor clean <file|url|-> [-o clean.m3u] [options]');
  }
  const outputPath = flags['-o'] ?? flags['--output'] ?? null;
  const exportNativeTvPath = flags['--export-nativetv'] || null;
  const asJson = Boolean(flags['--json']);
  const styler = createStyler(Boolean(flags['--no-color']));

  const timeoutMs = flags['--timeout'] ? Number(flags['--timeout']) : 3000;
  const concurrency = flags['--concurrency'] ? Number(flags['--concurrency']) : 10;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('--timeout must be a positive integer (milliseconds)');
  }
  if (!Number.isFinite(concurrency) || concurrency <= 0) {
    throw new Error('--concurrency must be a positive integer');
  }

  const input = await readInputText(target);
  const result = await cleanM3U(input.text, {
    dedupe: Boolean(flags['--dedupe']),
    dedupeBy: flags['--dedupe-by'] || 'url',
    sortGroups: Boolean(flags['--sort-groups']),
    sortChannels: Boolean(flags['--sort-channels']),
    filterGroup: flags['--filter-group'] || null,
    excludeGroup: flags['--exclude-group'] || null,
    fixEncoding: !flags['--no-fix-encoding'],
    dropDead: Boolean(flags['--drop-dead']),
    timeoutMs,
    concurrency
  });

  if (outputPath) {
    await writeOutputText(outputPath, result.output);
  }
  if (exportNativeTvPath) {
    const preset = buildNativeTVPreset(result.output, {
      version: pkg.version,
      presetName: flags['--preset-name'] || null,
      sourceInput: input.source,
      epgUrl: flags['--epg-url'] || null
    });
    await writeOutputText(exportNativeTvPath, serializeNativeTVPreset(preset));
  }
  if (!outputPath && !exportNativeTvPath && !asJson) {
    process.stdout.write(result.output);
    return 0;
  }

  if (asJson) {
    process.stdout.write(
      `${JSON.stringify(
        {
          source: input.source,
          outputPath,
          ...(exportNativeTvPath ? { exportedNativeTV: exportNativeTvPath } : {}),
          stats: result.stats,
          deadStreams: result.deadStreams
        },
        null,
        2
      )}\n`
    );
    return 0;
  }

  const destLabel = outputPath || exportNativeTvPath;
  console.log(`${styler.bold('m3u-doctor clean')} ${styler.dim(input.source)} → ${styler.green(destLabel)}`);
  console.log(`  Input channels      : ${result.stats.inputChannels}`);
  console.log(`  Removed by filter   : ${result.stats.removedByFilter}`);
  console.log(`  Removed by exclude  : ${result.stats.removedByExclude}`);
  console.log(`  Removed duplicates  : ${result.stats.removedDuplicates}`);
  if (flags['--drop-dead']) {
    console.log(`  Probed unique URLs  : ${result.stats.probedUrls}`);
    console.log(`  Removed dead URLs   : ${result.stats.removedDead}`);
  }
  console.log(`  ${styler.bold('Output channels')}     : ${styler.green(result.stats.outputChannels)}`);
  if (exportNativeTvPath) {
    console.log(`  ${styler.green('✔')} Native IPTV preset : ${styler.bold(exportNativeTvPath)}`);
  }
  return 0;
}

async function cmdEpgMatch(positionals, flags) {
  const [m3uTarget, xmlTarget] = positionals;
  if (!m3uTarget || !xmlTarget) {
    throw new Error('Usage: m3u-doctor epg-match <playlist.m3u> <guide.xml[.gz]> [--threshold 0.65] [--write-fixed out.m3u]');
  }
  const threshold = flags['--threshold'] ? Number(flags['--threshold']) : 0.65;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error('--threshold must be a number between 0 and 1');
  }
  const asJson = Boolean(flags['--json']);
  const writeFixedPath = flags['--write-fixed'] || null;
  const exportNativeTvPath = flags['--export-nativetv'] || null;
  const styler = createStyler(Boolean(flags['--no-color']));

  const [m3uInput, xmlInput] = await Promise.all([
    readInputText(m3uTarget),
    readInputText(xmlTarget)
  ]);

  const result = matchEPG(m3uInput.text, xmlInput.text, { threshold });

  if (writeFixedPath) {
    await writeOutputText(writeFixedPath, result.fixedM3U);
  }
  if (exportNativeTvPath) {
    const preset = buildNativeTVPreset(result.fixedM3U, {
      version: pkg.version,
      presetName: flags['--preset-name'] || null,
      sourceInput: m3uInput.source,
      epgUrl: flags['--epg-url'] || xmlInput.source
    });
    await writeOutputText(exportNativeTvPath, serializeNativeTVPreset(preset));
  }

  if (asJson) {
    const { fixedM3U, ...payload } = result;
    process.stdout.write(
      `${JSON.stringify(
        {
          m3u: m3uInput.source,
          xmltv: xmlInput.source,
          wroteFixed: writeFixedPath,
          ...(exportNativeTvPath ? { exportedNativeTV: exportNativeTvPath } : {}),
          ...payload
        },
        null,
        2
      )}\n`
    );
    return 0;
  }

  const rateColor =
    result.summary.matchRate >= 85 ? styler.green : result.summary.matchRate >= 50 ? styler.yellow : styler.red;
  console.log(`${styler.bold('m3u-doctor epg-match')}`);
  console.log(`  Playlist  : ${styler.dim(m3uInput.source)} (${result.summary.totalChannels} channels)`);
  console.log(`  XMLTV     : ${styler.dim(xmlInput.source)} (${result.summary.xmltvChannels} channels, ${result.summary.xmltvProgrammes} programmes)`);
  console.log(
    `  Match rate: ${rateColor(styler.bold(`${result.summary.matchRate}%`))} (${result.summary.matched}/${result.summary.totalChannels} matched; ${result.summary.matchedWithProgrammes} with programmes)`
  );
  if (result.summary.fuzzySuggestions > 0) {
    console.log(
      `  Potential : ${styler.cyan(`${result.summary.potentialMatchRate}%`)} after applying ${result.summary.fuzzySuggestions} fuzzy suggestion(s)`
    );
  }

  if (result.suggestions.length > 0) {
    console.log(`\n${styler.bold('Fuzzy Match Suggestions:')}`);
    for (const s of result.suggestions.slice(0, 30)) {
      const top = s.candidates[0];
      const current = s.currentTvgId ? styler.dim(` (was "${s.currentTvgId}")`) : styler.dim(' (missing tvg-id)');
      console.log(
        `  [line ${s.line}] ${styler.bold(s.title)}${current} → ${styler.green(top.xmlId)} ${styler.cyan(`(${Math.round(top.score * 100)}%)`)} [${top.programmes} progs]`
      );
    }
  }

  const stillMissing = result.unmatched.filter((u) => !u.bestSuggestion);
  if (stillMissing.length > 0) {
    console.log(`\n${styler.yellow(styler.bold(`Unmatched Without Suggestion (${stillMissing.length}):`))}`);
    for (const u of stillMissing.slice(0, 15)) {
      console.log(`  - [line ${u.line}] ${u.title || '(untitled)'} ${u.group ? styler.dim(`[${u.group}]`) : ''}`);
    }
  }

  if (writeFixedPath) {
    console.log(`\n${styler.green('✔')} Wrote EPG-repaired playlist to ${styler.bold(writeFixedPath)}`);
  }
  if (exportNativeTvPath) {
    console.log(`${writeFixedPath ? '' : '\n'}${styler.green('✔')} Exported Native IPTV preset to ${styler.bold(exportNativeTvPath)}`);
  }

  return 0;
}

async function cmdStats(positionals, flags) {
  const target = positionals[0];
  if (!target) {
    throw new Error('Usage: m3u-doctor stats <file|url|-> [--top 20] [--json]');
  }
  const top = flags['--top'] ? Number(flags['--top']) : 20;
  const asJson = Boolean(flags['--json']);
  const styler = createStyler(Boolean(flags['--no-color']));

  const input = await readInputText(target);
  const result = computeStats(input.text, { top });

  if (asJson) {
    process.stdout.write(`${JSON.stringify({ source: input.source, ...result }, null, 2)}\n`);
    return 0;
  }

  const s = result.summary;
  console.log(`${styler.bold('m3u-doctor stats')} ${styler.dim(input.source)}`);
  console.log(
    `  Channels: ${styler.bold(s.totalChannels)}  |  Unique URLs: ${s.uniqueUrls}  |  Groups: ${s.totalGroups}`
  );
  console.log(
    `  Coverage: tvg-id ${styler.cyan(`${s.epgCoverage.percent}%`)} (${s.epgCoverage.count})  |  logos ${styler.cyan(`${s.logoCoverage.percent}%`)}  |  catch-up ${styler.cyan(`${s.catchupCoverage.percent}%`)}`
  );

  console.log(`\n${styler.bold(`Top Groups (${result.groups.length}/${result.allGroupsCount}):`)}`);
  console.log(renderBarChart(result.groups, s.totalChannels, styler));

  console.log(`\n${styler.bold('Inferred Resolutions:')}`);
  console.log(renderBarChart(result.resolutions, s.totalChannels, styler, 18));

  console.log(`\n${styler.bold('Protocols:')}`);
  console.log(renderBarChart(result.protocols, s.totalChannels, styler, 18));

  console.log(`\n${styler.bold('Stream Formats:')}`);
  console.log(renderBarChart(result.formats, s.totalChannels, styler, 22));

  return 0;
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));

  if (flags['-v'] || flags['--version']) {
    console.log(pkg.version);
    process.exit(0);
  }
  if (flags['-h'] || flags['--help'] || positionals.length === 0) {
    console.log(HELP_TEXT.trim());
    process.exit(0);
  }

  const [cmd, ...rest] = positionals;
  let exitCode = 0;

  switch (cmd) {
    case 'validate':
      exitCode = await cmdValidate(rest, flags);
      break;
    case 'clean':
      exitCode = await cmdClean(rest, flags);
      break;
    case 'epg-match':
      exitCode = await cmdEpgMatch(rest, flags);
      break;
    case 'stats':
      exitCode = await cmdStats(rest, flags);
      break;
    default:
      console.error(`Unknown command: "${cmd}". Run "m3u-doctor --help" for usage.`);
      process.exit(2);
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
