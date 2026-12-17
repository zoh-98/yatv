import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { YatvClient } from '../client.js';
import { createSportsPlaylist, resolveChannelStream } from './playlist.js';

const publicRoot = new URL('../../public/', import.meta.url);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/api.js', ['api.js', 'text/javascript; charset=utf-8']],
  ['/ui.js', ['ui.js', 'text/javascript; charset=utf-8']],
  ['/player.js', ['player.js', 'text/javascript; charset=utf-8']],
  ['/stadium.svg', ['stadium.svg', 'image/svg+xml']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function resolveApi(url, client, options) {
  const path = url.pathname;
  if (path === '/api/playlist.m3u') return { format: 'playlist', load: () => createSportsPlaylist(client, url.origin, options) };
  const stream = path.match(/^\/api\/channel\/([^/]{1,128})\/stream\.m3u8$/);
  if (stream) {
    const id = decodeId(stream[1]);
    return id === null ? { error: 'Invalid identifier.' } : { format: 'redirect', load: () => resolveChannelStream(client, id, options) };
  }
  if (path === '/api/events') return { load: () => client.events(options) };
  if (path === '/api/categories') return { load: () => client.categories(options) };
  if (path === '/api/search') {
    const query = url.searchParams.get('query')?.trim();
    if (!query || query.length > 200) {
      return { error: 'Enter a search between 1 and 200 characters.' };
    }
    return { load: () => client.search(query, options) };
  }

  const match = path.match(/^\/api\/(categories|channel|event)\/([^/]{1,128})(\/channels)?$/);
  if (!match) return null;
  const [, resource, encodedId, suffix] = match;
  const id = decodeId(encodedId);
  if (id === null) return { error: 'Invalid identifier.' };
  if (resource === 'categories') {
    return { load: () => suffix ? client.categoryChannels(id, options) : client.category(id, options) };
  }
  if (suffix) return null;
  return { load: () => client[resource](id, options) };
}

function decodeId(encodedId) {
  try {
    const id = decodeURIComponent(encodedId);
    return id && !/[/\x00-\x1f\x7f]/.test(id) ? id : null;
  } catch { return null; }
}

export function createAppServer({ client = new YatvClient() } = {}) {
  return createServer(async (request, response) => {
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('x-frame-options', 'DENY');

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD');
      sendJson(response, 405, { error: 'Method not allowed.' });
      return;
    }

    let url;
    try { url = new URL(request.url, `${request.socket.encrypted ? 'https' : 'http'}://${request.headers.host ?? 'localhost'}`); } catch {
      sendJson(response, 400, { error: 'Invalid URL.' });
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      const controller = new AbortController();
      response.once('close', () => { if (!response.writableEnded) controller.abort(); });
      const options = { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(50_000)]) };
      const action = resolveApi(url, client, options);
      if (!action) return sendJson(response, 404, { error: 'Not found.' });
      if (action.error) return sendJson(response, 400, action);
      try {
        const data = await action.load();
        if (response.destroyed) return;
        if (action.format === 'playlist') {
          response.writeHead(200, {
            'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'content-disposition': 'attachment; filename="yatv-sports.m3u"',
            'content-length': Buffer.byteLength(data),
          });
          response.end(request.method === 'HEAD' ? undefined : data);
        } else if (action.format === 'redirect') {
          response.writeHead(302, { location: data });
          response.end();
        } else sendJson(response, 200, data);
      } catch (error) {
        if (response.destroyed) return;
        const playback = /^\/api\/(channel|event)\//.test(url.pathname);
        const status = error.status === 403 ? 403 : error.status === 404 ? 404 : 502;
        const message = playback
          ? 'This stream is unavailable right now. Try another channel or check back later.'
          : 'We couldn’t load the latest data. Please try again in a moment.';
        console.error(`[YATV] ${url.pathname}: ${error.message}`);
        sendJson(response, status, { error: message });
      }
      return;
    }

    const asset = staticFiles.get(url.pathname);
    if (!asset) return sendJson(response, 404, { error: 'Not found.' });
    try {
      const body = await readFile(new URL(asset[0], publicRoot));
      response.writeHead(200, { 'content-type': asset[1], 'content-length': body.length });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch (error) {
      console.error(`[YATV] Static asset: ${error.message}`);
      sendJson(response, 500, { error: 'Could not load the page.' });
    }
  });
}
