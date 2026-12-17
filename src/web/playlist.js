const CATEGORY_CONCURRENCY = 4;
const MAX_CATEGORIES = 256;
const MAX_CATEGORY_DEPTH = 8;
const MAX_CHANNELS = 10_000;
const SPORTS_NAME = /sport|\bspor\b|رياض|\balkass\b|\bal\s+kass\b|الك[أا]س|\b(?:espn|dazn|ssc|wwe)\b|\barr[yi]adia\b|\b(?:dubai racing|yas tv|ahly tv|zamalek tv|fuel tv)\b|\bl['’ ]?[eé]quipe\b/i;

function identifier(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const id = String(value);
  return id && encodeURIComponent(id).length <= 128 && !/[/\x00-\x1f\x7f]/.test(id) ? id : null;
}

function items(body) {
  const rows = Array.isArray(body) ? body : body?.data;
  if (!Array.isArray(rows)) throw new Error('The channel catalog returned an invalid list.');
  return rows;
}

function text(value) {
  return String(value ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

function attribute(value) {
  return text(value).replace(/"/g, "'");
}

function httpUrl(value) {
  if (typeof value !== 'string' || value.length > 16_384 || /[\x00-\x20\x7f]/.test(value)) return '';
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export async function createSportsPlaylist(client, origin, { signal } = {}) {
  const controller = new AbortController();
  const options = { signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal };
  const categories = new Set();
  const channels = new Map();
  let channelCount = 0;

  function categoryTasks(rows, path = [], sports = false) {
    const tasks = [];
    for (const category of rows) {
      const id = identifier(category?.id);
      if (!id || Number(category.is_hide) || categories.has(id)) continue;
      categories.add(id);
      if (categories.size > MAX_CATEGORIES || path.length >= MAX_CATEGORY_DEPTH) {
        throw new Error('The channel catalog exceeded the category limit.');
      }
      const name = text(category.name) || id;
      tasks.push({ id, path: [...path, name], sports: sports || SPORTS_NAME.test(name), parent: Number(category.child_count) > 0 });
    }
    return tasks;
  }

  try {
    options.signal.throwIfAborted();
    const queue = categoryTasks(items(await client.categories(options)));
    for (let offset = 0; offset < queue.length;) {
      options.signal.throwIfAborted();
      const batch = queue.slice(offset, offset + CATEGORY_CONCURRENCY);
      const results = await Promise.all(batch.map(async (category) => {
        const body = await (category.parent ? client.category(category.id, options) : client.categoryChannels(category.id, options));
        return { category, rows: items(body) };
      }));
      for (const { category, rows } of results) {
        if (category.parent) {
          queue.push(...categoryTasks(rows, category.path, category.sports));
          continue;
        }
        channelCount += rows.length;
        if (channelCount > MAX_CHANNELS) throw new Error('The channel catalog exceeded the channel limit.');
        for (const channel of rows) {
          const id = identifier(channel?.id);
          if (!id || Number(channel.is_hide) || channels.has(id)) continue;
          const name = text(channel.name);
          if (!name || (!category.sports && !SPORTS_NAME.test(name))) continue;
          channels.set(id, { id, name, logo: httpUrl(channel.logo), group: category.path.join(' / ') });
        }
      }
      offset += batch.length;
    }
    options.signal.throwIfAborted();
    const lines = ['#EXTM3U'];
    for (const channel of channels.values()) {
      const stream = new URL(`/api/channel/${encodeURIComponent(channel.id)}/stream.m3u8`, origin);
      lines.push(`#EXTINF:-1 tvg-id="${attribute(channel.id)}" tvg-name="${attribute(channel.name)}" tvg-logo="${attribute(channel.logo)}" group-title="${attribute(channel.group)}",${channel.name}`, stream.href);
    }
    return `${lines.join('\n')}\n`;
  } finally {
    controller.abort();
  }
}

export async function resolveChannelStream(client, id, options) {
  const body = await client.channel(id, options);
  let examined = 0;
  function find(value, depth = 0) {
    if (++examined > 2000 || depth > 6 || !value) return '';
    if (typeof value === 'string') {
      return /\.(?:m3u8|mp4|webm|mpd)(?:[?#]|$)/i.test(value) ? httpUrl(value) : '';
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 100)) {
        const url = find(item, depth + 1);
        if (url) return url;
      }
      return '';
    }
    if (typeof value !== 'object' || value.drm) return '';
    const url = httpUrl(value.url ?? value.stream_url ?? value.streamUrl ?? value.link ?? value.file);
    if (url) return url;
    for (const key of ['data', 'streams', 'sources', 'links', 'channels', 'stream']) {
      const nested = find(value[key], depth + 1);
      if (nested) return nested;
    }
    return '';
  }
  const url = find(body);
  if (!url) throw Object.assign(new Error('No playable stream was returned for this channel.'), { status: 404 });
  return url;
}
