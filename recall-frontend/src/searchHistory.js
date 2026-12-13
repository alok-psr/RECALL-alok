const STORAGE_KEY = 'recall.searchHistory.v1';
const MAX_ENTRIES = 20;
const VALID_MODES = new Set(['all', 'text', 'visual']);

function optionalId(value, allowZero = false) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id >= (allowZero ? 0 : 1) ? id : null;
}

function parseEntry(entry) {
  if (!entry || typeof entry.query !== 'string') return null;
  const query = entry.query.trim().replace(/\s+/g, ' ');
  if (!query || Array.from(query).length > 180 || !Number.isSafeInteger(entry.time) || entry.time < 0) return null;
  return {
    query,
    mode: VALID_MODES.has(entry.mode) ? entry.mode : 'all',
    folderId: optionalId(entry.folderId),
    categoryId: optionalId(entry.categoryId, true),
    time: entry.time,
  };
}

function entryKey(entry) {
  return JSON.stringify([entry.query.normalize('NFKC').toLowerCase(), entry.mode, entry.folderId, entry.categoryId]);
}

function cleanEntries(entries) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of entries) {
    const entry = parseEntry(raw);
    if (!entry) continue;
    const key = entryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
    if (result.length === MAX_ENTRIES) break;
  }
  return result;
}

export function loadHistory(storage) {
  try {
    const source = storage === undefined ? globalThis.localStorage : storage;
    const serialized = source?.getItem(STORAGE_KEY);
    return serialized ? cleanEntries(JSON.parse(serialized)) : [];
  } catch {
    return [];
  }
}

export function storeHistory(entries, storage) {
  try {
    const source = storage === undefined ? globalThis.localStorage : storage;
    if (!source) return false;
    const clean = cleanEntries(entries);
    if (clean.length === 0 && typeof source.removeItem === 'function') {
      source.removeItem(STORAGE_KEY);
    } else {
      source.setItem(STORAGE_KEY, JSON.stringify(clean));
    }
    return true;
  } catch {
    return false;
  }
}

export function addHistory(entries, entry) {
  if (!entry) return cleanEntries(entries);
  return cleanEntries([{ ...entry, time: entry.time ?? Date.now() }, ...(Array.isArray(entries) ? entries : [])]);
}

export function removeHistory(entries, entry) {
  const parsed = parseEntry(entry ? { ...entry, time: 0 } : null);
  const key = parsed && entryKey(parsed);
  return cleanEntries(entries).filter((candidate) => entryKey(candidate) !== key);
}
