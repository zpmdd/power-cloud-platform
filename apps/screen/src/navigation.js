import { linkedScope, scopeURL } from './data.js';

// Keep duplicate scope keys until linkedScope can validate them against the visible sites.
function screenURL(href) {
  const url = new URL(href);
  url.search = url.search.replaceAll('&amp;', '&');
  url.hash = '';
  for (const key of new Set(url.searchParams.keys())) {
    if (!['station', 'month', 'device'].includes(key)) url.searchParams.delete(key);
  }
  return url;
}

export function readAddress({ location, history }, sites) {
  const url = screenURL(location.href);
  const regional = history.state?.screenRegion === true;
  if (url.href !== location.href) history.replaceState({ screenRegion: regional }, '', url);
  return { ...linkedScope(url.search, sites), regional };
}

// Only deliberate changes create a new step. Never add refreshes to the back stack.
export function writeAddress({ location, history }, { station, month, device, regional }, push = false) {
  // While waiting for the station list, preserve the original station/device for validation.
  const url = station ? scopeURL(location.href, station, month, device) : screenURL(location.href);
  if (!station && linkedScope(url.search, []).month !== month) url.searchParams.set('month', month);
  if (url.href === location.href && regional === (history.state?.screenRegion === true)) return;
  const state = { screenRegion: regional };
  if (push) history.pushState(state, '', url);
  else history.replaceState(state, '', url);
}
