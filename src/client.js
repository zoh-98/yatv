import { randomBytes } from 'node:crypto';

// Firebase replaces each app's hostname while retaining its API scheme.
const DEFAULT_BASE_URL = 'https://deft.yacinelive.com/api/';
const DEFAULT_PLAYER_BASE_URL = 'http://def.yacinelive.com/api/';
const DEFAULT_TIMEOUT_MS = 15_000;
const FIREBASE_INSTALLATIONS_VERSION = 'a:18.0.0';
const FIREBASE_REMOTE_CONFIG_VERSION = '22.1.0';
const CRYPTO_PREFIX = 'c!xZj+N9&G@Ev@vw';
const DEFAULT_FIREBASE_CONFIG = Object.freeze({
  projectId: 'ycntv-7a08e',
  appId: '1:692330584196:android:68ea9f0c920aa17904cad1',
  apiKey: 'AIzaSyDRKL14PPiXzk7qNUNLgV2IsjasxNpWLeU',
  packageName: 'ver3.ycntivi.off',
  certificateSha1: '81E2354EE2CCF71ADA90394F6C8BF74C66B01DB6',
});

export class YatvApiError extends Error {
  constructor(message, { url, status = null, body = null, cause } = {}) {
    super(message, { cause });
    this.name = 'YatvApiError';
    this.url = url;
    this.status = status;
    this.body = body;
  }
}

/** Decode the API's base64-wrapped, repeating-key XOR response body. */
export function decryptPayload(payload, key) {
  if (typeof payload !== 'string') {
    throw new TypeError('Encrypted payload must be a string');
  }
  if (typeof key !== 'string') {
    throw new TypeError('Response key must be a string');
  }

  const encoded = payload.replace(/[\t\n\r ]/g, '');
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) {
    throw new TypeError('Response body is not valid base64');
  }

  const bytes = Buffer.from(encoded.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const keyBytes = Buffer.from(CRYPTO_PREFIX + key, 'utf8');

  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] ^= keyBytes[i % keyBytes.length];
  }
  return bytes.toString('utf8');
}

function requiredSegment(value, label) {
  if ((typeof value !== 'string' && typeof value !== 'number') || String(value).length === 0) {
    throw new TypeError(`${label} must be a non-empty string or number`);
  }
  return encodeURIComponent(String(value));
}

function makeSignal(timeoutMs, signal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
}

function createFid() {
  const bytes = randomBytes(17);
  bytes[0] = 0x70 + (bytes[0] % 0x10);
  return bytes.toString('base64url').slice(0, 22);
}

async function readJsonResponse(fetchImpl, url, options, label, timeoutMs) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      signal: makeSignal(timeoutMs, options.signal),
    });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new YatvApiError(`${label} request failed: ${reason}`, { url: url.href, cause });
  }

  const text = await response.text();
  let body;
  try {
    body = text.length === 0 ? null : JSON.parse(text);
  } catch (cause) {
    throw new YatvApiError(`${label} returned invalid JSON`, {
      url: url.href,
      status: response.status,
      body: text,
      cause,
    });
  }

  if (!response.ok) {
    throw new YatvApiError(`${label} returned HTTP ${response.status}`, {
      url: url.href,
      status: response.status,
      body,
    });
  }
  return body;
}

function tokenExpiry(expiresIn, now) {
  const seconds = Number.parseInt(String(expiresIn ?? ''), 10);
  return now() + (Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60 * 60 * 1000);
}

async function fetchRemoteConfigEntry({
  fetchImpl,
  timeoutMs,
  firebaseConfig,
  entryName,
  installation: cachedInstallation,
  now = Date.now,
  signal,
}) {
  const { projectId, appId, apiKey, packageName, certificateSha1 } = firebaseConfig;
  for (const [name, value] of Object.entries(firebaseConfig)) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new TypeError(`firebaseConfig.${name} must be a non-empty string`);
    }
  }

  let installation = cachedInstallation;
  if (!installation || installation.expiresAt <= now()) {
    const headers = {
      'content-type': 'application/json',
      'x-goog-api-key': apiKey,
      'x-android-package': packageName,
      'x-android-cert': certificateSha1,
    };

    if (installation?.fid && installation?.refreshToken) {
      const refreshUrl = new URL(
        `https://firebaseinstallations.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/installations/${encodeURIComponent(installation.fid)}/authTokens:generate`,
      );
      const refreshed = await readJsonResponse(fetchImpl, refreshUrl, {
        method: 'POST',
        signal,
        headers: {
          ...headers,
          authorization: `FIS_v2 ${installation.refreshToken}`,
        },
        body: JSON.stringify({ installation: { sdkVersion: FIREBASE_INSTALLATIONS_VERSION, appId } }),
      }, 'Firebase Installations token refresh', timeoutMs);
      installation = {
        ...installation,
        token: refreshed?.token,
        expiresAt: tokenExpiry(refreshed?.expiresIn, now),
      };
    } else {
      const fid = createFid();
      const installationUrl = new URL(
        `https://firebaseinstallations.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/installations`,
      );
      const created = await readJsonResponse(fetchImpl, installationUrl, {
        method: 'POST',
        signal,
        headers,
        body: JSON.stringify({
          fid,
          sdkVersion: FIREBASE_INSTALLATIONS_VERSION,
          appId,
          authVersion: 'FIS_v2',
        }),
      }, 'Firebase Installations', timeoutMs);
      installation = {
        fid: created?.fid ?? fid,
        refreshToken: created?.refreshToken,
        token: created?.authToken?.token,
        expiresAt: tokenExpiry(created?.authToken?.expiresIn, now),
      };
    }
  }

  if (typeof installation?.token !== 'string' || installation.token.length === 0) {
    throw new YatvApiError('Firebase Installations response did not contain an auth token', {
      body: { fid: installation?.fid },
    });
  }

  const configUrl = new URL(
    `https://firebaseremoteconfig.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/namespaces/firebase:fetch`,
  );
  configUrl.searchParams.set('key', apiKey);
  const remoteConfig = await readJsonResponse(fetchImpl, configUrl, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      app_instance_id: installation.fid,
      app_id: appId,
      app_instance_id_token: installation.token,
      language_code: 'en-US',
      sdk_version: FIREBASE_REMOTE_CONFIG_VERSION,
      package_name: packageName,
    }),
  }, 'Firebase Remote Config', timeoutMs);

  const value = remoteConfig?.entries?.[entryName];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new YatvApiError(`Firebase Remote Config did not provide a URL in '${entryName}'`, {
      url: configUrl.href,
    });
  }
  return { value: value.trim(), installation };
}

function applyBaseUrlOverride(baseUrl, value) {
  const template = baseUrl ? new URL(baseUrl) : null;
  let url;
  if (/^https?:\/\//i.test(value)) {
    url = new URL(value);
    if (url.pathname === '/') url.pathname = template?.pathname ?? '/api/';
  } else {
    if (/[/?#@\s]/.test(value)) {
      throw new TypeError('Remote Config URL override must be a hostname or absolute HTTP(S) URL');
    }
    url = new URL(`${template?.protocol ?? 'https:'}//${value}/`);
    url.pathname = template?.pathname ?? '/api/';
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

export class YatvClient {
  constructor(options = {}) {
    const configuredBaseUrl = options.baseUrl ?? process.env.YATV_API_URL;
    const {
      fetchImpl = globalThis.fetch,
      timeoutMs = DEFAULT_TIMEOUT_MS,
      now = Date.now,
      responseKeyHeader = 't',
      decrypt = decryptPayload,
      headers = {},
      remoteConfig = configuredBaseUrl === undefined,
      firebaseConfig = {},
      remoteConfigEntry = 'defaults',
    } = options;
    const baseUrl = configuredBaseUrl ?? DEFAULT_BASE_URL;

    if (typeof fetchImpl !== 'function') throw new TypeError('A Fetch-compatible fetchImpl is required');
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be positive');

    if (!remoteConfig && baseUrl === null) {
      throw new TypeError('baseUrl is required when remoteConfig is disabled');
    }
    const parsedBase = baseUrl === null ? null : new URL(baseUrl);
    if (parsedBase) {
      if (parsedBase.protocol !== 'https:' && parsedBase.protocol !== 'http:') {
        throw new TypeError('baseUrl must use HTTP or HTTPS');
      }
      if (!parsedBase.pathname.endsWith('/')) parsedBase.pathname += '/';
    }

    this.baseUrl = parsedBase;
    this.playerBaseUrl = configuredBaseUrl === undefined ? new URL(DEFAULT_PLAYER_BASE_URL) : parsedBase;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.responseKeyHeader = responseKeyHeader;
    this.decrypt = decrypt;
    this.headers = { accept: 'application/json', ...headers };
    this.remoteConfig = remoteConfig;
    this.firebaseConfig = { ...DEFAULT_FIREBASE_CONFIG, ...firebaseConfig };
    this.remoteConfigEntry = remoteConfigEntry;
    this.firebaseInstallation = null;
  }

  static create(options) {
    return createYatvClient(options);
  }

  async request(path, { query, signal, headers } = {}) {
    const resourcePath = path.replace(/^\/+/, '');
    const playerRequest = /^(?:channel\/|event\/|config\/player(?:$|[?#]))/.test(resourcePath);
    let requestBaseUrl = (playerRequest ? this.playerBaseUrl : this.baseUrl)?.href;
    if (this.remoteConfig) {
      const latest = await fetchRemoteConfigEntry({
        fetchImpl: this.fetch,
        timeoutMs: this.timeoutMs,
        firebaseConfig: this.firebaseConfig,
        entryName: this.remoteConfigEntry,
        installation: this.firebaseInstallation,
        now: this.now,
        signal,
      });
      this.firebaseInstallation = latest.installation;
      requestBaseUrl = applyBaseUrlOverride(requestBaseUrl, latest.value);
      if (playerRequest) this.playerBaseUrl = new URL(requestBaseUrl);
      else this.baseUrl = new URL(requestBaseUrl);
    }

    const url = new URL(resourcePath, requestBaseUrl);
    if (query) {
      for (const [name, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
      }
    }

    let response;
    try {
      response = await this.fetch(url, {
        method: 'GET',
        headers: { ...this.headers, ...headers },
        signal: makeSignal(this.timeoutMs, signal),
      });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new YatvApiError(`YATV request failed: ${reason}`, { url: url.href, cause });
    }

    const raw = Buffer.from(await response.arrayBuffer());
    if (raw.length === 0) {
      if (!response.ok) {
        throw new YatvApiError(`YATV returned HTTP ${response.status}`, {
          url: url.href,
          status: response.status,
        });
      }
      return null;
    }

    let text;
    if (response.ok) {
      const headerKey = response.headers.get(this.responseKeyHeader);
      const key = headerKey ?? String(this.now()).slice(0, 10);
      try {
        text = this.decrypt(raw.toString('utf8').trim(), key);
      } catch (cause) {
        throw new YatvApiError('Could not decrypt the YATV response', {
          url: url.href,
          status: response.status,
          cause,
        });
      }
    } else {
      text = raw.toString('utf8');
    }

    let body;
    try {
      body = JSON.parse(text);
    } catch (cause) {
      if (!response.ok) {
        throw new YatvApiError(`YATV returned HTTP ${response.status}`, {
          url: url.href,
          status: response.status,
          body: text,
          cause,
        });
      }
      throw new YatvApiError('YATV response was not valid JSON', {
        url: url.href,
        status: response.status,
        body: text,
        cause,
      });
    }

    if (!response.ok) {
      throw new YatvApiError(`YATV returned HTTP ${response.status}`, {
        url: url.href,
        status: response.status,
        body,
      });
    }
    return body;
  }

  categories(options) {
    return this.request('categories', options);
  }

  category(id, options) {
    return this.request(`categories/${requiredSegment(id, 'id')}`, options);
  }

  categoryChannels(id, options) {
    return this.request(`categories/${requiredSegment(id, 'id')}/channels`, options);
  }

  events(options) {
    return this.request('events', options);
  }

  search(query, options) {
    if (typeof query !== 'string' || query.length === 0) throw new TypeError('query must be a non-empty string');
    return this.request('search', { ...options, query: { ...options?.query, query } });
  }

  coupon(code, options) {
    if (typeof code !== 'string' || code.length === 0) throw new TypeError('code must be a non-empty string');
    return this.request('coupon', { ...options, query: { ...options?.query, code } });
  }

  config(code, options) {
    if (typeof code !== 'string' || code.length === 0) throw new TypeError('code must be a non-empty string');
    return this.request('config', { ...options, query: { ...options?.query, code } });
  }

  playerConfig(options) {
    return this.request('config/player', options);
  }

  channel(id, options) {
    return this.request(`channel/${requiredSegment(id, 'id')}`, options);
  }

  event(id, options) {
    return this.request(`event/${requiredSegment(id, 'id')}`, options);
  }

  channelStreams(id, options) {
    return this.channel(id, options);
  }

  eventStreams(id, options) {
    return this.event(id, options);
  }

  streamToken(streamName, options) {
    if (typeof streamName !== 'string' || streamName.length === 0) {
      throw new TypeError('streamName must be a non-empty string');
    }
    return this.request('tw_key', { ...options, query: { ...options?.query, stream_name: streamName } });
  }
}

export function createYatvClient(options) {
  return new YatvClient(options);
}

export { CRYPTO_PREFIX, DEFAULT_BASE_URL, DEFAULT_PLAYER_BASE_URL, DEFAULT_TIMEOUT_MS };
