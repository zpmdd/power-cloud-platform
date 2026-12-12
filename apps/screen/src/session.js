// Tab-local, consumed once on a real reload. No API response or business value is cached.
const key = 'screen:reload';

export function saveOnReload(state) {
  try {
    sessionStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Storage can be disabled. The station and month still travel in the URL.
  }
}

export function loadOnReload(site, month, deviceId) {
  try {
    const saved = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    const navigation = /** @type {PerformanceNavigationTiming} */ (performance.getEntriesByType('navigation')[0]);
    if (!saved || navigation?.type !== 'reload') return null;
    return validateState(JSON.parse(saved), site, month, deviceId);
  } catch {
    return null;
  }
}

export function validateState(state, site, month, deviceId = null) {
  if (state?.site !== site || state.month !== month) return null;
  // The address is authoritative. A saved camera must not target a previous device.
  if ((state.device ?? null) !== deviceId) return null;
  if (!['all', 'arrays', 'grid'].includes(state.view) ||
      !['all', 'normal', 'warning'].includes(state.filter)) return null;
  if (state.typeFilter != null && (typeof state.typeFilter !== 'string' || !state.typeFilter.trim() ||
      state.filter === 'normal')) return null;
  const vector = value => Array.isArray(value) && value.length === 3 &&
    value.every(v => Number.isFinite(v) && Math.abs(v) <= 350);
  if (state.pose && !(vector(state.pose.eye) && vector(state.pose.target))) return null;
  return state;
}
