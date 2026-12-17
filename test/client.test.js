import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CRYPTO_PREFIX,
  YatvApiError,
  YatvClient,
  createYatvClient,
  decryptPayload,
} from '../src/index.js';

function encryptFixture(plaintext, key) {
  const bytes = Buffer.from(plaintext, 'utf8');
  const keyBytes = Buffer.from(CRYPTO_PREFIX + key, 'utf8');
  for (let i = 0; i < bytes.length; i += 1) bytes[i] ^= keyBytes[i % keyBytes.length];
  return bytes.toString('base64');
}

function response(body, { status = 200, headers = {} } = {}) {
  return new Response(body, { status, headers });
}

test('decryptPayload reverses base64 and repeating-key XOR', () => {
  assert.equal(decryptPayload(encryptFixture('{"ok":true}', 'pk'), 'pk'), '{"ok":true}');
});

test('decryptPayload matches the native-library ciphertext fixture', () => {
  assert.equal(decryptPayload('GAMXMUgROktTIj0=', 'pk'), '{"ok":true}');
});

test('decryptPayload accepts an empty server key and rejects malformed base64', () => {
  assert.equal(decryptPayload(encryptFixture('plain', ''), ''), 'plain');
  assert.throws(() => decryptPayload('%%%=', 'pk'), /valid base64/);
});

test('categories issues a GET and decrypts the response using header t', async () => {
  let observed;
  const client = new YatvClient({
    baseUrl: 'https://example.test/api',
    fetchImpl: async (url, init) => {
      observed = { url: url.href, method: init.method };
      return response(encryptFixture('{"data":[{"id":1}]}', 'server-key'), {
        headers: { t: 'server-key' },
      });
    },
  });

  assert.deepEqual(await client.categories(), { data: [{ id: 1 }] });
  assert.deepEqual(observed, { url: 'https://example.test/api/categories', method: 'GET' });
});

test('default client discovers each host and separates app HTTPS from player HTTP requests', async () => {
  const calls = [];
  let remoteConfigCall = 0;
  const client = createYatvClient({
    timeoutMs: 1000,
    fetchImpl: async (url, init) => {
      calls.push({ url: url.href, body: init.body ? JSON.parse(init.body) : null });
      if (url.hostname === 'firebaseinstallations.googleapis.com') {
        return response(JSON.stringify({
          fid: 'fcm-fid',
          refreshToken: 'installation-refresh-token',
          authToken: { token: 'installation-token', expiresIn: '3600s' },
        }));
      }
      if (url.hostname === 'firebaseremoteconfig.googleapis.com') {
        remoteConfigCall += 1;
        return response(JSON.stringify({
          entries: { defaults: remoteConfigCall === 1 ? 'api-one.example.test' : 'api-two.example.test' },
        }));
      }
      return response(encryptFixture('{"data":[]}', 'response-key'), {
        headers: { t: 'response-key' },
      });
    },
  });

  assert.deepEqual(await client.channel(1424), { data: [] });
  assert.deepEqual(await client.events(), { data: [] });
  assert.deepEqual(await client.event('2863227537'), { data: [] });
  assert.deepEqual(await client.categories(), { data: [] });
  assert.deepEqual(await client.playerConfig(), { data: [] });
  assert.equal(calls.length, 11);
  assert.match(calls[0].body.fid, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(calls[1].body.app_instance_id_token, 'installation-token');
  assert.equal(calls[2].url, 'http://api-one.example.test/api/channel/1424');
  assert.equal(calls[3].body.app_instance_id, 'fcm-fid');
  assert.equal(calls[4].url, 'https://api-two.example.test/api/events');
  assert.equal(calls[6].url, 'http://api-two.example.test/api/event/2863227537');
  assert.equal(calls[8].url, 'https://api-two.example.test/api/categories');
  assert.equal(calls[10].url, 'http://api-two.example.test/api/config/player');
  assert.equal(client.baseUrl.href, 'https://api-two.example.test/api/');
  assert.equal(client.playerBaseUrl.href, 'http://api-two.example.test/api/');
});

test('an explicit HTTPS template is preserved during hostname discovery', async () => {
  let requestedUrl;
  const client = new YatvClient({
    baseUrl: 'https://template.example.test/api/',
    remoteConfig: true,
    fetchImpl: async (url) => {
      if (url.hostname === 'firebaseinstallations.googleapis.com') {
        return response(JSON.stringify({ authToken: { token: 'installation-token', expiresIn: '3600s' } }));
      }
      if (url.hostname === 'firebaseremoteconfig.googleapis.com') {
        return response(JSON.stringify({ entries: { defaults: 'latest.example.test' } }));
      }
      requestedUrl = url.href;
      return response(encryptFixture('{"data":[]}', 'k'), { headers: { t: 'k' } });
    },
  });
  await client.event('2863227537');
  assert.equal(requestedUrl, 'https://latest.example.test/api/event/2863227537');
});

test('a fixed base URL controls both app and external player requests without Firebase', async () => {
  const urls = [];
  const client = new YatvClient({
    baseUrl: 'https://fixed.example.test/custom/',
    fetchImpl: async (url) => {
      urls.push(url.href);
      return response(encryptFixture('{}', 'k'), { headers: { t: 'k' } });
    },
  });
  await client.events();
  await client.channel(1424);
  await client.playerConfig();
  assert.deepEqual(urls, [
    'https://fixed.example.test/custom/events',
    'https://fixed.example.test/custom/channel/1424',
    'https://fixed.example.test/custom/config/player',
  ]);
});

test('createYatvClient skips Firebase when an explicit base URL is given', () => {
  const client = createYatvClient({
    baseUrl: 'https://custom.example/api/',
    fetchImpl: async () => { throw new Error('unexpected fetch'); },
  });
  assert.equal(client.baseUrl.href, 'https://custom.example/api/');
});

test('fallback response key is the first ten digits of currentTimeMillis', async () => {
  const client = new YatvClient({
    baseUrl: 'https://example.test/api/',
    fetchImpl: async () => response(encryptFixture('{"ok":1}', '1700000000')),
    now: () => 1_700_000_000_999,
  });

  assert.deepEqual(await client.events(), { ok: 1 });
});

test('query parameters and path segments are URL-encoded', async () => {
  const urls = [];
  const client = new YatvClient({
    baseUrl: 'https://example.test/api/',
    fetchImpl: async (url) => {
      urls.push(url.href);
      return response(encryptFixture('{}', 'k'), { headers: { t: 'k' } });
    },
  });

  await client.search('football & news');
  await client.categoryChannels('a/b');
  await client.streamToken('one two');

  assert.deepEqual(urls, [
    'https://example.test/api/search?query=football+%26+news',
    'https://example.test/api/categories/a%2Fb/channels',
    'https://example.test/api/tw_key?stream_name=one+two',
  ]);
});

test('playerConfig fetches the external player configuration endpoint', async () => {
  let requestedUrl;
  const client = new YatvClient({
    baseUrl: 'http://example.test/api/',
    fetchImpl: async (url) => {
      requestedUrl = url.href;
      return response(encryptFixture('{"data":{"player":{}}}', 'k'), { headers: { t: 'k' } });
    },
  });

  assert.deepEqual(await client.playerConfig(), { data: { player: {} } });
  assert.equal(requestedUrl, 'http://example.test/api/config/player');
});

test('non-success responses surface status and parsed JSON body', async () => {
  const client = new YatvClient({
    baseUrl: 'https://example.test/api/',
    fetchImpl: async () => response('{"error":"missing"}', { status: 404 }),
  });

  await assert.rejects(client.category(999), (error) => {
    assert.ok(error instanceof YatvApiError);
    assert.equal(error.status, 404);
    assert.deepEqual(error.body, { error: 'missing' });
    return true;
  });
});

test('empty required parameters and path ids are rejected', () => {
  const client = new YatvClient({
    baseUrl: 'https://example.test/api/',
    fetchImpl: async () => response('{}'),
  });
  assert.throws(() => client.search(''), /query must be/);
  assert.throws(() => client.coupon(''), /code must be/);
  assert.throws(() => client.config(''), /code must be/);
  assert.throws(() => client.channel(''), /id must be/);
});
