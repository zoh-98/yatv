import { getApi, items } from './api.js';
import { $, escapeHtml, icon, logo, badge, eventState, timeLabel, eventCard, channelCard, subcategoryCard, emptyState, errorState, skeletons, toast } from './ui.js';
import { openPlayer } from './player.js';

const state = { view: 'home', filter: 'all', events: [], categories: [], channels: [], subcategories: [], recommended: [], category: null, categoryPath: [], query: '', limit: 36, loading: false };
let viewRequest;
let eventRequest;
let categoryPromise;
let favorites = [];
try {
  const saved = JSON.parse(localStorage.getItem('yatv:favorites:v1') ?? '[]');
  if (Array.isArray(saved)) favorites = saved.filter((item) => item && item.id != null && typeof item.name === 'string').slice(0, 500);
} catch {}

function updateFavoriteCount() { $('#favorite-count').textContent = favorites.length; }

function renderFeatured() {
  const featured = state.events.find((item) => eventState(item).key === 'live')
    ?? state.events.find((item) => eventState(item).key === 'upcoming')
    ?? state.events.at(-1);
  if (!featured) { $('#featured-match').hidden = true; return; }
  $('#featured-match').hidden = false;
  $('#featured-match').innerHTML = `<div class="featured-top"><span>IN THE SPOTLIGHT</span>${badge(featured)}</div><p class="featured-league" dir="auto">${escapeHtml(featured.champions)}</p><div class="featured-teams"><span class="featured-team">${logo(featured.team_1?.name, featured.team_1?.logo)}<b dir="auto">${escapeHtml(featured.team_1?.name)}</b></span><span class="featured-vs">VS</span><span class="featured-team">${logo(featured.team_2?.name, featured.team_2?.logo)}<b dir="auto">${escapeHtml(featured.team_2?.name)}</b></span></div><button class="featured-button" data-open-event="${escapeHtml(featured.id)}"><span>Match details · ${timeLabel(featured.start_time)}</span>${icon('up-right')}</button><button class="featured-mobile" data-open-event="${escapeHtml(featured.id)}"><span dir="auto">${escapeHtml(featured.team_1?.name)} · ${escapeHtml(featured.team_2?.name)}</span>${icon('up-right')}</button>`;
}

function renderEvents() {
  const filtered = state.events.filter((event) => state.filter === 'all' || eventState(event).key === state.filter);
  $('#event-count').textContent = state.events.length;
  $('#events-grid').innerHTML = filtered.length ? filtered.map(eventCard).join('') : emptyState(state.filter === 'all' ? 'The next chapter is on its way' : `No ${state.filter} matches right now`, state.filter === 'all' ? 'There are no fixtures in the current schedule. Explore live TV while you wait.' : 'Check another filter to see the rest of the matchday.', 'calendar');
  $('#events-grid').setAttribute('aria-busy', 'false');
  for (const button of document.querySelectorAll('[data-filter]')) {
    const active = button.dataset.filter === state.filter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  renderFeatured();
}

async function loadEvents() {
  eventRequest?.abort();
  eventRequest = new AbortController();
  const signal = eventRequest.signal;
  $('#refresh-events').disabled = true;
  $('#events-grid').setAttribute('aria-busy', 'true');
  $('#events-grid').innerHTML = skeletons(4);
  try {
    const body = await getApi('events', { signal });
    state.events = items(body).sort((a, b) => Number(a.start_time) - Number(b.start_time));
    renderEvents();
    $('#updated-label').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (error) {
    if (signal.aborted) return;
    $('#events-grid').innerHTML = errorState(error, 'events');
    $('#events-grid').setAttribute('aria-busy', 'false');
    $('#updated-label').textContent = 'Schedule unavailable';
    $('#featured-match').hidden = true;
  } finally { if (!signal.aborted) $('#refresh-events').disabled = false; }
}

async function ensureCategories() {
  if (!state.categories.length) {
    if (!categoryPromise) {
      categoryPromise = getApi('categories').then((body) => {
        state.categories = items(body);
        return state.categories;
      }).finally(() => { categoryPromise = null; });
    }
    await categoryPromise;
  }
  state.category ??= (state.categories.find((category) => !Number(category.child_count)) ?? state.categories[0])?.id;
  if (!state.categoryPath.length || String(state.categoryPath[0]?.id) !== String(state.category)) {
    const root = state.categories.find((category) => String(category.id) === String(state.category));
    state.categoryPath = root ? [root] : [];
  }
  return state.categories;
}

async function loadRecommended() {
  $('#recommended-channels').innerHTML = skeletons(5, 'compact');
  try {
    await ensureCategories();
    const category = state.categoryPath.at(-1);
    const source = category && !Number(category.child_count) ? category : state.categories.find((item) => !Number(item.child_count));
    if (!source) { $('#recommended-channels').innerHTML = emptyState('More sport is coming', 'Channels will appear here when available.', 'tv'); return; }
    const body = await getApi(`categories/${encodeURIComponent(source.id)}/channels`);
    state.recommended = items(body).filter((item) => !Number(item.is_hide)).slice(0, 5);
    $('#recommended-channels').innerHTML = state.recommended.length ? state.recommended.map((channel) => channelCard(channel, favorites, true)).join('') : emptyState('No channels yet', 'Try another category in Live TV.', 'tv');
  } catch (error) { $('#recommended-channels').innerHTML = errorState(error, 'recommended'); }
}

function renderCategories() {
  $('#category-tabs').hidden = state.view !== 'channels';
  $('#category-tabs').innerHTML = state.categories.map((category) => `<button class="category-tab ${String(category.id) === String(state.category) ? 'active' : ''}" data-category="${escapeHtml(category.id)}" aria-pressed="${String(category.id) === String(state.category)}" dir="auto">${escapeHtml(category.name)}</button>`).join('');
  renderCategoryPath();
}

function renderCategoryPath() {
  const location = $('#category-path');
  const path = state.categoryPath;
  const current = path.at(-1);
  if (state.view !== 'channels' || !current || (path.length === 1 && !Number(current.child_count))) {
    location.hidden = true;
    location.replaceChildren();
    return;
  }

  location.hidden = false;
  location.innerHTML = `${path.length > 1 ? `<button class="category-back" data-category-back>${icon('arrow')}Back to <bdi>${escapeHtml(path.at(-2).name)}</bdi></button>` : ''}<span class="category-location">${path.map((category) => `<bdi>${escapeHtml(category.name)}</bdi>`).join('<span aria-hidden="true"> / </span>')}<span class="category-hint">${Number(current.child_count) ? 'Choose a category' : 'Choose a channel'}</span></span>`;
}

function renderChannels() {
  const channels = state.view === 'favorites' ? favorites : state.channels;
  $('#channel-count').textContent = channels.length;
  if (channels.length) {
    $('#channel-grid').innerHTML = channels.slice(0, state.limit).map((channel) => channelCard(channel, favorites)).join('');
  } else if (state.view === 'favorites') {
    $('#channel-grid').innerHTML = emptyState('Your lineup starts here', 'Save the channels you love by tapping the heart. They’ll be waiting for you right here.', 'heart', `<button class="button button-lime" data-view="channels">Find your channels ${icon('arrow')}</button>`);
  } else {
    $('#channel-grid').innerHTML = emptyState(state.view === 'search' ? 'No channels found' : 'No channels in this category', state.view === 'search' ? 'Try another channel name or a shorter search.' : 'Pick a different category to keep exploring.', 'search');
  }
  $('#load-more').hidden = channels.length <= state.limit;
  $('#channel-grid').setAttribute('aria-busy', 'false');
}

async function loadChannels() {
  viewRequest?.abort();
  viewRequest = new AbortController();
  const signal = viewRequest.signal;
  state.limit = 36;
  state.loading = true;
  state.channels = [];
  state.subcategories = [];
  $('#channel-count').textContent = '—';
  $('#refresh-channels').disabled = true;
  $('#load-more').hidden = true;
  $('#subcategory-grid').hidden = true;
  $('#subcategory-grid').replaceChildren();
  $('#channel-grid').hidden = false;
  $('#channel-grid').innerHTML = skeletons(6);
  $('#channel-grid').setAttribute('aria-busy', 'true');
  $('#subcategory-grid').setAttribute('aria-busy', 'false');
  try {
    let selectedCategory = null;
    if (state.view === 'channels') {
      await ensureCategories();
      if (signal.aborted) return;
      renderCategories();
      selectedCategory = state.categoryPath.at(-1);
      if (!selectedCategory) { state.channels = []; renderChannels(); return; }
      if (Number(selectedCategory.child_count) > 0) {
        $('#channel-grid').hidden = true;
        $('#subcategory-grid').hidden = false;
        $('#subcategory-grid').setAttribute('aria-busy', 'true');
        $('#subcategory-grid').innerHTML = Array.from({ length: 8 }, () => '<div class="skeleton subcategory-skeleton" aria-hidden="true"></div>').join('');
        const body = await getApi(`categories/${encodeURIComponent(selectedCategory.id)}`, { signal });
        if (signal.aborted) return;
        state.subcategories = items(body);
        $('#channel-count').textContent = state.subcategories.length;
        $('#subcategory-grid').innerHTML = state.subcategories.length
          ? state.subcategories.map(subcategoryCard).join('')
          : emptyState('No subcategories found', 'Try another category.', 'tv');
        $('#subcategory-grid').setAttribute('aria-busy', 'false');
        $('#channel-grid').replaceChildren();
        $('#channel-grid').setAttribute('aria-busy', 'false');
        return;
      }
    }
    const path = state.view === 'search'
      ? `search?query=${encodeURIComponent(state.query)}`
      : `categories/${encodeURIComponent(selectedCategory.id)}/channels`;
    const body = await getApi(path, { signal });
    if (signal.aborted) return;
    state.channels = items(body).filter((item) => !Number(item.is_hide));
    renderChannels();
  } catch (error) {
    if (signal.aborted) return;
    $('#subcategory-grid').hidden = true;
    $('#channel-grid').hidden = false;
    $('#channel-grid').innerHTML = errorState(error, 'channels');
    $('#channel-grid').setAttribute('aria-busy', 'false');
    $('#channel-count').textContent = '—';
  } finally {
    if (!signal.aborted) {
      state.loading = false;
      $('#refresh-channels').disabled = false;
      $('#subcategory-grid').setAttribute('aria-busy', 'false');
    }
  }
}

async function setView(view) {
  viewRequest?.abort();
  state.view = view;
  state.loading = false;
  const home = view === 'home';
  $('#home-view').hidden = !home;
  $('#hero').hidden = !home;
  $('#channels-view').hidden = home;
  const labels = {
    home: ['Overview', 'Welcome to your front row', 'Big moments. Your favorite channels. All in one place.'],
    channels: ['Live TV', 'Find your next favorite', 'A world of channels. Just one place to tune in.'],
    favorites: ['My lineup', 'Your own home advantage', 'All the channels you love, ready when you are.'],
    search: ['Search', 'Find your frequency', `Channel results for “${state.query}”.`],
  };
  const [label, heading, description] = labels[view];
  $('#breadcrumb-view').textContent = label;
  $('#page-heading').innerHTML = `${escapeHtml(heading)}<span>.</span>`;
  $('#page-description').textContent = description;
  document.title = `${label} — YATV`;
  for (const button of document.querySelectorAll('.main-nav [data-view]')) {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  }
  $('#channel-heading').innerHTML = `${view === 'favorites' ? 'My lineup' : view === 'search' ? 'Search results' : 'Live TV'} <span class="section-count" id="channel-count">—</span>`;
  $('#channel-eyebrow').textContent = view === 'favorites' ? 'THE CHANNELS YOU COME BACK TO' : 'FIND YOUR FREQUENCY';
  $('#refresh-channels').hidden = view === 'favorites';
  $('#category-tabs').hidden = view !== 'channels';
  $('#category-path').hidden = view !== 'channels';
  $('#subcategory-grid').hidden = true;
  $('#channel-grid').hidden = false;
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (view === 'favorites') { state.limit = 36; renderChannels(); }
  else if (!home) await loadChannels();
}

function selectRootCategory(id) {
  const category = state.categories.find((item) => String(item.id) === String(id));
  if (!category) return;
  state.category = category.id;
  state.categoryPath = [category];
  renderCategories();
  void loadChannels();
}

function findChannel(id) {
  return [...state.channels, ...state.recommended, ...favorites].find((channel) => String(channel.id) === id);
}

function toggleFavorite(id) {
  const channel = findChannel(id);
  if (!channel) return;
  const exists = favorites.some((item) => String(item.id) === id);
  if (!exists && favorites.length >= 500) { toast('Your lineup is full. Remove a channel to add another.'); return; }
  favorites = exists ? favorites.filter((item) => String(item.id) !== id) : [...favorites, { id: channel.id, name: channel.name, logo: channel.logo }];
  try { localStorage.setItem('yatv:favorites:v1', JSON.stringify(favorites)); } catch { toast('Saved for this visit. Your browser couldn’t store the lineup.'); }
  updateFavoriteCount();
  toast(exists ? 'Removed from your lineup' : 'Added to your lineup');
  if (state.view === 'favorites' || (!state.loading && ['channels', 'search'].includes(state.view))) renderChannels();
  $('#recommended-channels').innerHTML = state.recommended.map((item) => channelCard(item, favorites, true)).join('');
}

document.addEventListener('click', (event) => {
  const target = event.target.closest('button');
  if (!target) return;
  if (target.dataset.view) void setView(target.dataset.view);
  if (target.dataset.filter) { state.filter = target.dataset.filter; renderEvents(); }
  if (target.dataset.category) selectRootCategory(target.dataset.category);
  if (target.dataset.subcategory) {
    const category = state.subcategories.find((item) => String(item.id) === target.dataset.subcategory);
    if (category) { state.categoryPath.push(category); void loadChannels(); }
  }
  if (target.hasAttribute('data-category-back') && state.categoryPath.length > 1) {
    state.categoryPath.pop();
    void loadChannels();
  }
  if (target.dataset.favorite) toggleFavorite(target.dataset.favorite);
  if (target.dataset.openEvent) {
    const item = state.events.find((match) => String(match.id) === target.dataset.openEvent);
    if (item) void openPlayer('event', item);
  }
  if (target.dataset.openChannel) {
    const item = findChannel(target.dataset.openChannel);
    if (item) void openPlayer('channel', item);
  }
  if (target.dataset.retry === 'events') void loadEvents();
  if (target.dataset.retry === 'channels') void loadChannels();
  if (target.dataset.retry === 'recommended') void loadRecommended();
});

$('#refresh-events').addEventListener('click', () => { void loadEvents(); });
$('#refresh-channels').addEventListener('click', () => { void loadChannels(); });
$('#load-more').addEventListener('click', () => { state.limit += 36; renderChannels(); });
$('#search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  state.query = $('#search-input').value.trim();
  if (state.query) { $('#search-input').blur(); void setView('search'); }
});
$('#search-input').addEventListener('search', () => { if (!$('#search-input').value && state.view === 'search') void setView('channels'); });
document.addEventListener('error', (event) => {
  if (event.target instanceof HTMLImageElement) event.target.hidden = true;
}, true);
document.addEventListener('load', (event) => {
  if (event.target instanceof HTMLImageElement) event.target.classList.add('loaded');
}, true);

$('#today-label').textContent = new Date().toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
$('#timezone-label').textContent = new Date().toLocaleTimeString([], { timeZoneName: 'short' }).split(' ').at(-1);
updateFavoriteCount();
void loadEvents();
void loadRecommended();
setInterval(() => { if (state.view === 'home' && state.events.length && !$('#refresh-events').disabled) renderEvents(); }, 60_000);
