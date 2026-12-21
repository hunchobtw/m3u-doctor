import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

const URL_RE = /^https?:\/\//i;

export function isRemoteUrl(target) {
  return URL_RE.test(String(target || '').trim());
}

function isGzipBuffer(buf) {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

/**
 * Load UTF-8 text from a local path, gzipped file, stdin ("-"), or HTTP(S) URL.
 * Returns raw buffer metadata alongside decoded text so validators can inspect BOM/encoding.
 */
export async function readInputText(target, options = {}) {
  const timeoutMs = options.timeoutMs ?? 20000;
  let buffer;
  let source = target;

  if (target === '-') {
    const chunks = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    buffer = Buffer.concat(chunks);
    source = 'stdin';
  } else if (isRemoteUrl(target)) {
    const res = await fetch(target, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'm3u-doctor/1.0 (+https://github.com/hunchobtw/m3u-doctor)'
      }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText} while fetching ${target}`);
    }
    const ab = await res.arrayBuffer();
    buffer = Buffer.from(ab);
  } else {
    buffer = await fs.readFile(target);
  }

  let wasGzipped = false;
  if (isGzipBuffer(buffer)) {
    buffer = gunzipSync(buffer);
    wasGzipped = true;
  }

  const hasBom = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  const text = buffer.toString('utf8');

  return {
    source,
    text,
    byteLength: buffer.length,
    hasBom,
    wasGzipped
  };
}

export async function writeOutputText(outputPath, content) {
  if (!outputPath || outputPath === '-') {
    process.stdout.write(content);
    return;
  }
  await fs.writeFile(outputPath, content, 'utf8');
}
