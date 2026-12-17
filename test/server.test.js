import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createAppServer } from '../src/web/server.js';

async function startServer(t, client = {}) {
  const server = createAppServer({ client });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('website serves its assets without exposing the APK or client source', async (t) => {
  const origin = await startServer(t);
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /Your front row/);
  for (const path of ['/app.js', '/styles.css', '/player.js', '/stadium.svg']) {
    const asset = await fetch(`${origin}${path}`);
    assert.equal(asset.status, 200, path);
    await asset.arrayBuffer();
  }
  for (const path of ['/yatv.apk', '/src/client.js', '/package.json', '/..%2fsrc%2fclient.js']) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 404, path);
    await response.text();
  }
});

test('web API passes fresh requests and response wrappers through the client', async (t) => {
  let calls = 0;
  const origin = await startServer(t, {
    events: async ({ signal }) => {
      assert.ok(signal instanceof AbortSignal);
      return { data: [{ id: ++calls }], extra: 'preserved' };
    },
    categoryChannels: async (id) => ({ data: [{ id: `channel-${id}` }] }),
    search: async (query) => ({ data: [{ name: query }] }),
  });
  assert.deepEqual(await (await fetch(`${origin}/api/events`)).json(), { data: [{ id: 1 }], extra: 'preserved' });
  assert.deepEqual(await (await fetch(`${origin}/api/events`)).json(), { data: [{ id: 2 }], extra: 'preserved' });
  assert.deepEqual(await (await fetch(`${origin}/api/categories/4/channels`)).json(), { data: [{ id: 'channel-4' }] });
  assert.deepEqual(await (await fetch(`${origin}/api/search?query=football+%26+news`)).json(), { data: [{ name: 'football & news' }] });
});

test('web API rejects invalid routes, search inputs, and write methods', async (t) => {
  const origin = await startServer(t);
  for (const path of ['/api/search', '/api/search?query=+', '/api/channel/%zz', '/api/channel/a%2fb']) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 400, path);
    await response.text();
  }
  const response = await fetch(`${origin}/api/events`, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
  await response.text();
});

test('upstream errors become a useful message without exposing remote HTML', async (t) => {
  const origin = await startServer(t, {
    channel: async () => { throw Object.assign(new Error('upstream denied request'), { status: 403, body: '<script>private content</script>' }); },
  });
  const response = await fetch(`${origin}/api/channel/1`);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'This stream is unavailable right now. Try another channel or check back later.' });
});

test('sports playlist refreshes the catalog, follows nested groups, and excludes entertainment', async (t) => {
  let requests = 0;
  const origin = await startServer(t, {
    categories: async ({ signal }) => {
      assert.ok(signal instanceof AbortSignal);
      requests += 1;
      return { data: [
        { id: '4', name: 'beIN SPORTS (1080P)', child_count: 0 },
        { id: '5', name: 'beIN SPORTS (720P)', child_count: 0 },
        { id: '9', name: 'ARABIC CHANNELS', child_count: 1 },
        { id: '8', name: 'beIN ENTERTAINMENT', child_count: 0 },
      ] };
    },
    category: async (id) => {
      assert.equal(id, '9');
      return { data: [{ id: '20', name: 'UEA', child_count: 0 }, { id: '9', name: 'Cycle', child_count: 1 }] };
    },
    categoryChannels: async (id) => ({ data: {
      4: [{ id: '1424', name: `beIN SPORTS ${requests}`, logo: 'https://images.example/logo.png' }, { id: '1425', name: 'Hidden sport', is_hide: '1' }],
      5: [{ id: '4', name: 'beIN SPORTS 1' }],
      8: [{ id: '60', name: 'beIN Movies' }, { id: '61', name: 'beIN Jeem' }],
      20: [{ id: '672', name: 'Dubai Sports 1' }, { id: '672', name: 'Dubai Sports 1 duplicate' }, { id: '663', name: 'Abu Dhabi TV' }],
    }[id] }),
    channel: async () => { assert.fail('Downloading a playlist must not prefetch expiring stream URLs.'); },
  });

  const response = await fetch(`${origin}/api/playlist.m3u`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/vnd\.apple\.mpegurl/);
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="yatv-sports.m3u"');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const playlist = await response.text();
  assert.ok(playlist.startsWith('#EXTM3U\n'));
  assert.equal(playlist.split('\n').filter((line) => line.startsWith('#EXTINF:')).length, 3);
  assert.ok(playlist.includes(`\n${origin}/api/channel/1424/stream.m3u8\n`));
  assert.match(playlist, /tvg-logo="https:\/\/images\.example\/logo.png" group-title="beIN SPORTS \(1080P\)"/);
  assert.match(playlist, /group-title="ARABIC CHANNELS \/ UEA",Dubai Sports 1/);
  assert.doesNotMatch(playlist, /Movies|Jeem|Abu Dhabi|Hidden|duplicate/);
  assert.match(await (await fetch(`${origin}/api/playlist.m3u`)).text(), /beIN SPORTS 2/);
  assert.equal(requests, 2);
});

test('a playlist follows a single parent, bounds catalog requests, and sanitizes metadata', async (t) => {
  let active = 0;
  let peak = 0;
  const origin = await startServer(t, {
    categories: async () => [{ id: 'root', name: 'Countries', child_count: 7 }],
    category: async () => ({ data: Array.from({ length: 7 }, (_, id) => ({ id: String(id), name: `Country ${id}`, child_count: 0 })) }),
    categoryChannels: async (id) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setImmediate(resolve));
      active -= 1;
      return { data: [
        { id, name: 'Sports "HD"\r\n#EXTINF:-1,Injected', logo: 'javascript:alert(1)' },
        { id: `show-${id}`, name: 'General TV' },
      ] };
    },
  });
  const response = await fetch(`${origin}/api/playlist.m3u`);
  const playlist = await response.text();
  assert.equal(response.status, 200);
  assert.equal(playlist.split('\n').filter((line) => line.startsWith('#EXTINF:')).length, 7);
  assert.ok(peak > 1 && peak <= 4, `Unexpected catalog concurrency: ${peak}`);
  assert.doesNotMatch(playlist, /javascript:|General TV|\r/);
  assert.match(playlist, /tvg-name="Sports 'HD' #EXTINF:-1,Injected"/);
  const head = await fetch(`${origin}/api/playlist.m3u`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.match(head.headers.get('content-type'), /mpegurl/);
  assert.equal(await head.text(), '');
});

test('playlist channel links resolve a new playable URL on every request', async (t) => {
  let requests = 0;
  const origin = await startServer(t, {
    channel: async (id, { signal }) => {
      assert.equal(id, '1424');
      assert.ok(signal instanceof AbortSignal);
      return { data: [
        { name: 'Unsafe', url: 'javascript:alert(1)' },
        { name: 'Protected', drm: { license: 'https://license.example' }, url: 'https://media.example/protected.m3u8' },
        { name: 'HD', url: `https://media.example/live.m3u8?token=${++requests}` },
      ] };
    },
  });
  for (const method of ['GET', 'HEAD']) {
    const response = await fetch(`${origin}/api/channel/1424/stream.m3u8`, { method, redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), `https://media.example/live.m3u8?token=${requests}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.text(), '');
  }
  assert.equal(requests, 2);
  for (const id of ['%zz', 'a%2fb', '%0a']) {
    assert.equal((await fetch(`${origin}/api/channel/${id}/stream.m3u8`)).status, 400);
  }
});

test('playlist failures return JSON errors without a misleading or unsafe playlist', async (t) => {
  const origin = await startServer(t, {
    categories: async () => ({ data: [{ id: 'sports', name: 'Sports', child_count: 0 }] }),
    categoryChannels: async () => { throw new Error('private upstream failure'); },
    channel: async () => ({ data: [{ url: 'file:///etc/passwd' }, { url: 'https://media.example\r\nLocation: injected' }] }),
  });
  const failed = await fetch(`${origin}/api/playlist.m3u`);
  assert.equal(failed.status, 502);
  assert.match(failed.headers.get('content-type'), /application\/json/);
  assert.equal(failed.headers.get('content-disposition'), null);
  assert.doesNotMatch(await failed.text(), /private upstream/);
  const unavailable = await fetch(`${origin}/api/channel/1/stream.m3u8`, { redirect: 'manual' });
  assert.equal(unavailable.status, 404);
  assert.equal(unavailable.headers.get('location'), null);
  assert.deepEqual(await unavailable.json(), { error: 'This stream is unavailable right now. Try another channel or check back later.' });
});
