export { parseM3U, serializeM3U, parseAttributes, repairMojibake, hasMojibake } from './parser.mjs';
export { validateM3U } from './validator.mjs';
export { cleanM3U, probeStreamUrl } from './cleaner.mjs';
export { parseXMLTV, decodeXmlEntities } from './xmltv.mjs';
export { matchEPG, normalizeChannelLabel, channelSimilarity } from './epg-matcher.mjs';
export { computeStats } from './stats.mjs';
export { readInputText, writeOutputText, isRemoteUrl } from './io.mjs';
export {
  NATIVETV_PRESET_SCHEMA,
  NATIVETV_PRESET_VERSION,
  extractEpgUrlFromM3U,
  buildNativeTVPreset,
  serializeNativeTVPreset
} from './nativetv-export.mjs';
