import { DEFAULT_PALETTE, LEVELS, MEDALS, PALETTES, RULESET, paletteAllowed, resolveSheet, scorePrint, validateTrace } from './rules.js';

const storageKey = 'hold-to-print.profile.v1';
const defaults = { sound: true, haptics: true, palette: DEFAULT_PALETTE };

export function impression(sheet, trace, palette, time = Date.now()) {
  const recorded = validateTrace(trace);
  if (!sheet || !recorded || !paletteAllowed(palette)) return null;
  return { sheet: sheet.key, trace: recorded, palette, time, ...scorePrint(sheet, recorded) };
}

function restoreImpression(input) {
  if (!input || !Number.isFinite(input.time)) return null;
  const item = impression(resolveSheet(input.sheet), input.trace, input.palette, input.time);
  if (item && typeof input.remoteId === 'string' && /^[a-f0-9]{24}$/.test(input.remoteId)) item.remoteId = input.remoteId;
  return item;
}

function parseSaved(value) {
  try { return JSON.parse(value); } catch { return null; }
}

function readSaved() {
  try { return parseSaved(localStorage.getItem(storageKey)); } catch { return null; }
}

function restoreProfile(saved) {
  const best = Object.create(null);
  for (const candidate of Object.values(saved?.best ?? {})) {
    const restored = restoreImpression(candidate);
    if (restored && (!best[restored.sheet] || restored.score > best[restored.sheet].score)) best[restored.sheet] = restored;
  }
  const settings = { ...defaults };
  for (const name of ['sound', 'haptics']) {
    if (typeof saved?.settings?.[name] === 'boolean') settings[name] = saved.settings[name];
  }
  const profile = { best, latest: restoreImpression(saved?.latest), settings };
  if (canUsePalette(profile, saved?.settings?.palette)) settings.palette = saved.settings.palette;
  return profile;
}

export const loadProfile = () => restoreProfile(readSaved());

function sameImpression(a, b) {
  return a.time === b.time && a.sheet === b.sheet && a.palette === b.palette &&
    a.trace.every((stamp, index) => stamp.every((value, field) => value === b.trace[index][field]));
}

function better(previous, candidate) {
  if (!candidate) return previous;
  if (!previous || candidate.score > previous.score || candidate.score === previous.score && candidate.time < previous.time) return candidate;
  return !previous.remoteId && candidate.remoteId && sameImpression(previous, candidate)
    ? candidate : previous;
}

function latest(previous, candidate) {
  if (!candidate) return previous;
  if (!previous || candidate.time > previous.time) return candidate;
  return !previous.remoteId && candidate.remoteId && sameImpression(previous, candidate)
    ? candidate : previous;
}

function trimDaily(profile) {
  const daily = Object.keys(profile.best).filter(key => key.startsWith('d-')).sort();
  for (const key of daily.slice(0, -60)) delete profile.best[key];
}

function mergeProfile(profile, incoming, setting) {
  const value = profile.settings[setting];
  for (const [sheet, item] of Object.entries(incoming.best)) profile.best[sheet] = better(profile.best[sheet], item);
  profile.latest = latest(profile.latest, incoming.latest);
  Object.assign(profile.settings, incoming.settings);
  if (setting) profile.settings[setting] = value;
  trimDaily(profile);
  if (!canUsePalette(profile, profile.settings.palette)) profile.settings.palette = DEFAULT_PALETTE;
}

export function saveProfile(profile, setting) {
  const saved = readSaved();
  if (saved) mergeProfile(profile, restoreProfile(saved), setting);
  try { localStorage.setItem(storageKey, JSON.stringify(profile)); }
  catch { return false; }
  return true;
}

export function syncProfile(profile, event) {
  if (event.key !== storageKey || !event.newValue) return false;
  const saved = parseSaved(event.newValue);
  if (!saved) return false;
  const incoming = restoreProfile(saved);
  mergeProfile(profile, incoming);
  const keepsUnseenRecord = Object.entries(profile.best).some(([sheet, item]) =>
    better(incoming.best[sheet], item) !== incoming.best[sheet]);
  if (keepsUnseenRecord || latest(incoming.latest, profile.latest) !== incoming.latest) saveProfile(profile);
  return true;
}

export function recordImpression(profile, item) {
  const previous = profile.best[item.sheet];
  const record = !previous || item.score > previous.score;
  if (record) profile.best[item.sheet] = item;
  profile.latest = item;
  trimDaily(profile);
  return record;
}

export function medalPoints(profile) {
  return LEVELS.reduce((total, { key }) => total + MEDALS[profile.best[key]?.medal ?? 'none'].points, 0);
}

export function levelUnlocked(profile, key) {
  const index = LEVELS.findIndex(level => level.key === key);
  if (index <= 0) return true;
  return (profile.best[LEVELS[index - 1].key]?.score ?? 0) >= MEDALS.bronze.minimum;
}

export function firstUnfinished(profile) {
  return LEVELS.find(level => !profile.best[level.key]?.score || profile.best[level.key].score < MEDALS.bronze.minimum) ?? LEVELS.at(-1);
}

export const canUsePalette = (profile, key) => paletteAllowed(key) && medalPoints(profile) >= PALETTES[key].medals;

export function writeInvite(item) {
  return btoa(JSON.stringify([RULESET, item.sheet, item.palette, item.trace])).replace(/=+$/, '')
    .replaceAll('+', '-').replaceAll('/', '_');
}

export function readInvite(encoded) {
  if (typeof encoded !== 'string' || encoded.length > 300 || !/^[\w-]+$/.test(encoded)) return null;
  try {
    const [version, key, palette, trace] = JSON.parse(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')));
    if (version !== RULESET) return null;
    return impression(resolveSheet(key), trace, palette, 0);
  } catch {
    return null;
  }
}
