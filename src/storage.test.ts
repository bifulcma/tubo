import { describe, it, expect, beforeEach } from 'vitest';
import {
  loadSettings,
  saveSettings,
  loadSelectedAi,
  saveSelectedAi,
  loadHistory,
  addToHistory,
  removeFromHistory,
  clearHistory,
  loadWatchLater,
  toggleWatchLater,
  isVideoInWatchLater,
  DEFAULT_SETTINGS,
} from './storage';
import { VideoItem } from './types';

const sampleVideo: VideoItem = {
  id: 'test-1',
  title: 'Test Video',
  channelTitle: 'Test Channel',
  channelId: 'UC_test',
  description: 'Desc',
  duration: '10:00',
  durationSec: 600,
  viewCount: 100,
  publishedAt: '2024-01-01',
  thumbnailUrl: 'data:image/svg+xml,...',
  aiScore: 9.0,
  aiReason: 'Ottimo video',
};

describe('storage.ts', () => {
  beforeEach(() => {
    clearHistory();
    saveSettings(DEFAULT_SETTINGS);
    saveSelectedAi('nemotron');
    // Rimuovi video da watch later
    const wl = loadWatchLater();
    for (const item of wl) {
      toggleWatchLater(item);
    }
  });

  it('carica le impostazioni predefinite', () => {
    const s = loadSettings();
    expect(s.defaultProvider).toBe('nemotron');
    expect(s.bridgeUrl).toBe(DEFAULT_SETTINGS.bridgeUrl);
  });

  it('salva e recupera le impostazioni modificate', () => {
    saveSettings({ youtubeApiKey: 'my-api-key', defaultProvider: 'claude' });
    const s = loadSettings();
    expect(s.youtubeApiKey).toBe('my-api-key');
    expect(s.defaultProvider).toBe('claude');
  });

  it('gestisce il salvataggio e recupero dell AI selezionata', () => {
    saveSelectedAi('argon');
    expect(loadSelectedAi()).toBe('argon');
  });

  it('gestisce la cronologia aggiungendo e rimuovendo elementi', () => {
    clearHistory();
    expect(loadHistory()).toHaveLength(0);
    addToHistory(sampleVideo);
    let hist = loadHistory();
    expect(hist).toHaveLength(1);
    expect(hist[0].video.id).toBe('test-1');

    removeFromHistory('test-1');
    expect(loadHistory()).toHaveLength(0);

    addToHistory(sampleVideo);
    clearHistory();
    expect(loadHistory()).toHaveLength(0);
  });

  it('gestisce la lista Guarda più tardi con toggle', () => {
    // Assicuriamoci che non sia già presente
    if (isVideoInWatchLater('test-1')) {
      toggleWatchLater(sampleVideo);
    }
    expect(isVideoInWatchLater('test-1')).toBe(false);

    const added = toggleWatchLater(sampleVideo);
    expect(added.saved).toBe(true);
    expect(isVideoInWatchLater('test-1')).toBe(true);
    expect(loadWatchLater().some((v) => v.id === 'test-1')).toBe(true);

    const removed = toggleWatchLater(sampleVideo);
    expect(removed.saved).toBe(false);
    expect(isVideoInWatchLater('test-1')).toBe(false);
  });
});

describe('ultime ricerche', () => {
  it('salva, toglie i doppioni e rimuove', async () => {
    const { saveSearch, loadSavedSearches, removeSavedSearch } = await import('./storage');
    const base = { provider: 'nemotron' as const, at: 1, status: { step: 'done' as const, message: 'ok' }, results: [] };
    saveSearch({ ...base, query: 'Schmitt' });
    saveSearch({ ...base, query: 'Bach' });
    saveSearch({ ...base, query: 'schmitt ', at: 2 });
    const list = loadSavedSearches();
    expect(list.map((e) => e.query)).toEqual(['schmitt ', 'Bach']);
    expect(removeSavedSearch('Bach', 'nemotron').map((e) => e.query)).toEqual(['schmitt ']);
  });
});

describe('cache con scadenza', async () => {
  const { cacheGet, cacheSet } = await import('./storage');
  it('restituisce il valore entro la scadenza e null dopo', () => {
    cacheSet('test_cache', 'k', [1, 2], 10, 1000);
    expect(cacheGet('test_cache', 'k', 500, 1400)).toEqual([1, 2]);
    expect(cacheGet('test_cache', 'k', 500, 1600)).toBeNull();
    expect(cacheGet('test_cache', 'altro', 500, 1400)).toBeNull();
  });

  it('tiene solo le voci più recenti', () => {
    for (let i = 0; i < 5; i++) cacheSet('test_cache2', 'k' + i, i, 3, 1000);
    expect(cacheGet('test_cache2', 'k0', 1e9, 1000)).toBeNull();
    expect(cacheGet('test_cache2', 'k4', 1e9, 1000)).toBe(4);
  });
});

describe('chat video', () => {
  it('salva, carica e cancella la conversazione per video', async () => {
    const { loadVideoChat, saveVideoChat, clearVideoChat } = await import('./storage');
    clearVideoChat('vid-1');
    expect(loadVideoChat('vid-1')).toEqual([]);

    const msgs = [
      { role: 'user' as const, content: 'Di cosa parla?', at: 100 },
      { role: 'assistant' as const, content: 'Parla di filosofia a [1:20].', at: 200, mode: 'full' as const },
    ];
    saveVideoChat('vid-1', msgs);
    expect(loadVideoChat('vid-1')).toEqual(msgs);

    clearVideoChat('vid-1');
    expect(loadVideoChat('vid-1')).toEqual([]);
  });
});


describe('salvataggio affidabile delle impostazioni', () => {
  it('libera le cache se localStorage è pieno e riesce a salvare il token', async () => {
    const { saveSettings, loadSettings, lastSettingsSavePersisted, CACHE_RICERCHE_YT } = await import('./storage');
    const store = new Map<string, string>([[CACHE_RICERCHE_YT, 'vecchia-cache']]);
    const orig = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === 'tubo_settings_v1' && store.has(CACHE_RICERCHE_YT)) {
          throw new Error('QuotaExceededError');
        }
        store.set(k, v);
      },
      removeItem: (k: string) => { store.delete(k); },
    };
    try {
      saveSettings({ youtubeApiKey: 'yt-ok', bridgeToken: 'tok-ok' });
      expect(lastSettingsSavePersisted()).toBe(true);
      expect(store.has(CACHE_RICERCHE_YT)).toBe(false);
      expect(loadSettings().bridgeToken).toBe('tok-ok');
    } finally {
      (globalThis as any).localStorage = orig;
    }
  });

  it('segna lastSettingsSavePersisted=false senza crash se localStorage rifiuta sempre', async () => {
    const { saveSettings, lastSettingsSavePersisted } = await import('./storage');
    const orig = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => {},
    };
    try {
      const saved = saveSettings({ bridgeToken: 'solo-ram' });
      expect(lastSettingsSavePersisted()).toBe(false);
      expect(saved.bridgeToken).toBe('solo-ram');
    } finally {
      (globalThis as any).localStorage = orig;
    }
  });
});
