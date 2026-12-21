import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { cleanM3U } from '../src/cleaner.mjs';
import { parseM3U } from '../src/parser.mjs';

test('cleanM3U filters groups, deduplicates, sorts groups/channels, and fixes mojibake', async () => {
  const badGroup = Buffer.from('Cinéma', 'utf8').toString('latin1');
  const input = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="s2" group-title="Sports",Zeta Sports',
    'https://example.org/s2.m3u8',
    '#EXTINF:-1 tvg-id="s1" group-title="Sports",Alpha Sports',
    'https://example.org/s1.m3u8',
    '#EXTINF:-1 tvg-id="s1-dup" group-title="Sports",Alpha Sports Duplicate URL',
    'https://example.org/s1.m3u8',
    '#EXTINF:-1 tvg-id="n1" group-title="News",Global News',
    'https://example.org/n1.m3u8',
    `#EXTINF:-1 tvg-id="m1" group-title="${badGroup}",Movie 1`,
    'https://example.org/m1.m3u8'
  ].join('\n');

  const res = await cleanM3U(input, {
    dedupe: true,
    sortGroups: true,
    sortChannels: true,
    filterGroup: 'Sports|News|Cinéma'
  });

  assert.equal(res.stats.inputChannels, 5);
  assert.equal(res.stats.removedDuplicates, 1);
  assert.equal(res.stats.outputChannels, 4);

  const outParsed = parseM3U(res.output);
  assert.deepEqual(
    outParsed.entries.map((e) => `${e.group}:${e.title}`),
    [
      'Cinéma:Movie 1',
      'News:Global News',
      'Sports:Alpha Sports',
      'Sports:Zeta Sports'
    ]
  );
});

test('cleanM3U --drop-dead probes live, 405 HEAD->GET fallback, 404 dead, and timeouts', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/alive-head') {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end('#EXTM3U\n');
      return;
    }
    if (req.url === '/get-only') {
      if (req.method === 'HEAD') {
        res.writeHead(405);
        res.end();
        return;
      }
      res.writeHead(206, { 'Content-Type': 'video/mp2t' });
      res.end('ok');
      return;
    }
    if (req.url === '/dead-404') {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    if (req.url === '/hang') {
      // Intentionally hang until timeout
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end();
        }
      }, 2000).unref();
      return;
    }
    res.writeHead(500);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const input = [
      '#EXTM3U',
      '#EXTINF:-1 group-title="Live",Alive HEAD',
      `${base}/alive-head`,
      '#EXTINF:-1 group-title="Live",Alive GET Fallback',
      `${base}/get-only`,
      '#EXTINF:-1 group-title="Live",Dead 404',
      `${base}/dead-404`,
      '#EXTINF:-1 group-title="Live",Slow Timeout',
      `${base}/hang`
    ].join('\n');

    const res = await cleanM3U(input, {
      dropDead: true,
      timeoutMs: 250,
      concurrency: 4
    });

    assert.equal(res.stats.probedUrls, 4);
    assert.equal(res.stats.removedDead, 2);
    assert.equal(res.stats.outputChannels, 2);
    assert.deepEqual(
      res.playlist.entries.map((e) => e.title),
      ['Alive HEAD', 'Alive GET Fallback']
    );
    assert.equal(res.deadStreams.length, 2);
  } finally {
    server.close();
  }
});
