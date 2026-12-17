import { randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const explicitResource = args[0] === 'channel' || args[0] === 'event';
const resource = explicitResource ? args[0] : 'channel';
const resourceId = explicitResource ? args[1] : args[0] ?? '1424';
const fixedBaseUrl = process.env.YATV_API_URL;
const projectId = 'ycntv-7a08e';
const appId = '1:692330584196:android:68ea9f0c920aa17904cad1';
const apiKey = 'AIzaSyDRKL14PPiXzk7qNUNLgV2IsjasxNpWLeU';
const packageName = 'ver3.ycntivi.off';
const timeoutMs = 15_000;
const fetchOptions = () => ({ signal: AbortSignal.timeout(timeoutMs) });

async function postJson(url, body, headers = {}) {
  const response = await fetch(url, {
    ...fetchOptions(),
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Firebase ${new URL(url).hostname}: HTTP ${response.status}`);
  return response.json();
}

function decrypt(body, key) {
  const encoded = body.replace(/[\t\n\r ]/g, '');
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) {
    throw new Error('Successful response was not encrypted base64 API data');
  }
  const bytes = Buffer.from(encoded, 'base64');
  const secret = Buffer.from('c!xZj+N9&G@Ev@vw' + key);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] ^= secret[index % secret.length];
  return JSON.parse(bytes.toString('utf8'));
}

async function main() {
  if (args.length > (explicitResource ? 2 : 1) || !/^\d{1,20}$/.test(resourceId)) {
    throw new Error('Usage: node check-stream.mjs [channel|event] ID (default: channel 1424)');
  }
  let installation;
  if (fixedBaseUrl === undefined) {
    const bytes = randomBytes(17);
    bytes[0] = 0x70 + (bytes[0] % 0x10);
    installation = await postJson(
      `https://firebaseinstallations.googleapis.com/v1/projects/${projectId}/installations`,
      { fid: bytes.toString('base64url').slice(0, 22), appId, sdkVersion: 'a:18.0.0', authVersion: 'FIS_v2' },
      { 'x-goog-api-key': apiKey, 'x-android-package': packageName, 'x-android-cert': '81E2354EE2CCF71ADA90394F6C8BF74C66B01DB6' },
    );
    if (!installation.fid || !installation.authToken?.token) throw new Error('Firebase did not return installation credentials');
  }

  async function request(path) {
    let base;
    if (fixedBaseUrl !== undefined) {
      base = new URL(fixedBaseUrl);
    } else {
      const config = await postJson(
        `https://firebaseremoteconfig.googleapis.com/v1/projects/${projectId}/namespaces/firebase:fetch?key=${apiKey}`,
        {
          app_instance_id: installation.fid,
          app_id: appId,
          app_instance_id_token: installation.authToken.token,
          language_code: 'en-US',
          sdk_version: '22.1.0',
          package_name: packageName,
        },
      );
      const host = config.entries?.defaults?.trim();
      if (!host) throw new Error('Firebase did not return the API host');
      if (!/^https?:\/\//i.test(host) && /[/?#@\s]/.test(host)) throw new Error('Firebase returned an invalid API host');
      const scheme = path === 'events' ? 'https:' : 'http:';
      base = new URL(/^https?:\/\//i.test(host) ? host : `${scheme}//${host}/`);
    }
    if (!['http:', 'https:'].includes(base.protocol)) throw new Error('API URL must use HTTP or HTTPS');
    if (base.pathname === '/') base.pathname = '/api/';
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    const url = new URL(path, base);
    const response = await fetch(url, { ...fetchOptions(), headers: { accept: 'application/json' } });
    console.error(JSON.stringify({
      url: url.href,
      status: response.status,
      contentType: response.headers.get('content-type'),
      server: response.headers.get('server'),
      cfRay: response.headers.get('cf-ray'),
    }));
    const body = await response.text();
    if (!response.ok) {
      const title = body.match(/<title>([^<]*)<\/title>/i)?.[1];
      throw new Error(`HTTP ${response.status}${title ? ` — ${title}` : ''}`);
    }
    return body.length ? decrypt(body, response.headers.get('t') ?? String(Date.now()).slice(0, 10)) : null;
  }

  console.error(`Node ${process.version}; ${resource} ${resourceId}; ${new Date().toISOString()}`);
  try {
    const schedule = await request('events');
    console.error(`Schedule control OK: ${schedule?.data?.length ?? 0} events`);
  } catch (error) {
    console.error(`Schedule control failed: ${error.message}`);
  }
  const details = await request(`${resource}/${encodeURIComponent(resourceId)}`);
  console.log(JSON.stringify(details, null, 2));
}

main().catch((error) => {
  console.error(`Failed: ${error.message}`);
  process.exitCode = 1;
});
