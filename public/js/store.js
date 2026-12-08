/* ============================================================
   StreamFlix — persistencia local (favoritos, preferencias, servidores)
   ============================================================ */

const FAVORITES_KEY = 'streamflix.favorites.v1';
const PREFS_KEY = 'streamflix.prefs.v1';
const CUSTOM_PROVIDERS_KEY = 'streamflix.custom-providers.v1';
const CONTINUE_KEY = 'streamflix.continue.v1';

const DEFAULT_PREFS = {
  defaultServer: 'spinflix-bot',
  subsLang: 'es'
};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function asList(value) {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && typeof item.id === 'string' && item.id) : [];
}

/* ---------------- Favoritos ---------------- */

export function getFavorites() {
  return asList(read(profileKey(FAVORITES_KEY), []));
}

export function isFavorite(id) {
  return getFavorites().some((item) => item.id === id);
}

export function toggleFavorite(item) {
  const favorites = getFavorites();
  const index = favorites.findIndex((entry) => entry.id === item.id);

  if (index >= 0) {
    const next = favorites.filter((_, i) => i !== index);
    return write(profileKey(FAVORITES_KEY), next) ? false : true;
  }

  const next = [{
    id: item.id,
    type: item.type,
    name: item.name,
    year: item.year || '',
    rating: Number(item.rating || 0),
    poster: item.poster || '',
    genres: Array.isArray(item.genres) ? item.genres : []
  }, ...favorites];
  return write(profileKey(FAVORITES_KEY), next);
}

/* ---------------- Continuar viendo ---------------- */

export function getContinueWatching() {
  return asList(read(profileKey(CONTINUE_KEY), []));
}

export function saveContinueWatching(entry) {
  const list = getContinueWatching().filter(
    (item) => !(item.id === entry.id && item.type === entry.type)
  );
  list.unshift({ ...entry, updatedAt: Date.now() });
  const next = list.slice(0, 20);
  write(profileKey(CONTINUE_KEY), next);
  return next;
}

/* ---------------- Preferencias ---------------- */

export function getPrefs() {
  return { ...DEFAULT_PREFS, ...read(PREFS_KEY, {}) };
}

export function savePrefs(patch = {}) {
  const next = { ...getPrefs(), ...patch };
  write(PREFS_KEY, next);
  return next;
}

/* ---------------- Servidores personalizados ---------------- */

export function getCustomProviders() {
  return asList(read(CUSTOM_PROVIDERS_KEY, []));
}

export function addCustomProvider(provider) {
  const list = getCustomProviders();
  list.unshift(provider);
  write(CUSTOM_PROVIDERS_KEY, list);
  return list;
}

export function deleteCustomProvider(id) {
  const list = getCustomProviders().filter((provider) => provider.id !== id);
  write(CUSTOM_PROVIDERS_KEY, list);
  return list;
}

/* Profiles are local to this browser, not online accounts. Default retains legacy data. */
export function getProfiles() {
  const profiles = read('streamflix.profiles.v1', []);
  const valid = Array.isArray(profiles) ? profiles.filter(p => p && typeof p.id === 'string' && typeof p.name === 'string' && p.id !== 'default') : [];
  return [{ id: 'default', name: 'Mi perfil' }, ...valid.slice(0, 4)];
}
export function getActiveProfile() {
  const id = read('streamflix.active-profile.v1', 'default');
  return getProfiles().find(p => p.id === id) || getProfiles()[0];
}
function profileKey(key) {
  const { id } = getActiveProfile();
  return id === 'default' ? key : `${key}.${id}`;
}
export function setActiveProfile(id) {
  if (!getProfiles().some(p => p.id === id)) return false;
  write('streamflix.active-profile.v1', id);
  return true;
}
export function createProfile(name) {
  const clean = String(name || '').trim().slice(0, 24);
  const profiles = getProfiles();
  if (!clean || profiles.length >= 5) return null;
  const profile = { id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`, name: clean };
  write('streamflix.profiles.v1', [...profiles.slice(1), profile]);
  return profile;
}
export function removeContinueWatching(id, type) {
  write(profileKey(CONTINUE_KEY), getContinueWatching().filter(item => !(item.id === id && item.type === type)));
}
