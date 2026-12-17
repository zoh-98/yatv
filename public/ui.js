export const $ = (selector) => document.querySelector(selector);

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

export function icon(name, className = '') {
  return `<svg class="icon ${className}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

export function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

export function logo(name, url, className = '') {
  const source = safeUrl(url);
  const initials = String(name ?? '?').trim().split(/\s+/).map((word) => Array.from(word)[0]).slice(0, 2).join('');
  return `<span class="team-logo ${className}"><span class="logo-initials" aria-hidden="true">${escapeHtml(initials)}</span>${source ? `<img src="${escapeHtml(source)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
}

export function eventState(event, now = Date.now()) {
  const start = Number(event.start_time) * 1000;
  const end = Number(event.end_time) * 1000;
  if (!Number.isFinite(start) || start <= 0) return { key: 'scheduled', label: 'Scheduled' };
  if (Number.isFinite(end) && end > start && now >= end) return { key: 'finished', label: 'Full time' };
  if (now >= start && end > now) return { key: 'live', label: 'Live now' };
  if (now >= start) return { key: 'scheduled', label: 'Scheduled' };
  return { key: 'upcoming', label: 'Upcoming' };
}

export function timeLabel(timestamp) {
  const date = new Date(Number(timestamp) * 1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : 'TBA';
}

export function dateLabel(timestamp) {
  const date = new Date(Number(timestamp) * 1000);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
}

export function badge(event) {
  const status = eventState(event);
  return `<span class="status-badge ${status.key}">${status.key === 'live' ? '<span class="live-dot"></span>' : ''}${status.label}</span>`;
}

export function eventCard(event) {
  return `<button class="event-card" data-open-event="${escapeHtml(event.id)}"><span class="event-card-top"><span class="event-league" dir="auto">${escapeHtml(event.champions || 'Matchday')}</span>${badge(event)}</span><span class="teams"><span class="team">${logo(event.team_1?.name, event.team_1?.logo)}<b dir="auto">${escapeHtml(event.team_1?.name || 'Home team')}</b></span><span class="match-time"><strong>${timeLabel(event.start_time)}</strong><span>${dateLabel(event.start_time)}</span></span><span class="team">${logo(event.team_2?.name, event.team_2?.logo)}<b dir="auto">${escapeHtml(event.team_2?.name || 'Away team')}</b></span></span><span class="event-card-bottom"><span>${icon('tv')}<span>${escapeHtml(event.channel || 'Channel TBA')}</span></span><span class="details-link">Match details ${icon('up-right')}</span></span></button>`;
}

export function channelCard(channel, favorites, compact = false) {
  const saved = favorites.some((item) => String(item.id) === String(channel.id));
  return `<article class="channel-card ${compact ? 'compact' : ''}"><button class="channel-open" data-open-channel="${escapeHtml(channel.id)}">${logo(channel.name, channel.logo, 'channel-logo')}<span class="channel-info"><b dir="auto">${escapeHtml(channel.name)}</b><span>${compact ? 'Live channel' : 'Live TV'} <i></i> ${compact ? 'Tune in' : 'Select to watch'}</span></span>${compact ? icon('chevron', 'channel-chevron') : `<span class="channel-play">${icon('play')}</span>`}</button><button class="favorite-button ${saved ? 'saved' : ''}" data-favorite="${escapeHtml(channel.id)}" aria-label="${saved ? 'Remove' : 'Add'} ${escapeHtml(channel.name)} ${saved ? 'from' : 'to'} my lineup" aria-pressed="${saved}">${icon('heart')}</button></article>`;
}

export function subcategoryCard(category) {
  const count = Number(category.child_count);
  const description = count > 0 ? `${count} subcategories` : 'Browse channels';
  return `<button class="subcategory-card" data-subcategory="${escapeHtml(category.id)}" dir="auto">${logo(category.name, category.logo, 'subcategory-logo')}<span class="subcategory-info"><b>${escapeHtml(category.name)}</b><span>${description}</span></span>${icon('chevron', 'subcategory-chevron')}</button>`;
}

export function emptyState(title, description, symbol = 'tv', action = '') {
  return `<div class="empty-state"><span>${icon(symbol)}</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(description)}</p>${action}</div>`;
}

export function errorState(error, action) {
  return emptyState('A little interruption', error.message, 'alert', `<button class="button button-outline" data-retry="${action}">${icon('refresh')}Try again</button>`);
}

export function skeletons(count, type = '') {
  return Array.from({ length: count }, () => `<div class="skeleton skeleton-card ${type}" aria-hidden="true"><div></div><div></div><div></div></div>`).join('');
}

let toastTimer;
export function toast(message) {
  clearTimeout(toastTimer);
  const element = $('#toast');
  element.textContent = message;
  element.hidden = false;
  toastTimer = setTimeout(() => { element.hidden = true; }, 2500);
}
