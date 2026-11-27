import { AppSettings, HistoryEntry, VideoItem, AiProvider, AI_PROVIDERS, Periodo, SavedSearch } from './types';
import { FAMIGLIA, SEGNAPOSTO_CHIAVE, PONTE_FAMIGLIA } from './famiglia';
import type { VideoChatMessage } from './videoChat';

export const DEFAULT_BRIDGE_URL: string = '';

const SETTINGS_KEY = 'tubo_settings_v1';
const HISTORY_KEY = 'tubo_history_v1';
const WATCH_LATER_KEY = 'tubo_watch_later_v1';
const SELECTED_AI_KEY = 'tubo_selected_ai_v1';
const SEARCHES_KEY = 'tubo_searches_v1';
const REVIEWS_KEY = 'tubo_commenti_v1';
const DIGEST_KEY = 'tubo_trascrizioni_v1';
const VIDEO_CHAT_KEY = 'tubo_chat_video_v1';
export const CACHE_RICERCHE_YT = 'tubo_cache_ricerche_yt_v1';
export const CACHE_CANALI_YT = 'tubo_cache_canali_yt_v1';
export const CACHE_CHI_PARLA = 'tubo_chi_parla_v1';
export const CACHE_CHI_E_CANALE = 'tubo_chi_e_canale_v1';
export const UN_GIORNO = 24 * 60 * 60 * 1000;

const EVICTABLE_KEYS = [
  CACHE_RICERCHE_YT,
  CACHE_CANALI_YT,
  CACHE_CHI_PARLA,
  CACHE_CHI_E_CANALE,
  REVIEWS_KEY,
  DIGEST_KEY,
  VIDEO_CHAT_KEY,
  SEARCHES_KEY,
];

export const DEFAULT_SETTINGS: AppSettings = {
  youtubeApiKey: '',
  bridgeUrl: DEFAULT_BRIDGE_URL,
  bridgeToken: '',
  defaultProvider: 'nemotron',
  demoMode: false,
  theme: 'dark',
  aiLanguage: 'it',
  videoLanguages: [],
};

const memoryStore = new Map<string, string>();

function getStorageItem(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
      return (globalThis as any).localStorage.getItem(key);
    }
  } catch {
    // fallback
  }
  return memoryStore.get(key) ?? null;
}

function setStorageItem(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return;
    }
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
      (globalThis as any).localStorage.setItem(key, value);
      return;
    }
  } catch {
    // fallback
  }
  memoryStore.set(key, value);
}

function removeStorageItem(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
      return;
    }
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
      (globalThis as any).localStorage.removeItem(key);
      return;
    }
  } catch {
    // fallback
  }
  memoryStore.delete(key);
}

// --- IMPOSTAZIONI ---

export function loadSettings(): AppSettings {
  try {
    const raw = getStorageItem(SETTINGS_KEY);
    if (!raw) return conChiaviFamiglia(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    const def = (parsed.defaultProvider && Object.keys(AI_PROVIDERS).includes(parsed.defaultProvider))
      ? parsed.defaultProvider
      : 'nemotron';
    return conChiaviFamiglia({
      ...DEFAULT_SETTINGS,
      ...parsed,
      defaultProvider: def,
    });
  } catch {
    return conChiaviFamiglia(DEFAULT_SETTINGS);
  }
}

/** In TuboF chiave YouTube e ponte sono sul server: qui solo segnaposto (mai demo). */
function conChiaviFamiglia(s: AppSettings): AppSettings {
  if (!FAMIGLIA) return s;
  return { ...s, youtubeApiKey: SEGNAPOSTO_CHIAVE, bridgeUrl: PONTE_FAMIGLIA, bridgeToken: SEGNAPOSTO_CHIAVE, demoMode: false };
}

let lastSavePersisted = true;

export function lastSettingsSavePersisted(): boolean {
  return lastSavePersisted;
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) return (globalThis as any).localStorage;
  } catch {
    // niente
  }
  return null;
}

function persistSettingsRaw(value: string): boolean {
  const ls = getLocalStorage();
  if (!ls) {
    memoryStore.set(SETTINGS_KEY, value);
    return true;
  }
  try {
    ls.setItem(SETTINGS_KEY, value);
    return true;
  } catch {
    // Spazio pieno: elimina una cache alla volta finché le impostazioni non entrano
    for (const k of EVICTABLE_KEYS) {
      try { ls.removeItem(k); } catch { /* niente */ }
      try {
        ls.setItem(SETTINGS_KEY, value);
        return true;
      } catch {
        // prova la prossima
      }
    }
  }
  memoryStore.set(SETTINGS_KEY, value);
  return false;
}

const IDB_NAME = 'tubo_backup_v1';
const IDB_STORE = 'kv';
const IDB_KEY = 'settings';

function openBackupDb(): Promise<IDBDatabase | null> {
  if (FAMIGLIA || typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveSettingsBackupIdb(settings: AppSettings): Promise<void> {
  if (FAMIGLIA || typeof indexedDB === 'undefined') return;
  const db = await openBackupDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(settings, IDB_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    try { db.close(); } catch { /* niente */ }
  }
}

async function loadSettingsBackupIdb(): Promise<Partial<AppSettings> | null> {
  if (FAMIGLIA || typeof indexedDB === 'undefined') return null;
  const db = await openBackupDb();
  if (!db) return null;
  try {
    return await new Promise<Partial<AppSettings> | null>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess = () => {
          const v = req.result;
          resolve(v && typeof v === 'object' ? (v as Partial<AppSettings>) : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } finally {
    try { db.close(); } catch { /* niente */ }
  }
}

/** Ripristina da IndexedDB eventuali chiavi/token mancanti se localStorage è stato ripulito dal browser. */
export async function restoreSettingsBackup(): Promise<AppSettings | null> {
  if (FAMIGLIA || typeof indexedDB === 'undefined') return null;
  const current = loadSettings();
  if (current.youtubeApiKey.trim() && current.bridgeToken.trim()) {
    void saveSettingsBackupIdb(current);
    return null;
  }
  const backup = await loadSettingsBackupIdb();
  if (!backup) return null;
  const bYt = typeof backup.youtubeApiKey === 'string' ? backup.youtubeApiKey.trim() : '';
  const bUrl = typeof backup.bridgeUrl === 'string' ? backup.bridgeUrl.trim() : '';
  const bTok = typeof backup.bridgeToken === 'string' ? backup.bridgeToken.trim() : '';
  if (!bYt && !bTok && !bUrl) return null;

  const patched: AppSettings = {
    ...current,
    youtubeApiKey: current.youtubeApiKey.trim() ? current.youtubeApiKey : bYt,
    bridgeUrl: current.bridgeUrl.trim() ? current.bridgeUrl : bUrl,
    bridgeToken: current.bridgeToken.trim() ? current.bridgeToken : bTok,
    defaultProvider: backup.defaultProvider && Object.keys(AI_PROVIDERS).includes(backup.defaultProvider)
      ? backup.defaultProvider
      : current.defaultProvider,
    aiLanguage: current.aiLanguage || backup.aiLanguage || 'it',
    videoLanguages: current.videoLanguages?.length ? current.videoLanguages : (Array.isArray(backup.videoLanguages) ? backup.videoLanguages : []),
    theme: current.theme || backup.theme || 'dark',
  };
  if (
    patched.youtubeApiKey === current.youtubeApiKey &&
    patched.bridgeUrl === current.bridgeUrl &&
    patched.bridgeToken === current.bridgeToken
  ) {
    return null;
  }
  return saveSettings(patched);
}

export function saveSettings(settings: Partial<AppSettings>): AppSettings {
  const current = loadSettings();
  const updated: AppSettings = { ...current, ...settings };
  try {
    lastSavePersisted = persistSettingsRaw(JSON.stringify(updated));
  } catch (err) {
    lastSavePersisted = false;
    console.error('Errore salvataggio impostazioni', err);
  }
  if (!FAMIGLIA) {
    void saveSettingsBackupIdb(updated);
    try {
      navigator?.storage?.persist?.().catch(() => {});
    } catch { /* niente */ }
  }
  return updated;
}

// --- AI PREFERITA / ATTIVA ---

export function loadSelectedAi(fallback: AiProvider = 'nemotron'): AiProvider {
  try {
    const stored = getStorageItem(SELECTED_AI_KEY) as string | null;
    if (stored === 'qwen' || stored === 'gemma') {
      return 'nemotron';
    }
    if (stored && Object.keys(AI_PROVIDERS).includes(stored)) {
      return stored as AiProvider;
    }
  } catch {
    // fallback
  }
  return fallback;
}

export function saveSelectedAi(provider: AiProvider): void {
  try {
    setStorageItem(SELECTED_AI_KEY, provider);
  } catch (err) {
    console.error('Errore salvataggio AI selezionata', err);
  }
}

// --- CRONOLOGIA ---

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = getStorageItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addToHistory(video: VideoItem): HistoryEntry[] {
  try {
    const history = loadHistory().filter((item) => item.video.id !== video.id);
    const updated: HistoryEntry[] = [{ video, watchedAt: Date.now() }, ...history].slice(0, 100);
    setStorageItem(HISTORY_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}

export function removeFromHistory(videoId: string): HistoryEntry[] {
  try {
    const updated = loadHistory().filter((item) => item.video.id !== videoId);
    setStorageItem(HISTORY_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}

export function clearHistory(): void {
  try {
    removeStorageItem(HISTORY_KEY);
  } catch (err) {
    console.error('Errore svuotamento cronologia', err);
  }
}

// --- GUARDA PIÙ TARDI ---

export function loadWatchLater(): VideoItem[] {
  try {
    const raw = getStorageItem(WATCH_LATER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function toggleWatchLater(video: VideoItem): { saved: boolean; items: VideoItem[] } {
  try {
    const current = loadWatchLater();
    const exists = current.some((item) => item.id === video.id);
    let updated: VideoItem[];
    let saved: boolean;

    if (exists) {
      updated = current.filter((item) => item.id !== video.id);
      saved = false;
    } else {
      updated = [video, ...current];
      saved = true;
    }

    setStorageItem(WATCH_LATER_KEY, JSON.stringify(updated));
    return { saved, items: updated };
  } catch {
    return { saved: false, items: [] };
  }
}

export function isVideoInWatchLater(videoId: string): boolean {
  return loadWatchLater().some((item) => item.id === videoId);
}

export function removeFromWatchLater(videoId: string): VideoItem[] {
  try {
    const updated = loadWatchLater().filter((item) => item.id !== videoId);
    setStorageItem(WATCH_LATER_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}

// Ultime ricerche: si riaprono subito, senza far lavorare di nuovo l'AI
const MAX_SEARCHES = 15;

export function loadSavedSearches(): SavedSearch[] {
  try {
    const raw = getStorageItem(SEARCHES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveSearch(entry: SavedSearch): SavedSearch[] {
  const key = (e: SavedSearch) => e.query.trim().toLowerCase() + '|' + e.provider + '|' + (e.periodo || 'auto');
  const list = [entry, ...loadSavedSearches().filter((e) => key(e) !== key(entry))].slice(0, MAX_SEARCHES);
  try {
    setStorageItem(SEARCHES_KEY, JSON.stringify(list));
  } catch {
    // spazio pieno: si tiene solo la ricerca appena fatta
    try { setStorageItem(SEARCHES_KEY, JSON.stringify([entry])); } catch { /* niente */ }
  }
  return list;
}

export function removeSavedSearch(query: string, provider: AiProvider, periodo: Periodo = 'auto'): SavedSearch[] {
  const list = loadSavedSearches().filter(
    (e) => !(e.query === query && e.provider === provider && (e.periodo || 'auto') === periodo)
  );
  try { setStorageItem(SEARCHES_KEY, JSON.stringify(list)); } catch { /* niente */ }
  return list;
}

// Riassunti e commenti già preparati (per non rifarli a ogni apertura)

export function loadReview(videoId: string): { riassunto: string; commento: string } | null {
  try {
    const all = JSON.parse(getStorageItem(REVIEWS_KEY) || '{}');
    return all[videoId] ?? null;
  } catch {
    return null;
  }
}

export function saveReview(videoId: string, review: { riassunto: string; commento: string }): void {
  try {
    const all = JSON.parse(getStorageItem(REVIEWS_KEY) || '{}');
    all[videoId] = review;
    const ids = Object.keys(all);
    for (const id of ids.slice(0, Math.max(0, ids.length - 300))) delete all[id];   // ne tiene 300
    setStorageItem(REVIEWS_KEY, JSON.stringify(all));
  } catch { /* niente */ }
}

// Riassunti dalla trascrizione (con capitoli), per video

export function loadDigest(videoId: string): { riassunto: string; capitoli: { t: number; titolo: string }[] } | null {
  try { return JSON.parse(getStorageItem(DIGEST_KEY) || '{}')[videoId] ?? null; } catch { return null; }
}

export function saveDigest(videoId: string, d: { riassunto: string; capitoli: { t: number; titolo: string }[] }): void {
  try {
    const all = JSON.parse(getStorageItem(DIGEST_KEY) || '{}');
    all[videoId] = d;
    const ids = Object.keys(all);
    for (const id of ids.slice(0, Math.max(0, ids.length - 200))) delete all[id];
    setStorageItem(DIGEST_KEY, JSON.stringify(all));
  } catch { /* niente */ }
}

// Chat sui contenuti del video (per video)

export function loadVideoChat(videoId: string): VideoChatMessage[] {
  try {
    const all = JSON.parse(getStorageItem(VIDEO_CHAT_KEY) || '{}');
    const list = all[videoId];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveVideoChat(videoId: string, messages: VideoChatMessage[]): void {
  try {
    let all: Record<string, VideoChatMessage[]> = {};
    try { all = JSON.parse(getStorageItem(VIDEO_CHAT_KEY) || '{}'); } catch { all = {}; }
    delete all[videoId];
    all[videoId] = messages.slice(-40);
    const ids = Object.keys(all);
    for (const id of ids.slice(0, Math.max(0, ids.length - 50))) delete all[id];
    setStorageItem(VIDEO_CHAT_KEY, JSON.stringify(all));
  } catch { /* spazio pieno: ignora */ }
}

export function clearVideoChat(videoId: string): void {
  try {
    const all = JSON.parse(getStorageItem(VIDEO_CHAT_KEY) || '{}');
    delete all[videoId];
    setStorageItem(VIDEO_CHAT_KEY, JSON.stringify(all));
  } catch { /* niente */ }
}


// --- Cache con scadenza (risultati YouTube, canali, «Chi parla») ---
interface CacheEntry<T> { at: number; v: T }

export function cacheGet<T>(bucket: string, key: string, maxAgeMs: number, now = Date.now()): T | null {
  try {
    const all = JSON.parse(getStorageItem(bucket) || '{}') as Record<string, CacheEntry<T>>;
    const e = all[key];
    if (!e || typeof e.at !== 'number' || now - e.at > maxAgeMs) return null;
    return e.v;
  } catch {
    return null;
  }
}

export function cacheSet<T>(bucket: string, key: string, value: T, maxEntries = 300, now = Date.now()): void {
  try {
    let all: Record<string, CacheEntry<T>> = {};
    try { all = JSON.parse(getStorageItem(bucket) || '{}'); } catch { all = {}; }
    delete all[key];
    all[key] = { at: now, v: value };
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - maxEntries))) delete all[k];
    setStorageItem(bucket, JSON.stringify(all));
  } catch { /* spazio pieno: pazienza, si rifà la chiamata */ }
}

export function cacheDelete(bucket: string, key: string): void {
  try {
    const all = JSON.parse(getStorageItem(bucket) || '{}');
    delete all[key];
    setStorageItem(bucket, JSON.stringify(all));
  } catch { /* niente */ }
}

