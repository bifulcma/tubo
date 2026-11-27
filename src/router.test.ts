import { describe, it, expect } from 'vitest';
import { parseHash, buildHash, shareUrl } from './router';
import { AI_PROVIDERS } from './types';

describe('router (indirizzi per pagina)', () => {
  it('riconosce tutte le pagine', () => {
    expect(parseHash('')).toEqual({ page: 'home' });
    expect(parseHash('#/')).toEqual({ page: 'home' });
    expect(parseHash('#/video/abc123')).toEqual({ page: 'watch', id: 'abc123' });
    expect(parseHash('#/canale/UC123')).toEqual({ page: 'channel', id: 'UC123' });
    expect(parseHash('#/cronologia')).toEqual({ page: 'history' });
    expect(parseHash('#/dopo')).toEqual({ page: 'watchLater' });
    expect(parseHash('#/impostazioni')).toEqual({ page: 'settings' });
    expect(parseHash('#/sconosciuta')).toEqual({ page: 'home' });
  });

  it('legge e scrive la ricerca con caratteri speciali e AI', () => {
    const r = { page: 'search' as const, q: 'Schmitt & il «katechon»?', ai: 'claude' as const };
    const h = buildHash(r);
    expect(h.startsWith('#/cerca?q=')).toBe(true);
    expect(parseHash(h)).toEqual(r);
    expect(parseHash('#/cerca?q=ciao&ai=boh')).toEqual({ page: 'search', q: 'ciao' });
    expect(parseHash('#/cerca?q=')).toEqual({ page: 'home' });
  });

  it('andata e ritorno per ogni pagina', () => {
    for (const h of ['#/', '#/video/x_Y-1', '#/canale/UCabc', '#/cronologia', '#/dopo', '#/impostazioni']) {
      expect(buildHash(parseHash(h))).toBe(h);
    }
  });

  it('il link da condividere punta alla pagina del video dentro Tubo', () => {
    expect(shareUrl({ page: 'watch', id: 'abc' }, { origin: 'https://bifulcma.github.io', pathname: '/tubo/' }))
      .toBe('https://bifulcma.github.io/tubo/#/video/abc');
  });

  it('riconosce i provider aggiunti dinamicamente a AI_PROVIDERS', () => {
    const prevInk = AI_PROVIDERS.inkling;
    const prevGlm = AI_PROVIDERS.glm;
    const prevFlash = AI_PROVIDERS.flash;
    delete (AI_PROVIDERS as Record<string, unknown>).inkling;
    delete (AI_PROVIDERS as Record<string, unknown>).glm;
    delete (AI_PROVIDERS as Record<string, unknown>).flash;
    expect(parseHash('#/cerca?q=test&ai=inkling')).toEqual({ page: 'search', q: 'test' });
    expect(parseHash('#/cerca?q=test&ai=glm')).toEqual({ page: 'search', q: 'test' });
    expect(parseHash('#/cerca?q=test&ai=flash')).toEqual({ page: 'search', q: 'test' });
    AI_PROVIDERS.inkling = prevInk;
    AI_PROVIDERS.glm = prevGlm;
    AI_PROVIDERS.flash = prevFlash;
    expect(parseHash('#/cerca?q=test&ai=inkling')).toEqual({ page: 'search', q: 'test', ai: 'inkling' });
    expect(parseHash('#/cerca?q=test&ai=glm')).toEqual({ page: 'search', q: 'test', ai: 'glm' });
    expect(parseHash('#/cerca?q=test&ai=flash')).toEqual({ page: 'search', q: 'test', ai: 'flash' });
  });
});
