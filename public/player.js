import { getApi } from './api.js';
import { $, escapeHtml, icon, logo, badge, timeLabel, dateLabel, safeUrl, emptyState } from './ui.js';

let currentRequest;
let hls;
let hlsLoader;
let currentSelection;
let currentStreamName = '';

const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl';

function setPlayerNote(message, streamUrl) {
  const note = $('#player-note');
  if (!note) return;
  note.replaceChildren(document.createTextNode(message));
  if (!streamUrl) return;
  note.append(document.createTextNode(' '));
  const link = document.createElement('a');
  link.href = streamUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Open stream';
  note.append(link);
}

function stopPlayback() {
  currentSelection = null;
  currentStreamName = '';
  currentRequest?.abort();
  hls?.destroy();
  hls = null;
  const video = $('#player-video');
  if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
}

function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (hlsLoader) return hlsLoader;
  hlsLoader = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => { script.remove(); reject(new Error('The video player could not be loaded.')); }, 12_000);
    script.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.7.5/dist/hls.light.min.js';
    script.onload = () => {
      clearTimeout(timer);
      if (window.Hls) resolve(window.Hls);
      else reject(new Error('The HLS player did not initialize.'));
    };
    script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('The video player could not be loaded.')); };
    document.head.append(script);
  }).catch((error) => { hlsLoader = null; throw error; });
  return hlsLoader;
}

export function collectStreams(body) {
  const found = new Map();
  let examined = 0;
  function walk(value, depth = 0) {
    if (++examined > 2000 || depth > 6 || !value) return;
    if (Array.isArray(value)) { value.slice(0, 100).forEach((item) => walk(item, depth + 1)); return; }
    if (typeof value === 'string') {
      const url = safeUrl(value);
      if (url && /\.(m3u8|mp4|webm|mpd)(?:[?#]|$)/i.test(url)) found.set(url, { url, name: `Stream ${found.size + 1}` });
      return;
    }
    if (typeof value !== 'object') return;
    const url = safeUrl(value.url ?? value.stream_url ?? value.streamUrl ?? value.link ?? value.file);
    if (url) found.set(url, { url, name: String(value.name ?? value.title ?? value.quality ?? `Stream ${found.size + 1}`) });
    for (const key of ['data', 'streams', 'sources', 'links', 'channels', 'stream']) {
      if (value[key]) walk(value[key], depth + 1);
    }
  }
  walk(body);
  return [...found.values()].slice(0, 20);
}

async function playStream(stream, button) {
  const selection = Symbol();
  currentSelection = selection;
  hls?.destroy();
  hls = null;
  const video = $('#player-video');
  video.pause();
  video.removeAttribute('src');
  video.load();
  currentStreamName = stream.name;
  for (const item of document.querySelectorAll('.stream-picker button')) {
    const active = item === button;
    item.classList.toggle('active', active);
    item.setAttribute('aria-pressed', String(active));
  }
  setPlayerNote(`Loading ${stream.name} stream…`, stream.url);
  try {
    if (/\.m3u8(?:[?#]|$)/i.test(stream.url)) {
      const Hls = await loadHls();
      if (selection !== currentSelection || !$('#player-dialog').open) return;
      if (Hls.isSupported()) {
        // Chromium can report native HLS support while failing on this feed's
        // MPEG-TS segments. MSE lets hls.js parse and append those segments.
        hls = new Hls({ maxBufferLength: 30, lowLatencyMode: false });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (selection === currentSelection) setPlayerNote(`${stream.name} is ready. Press play to watch.`, stream.url);
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal || selection !== currentSelection) return;
          const message = data.type === Hls.ErrorTypes.NETWORK_ERROR
            ? 'The stream server could not be reached.'
            : data.type === Hls.ErrorTypes.MEDIA_ERROR
              ? 'Your browser could not decode this stream.'
              : 'The stream returned an unsupported response.';
          setPlayerNote(message, stream.url);
        });
        hls.loadSource(stream.url);
        hls.attachMedia(video);
      } else if (video.canPlayType(HLS_MIME_TYPE)) {
        video.src = stream.url;
        setPlayerNote(`${stream.name} is ready. Press play to watch.`, stream.url);
      } else {
        throw new Error('This browser does not support HLS video.');
      }
    } else {
      video.src = stream.url;
      setPlayerNote(`${stream.name} is ready. Press play to watch.`, stream.url);
    }
  } catch (error) {
    if (selection === currentSelection) setPlayerNote(error.message, stream.url);
  }
}

export async function openPlayer(type, item) {
  stopPlayback();
  const dialog = $('#player-dialog');
  const title = type === 'event' ? `${item.team_1?.name ?? 'Home'} · ${item.team_2?.name ?? 'Away'}` : item.name;
  $('#player-title').textContent = title;
  $('#player-title').dir = 'auto';
  $('#player-metadata').innerHTML = type === 'event'
    ? `<div class="dialog-teams"><span class="team">${logo(item.team_1?.name, item.team_1?.logo)}<b dir="auto">${escapeHtml(item.team_1?.name)}</b></span><span class="match-time"><strong>${timeLabel(item.start_time)}</strong><span>${dateLabel(item.start_time)}</span></span><span class="team">${logo(item.team_2?.name, item.team_2?.logo)}<b dir="auto">${escapeHtml(item.team_2?.name)}</b></span></div><div class="dialog-metadata">${badge(item)}<span dir="auto">${escapeHtml(item.champions)}</span><span>${icon('tv')}${escapeHtml(item.channel)}</span>${item.commentary ? `<span dir="auto">${escapeHtml(item.commentary)}</span>` : ''}</div>`
    : `<div class="dialog-metadata">${logo(item.name, item.logo, 'channel-logo')}<span>${icon('tv')} Live TV</span></div>`;
  $('#player-content').innerHTML = '<div class="player-loading"><span class="spinner"></span>Finding available streams…</div>';
  if (!dialog.open) dialog.showModal();
  currentRequest = new AbortController();
  const signal = currentRequest.signal;
  try {
    const body = await getApi(`${type}/${encodeURIComponent(item.id)}`, { signal });
    const streams = collectStreams(body);
    if (signal.aborted) return;
    if (!streams.length) {
      $('#player-content').innerHTML = emptyState('No stream available yet', 'Check back closer to the match, or explore another channel.', 'tv');
      return;
    }
    $('#player-content').innerHTML = `<video id="player-video" class="video-player" controls playsinline preload="auto" aria-label="Live stream"></video><div class="stream-heading"><span>AVAILABLE STREAMS</span><span>${streams.length} ${streams.length === 1 ? 'SOURCE' : 'SOURCES'}</span></div><div class="stream-picker">${streams.map((stream, index) => `<button data-stream="${index}" aria-pressed="false">${escapeHtml(stream.name)}</button>`).join('')}</div><p class="player-note" id="player-note" role="status" aria-live="polite"></p>`;
    $('#player-video').addEventListener('playing', () => {
      setPlayerNote(`Live · ${currentStreamName}`, null);
    });
    $('#player-video').addEventListener('waiting', () => {
      setPlayerNote(`Buffering ${currentStreamName}…`, null);
    });
    $('#player-video').addEventListener('error', () => {
      if ($('#player-note')) setPlayerNote('The browser could not play this stream. Try another source.', null);
    });
    $('.stream-picker').addEventListener('click', (event) => {
      const button = event.target.closest('[data-stream]');
      if (button) void playStream(streams[Number(button.dataset.stream)], button);
    });
    await playStream(streams[0], $('[data-stream="0"]'));
  } catch (error) {
    if (signal.aborted) return;
    $('#player-content').innerHTML = emptyState('Stream unavailable', error.message, 'tv', '<button class="button button-outline" id="retry-stream">Try again</button>');
    $('#retry-stream').addEventListener('click', () => { void openPlayer(type, item); });
  }
}

$('#close-player').addEventListener('click', () => { $('#player-dialog').close(); });
$('#player-dialog').addEventListener('close', () => { currentSelection = null; stopPlayback(); });
$('#player-dialog').addEventListener('click', (event) => {
  const box = event.currentTarget.getBoundingClientRect();
  if (event.target === event.currentTarget && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) event.currentTarget.close();
});
