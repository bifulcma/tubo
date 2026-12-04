import { describe, it, expect } from 'vitest';
import { normalizzaNumero, numeroBreve, descriviFase, finita, creaAudio } from './audio';

describe('normalizzaNumero', () => {
  it('accetta il formato internazionale con spazi e trattini', () => {
    expect(normalizzaNumero('+39 333 123-4567')).toBe('+393331234567');
    expect(normalizzaNumero('+33 6 12 34 56 78')).toBe('+33612345678');
  });
  it('00 diventa +', () => {
    expect(normalizzaNumero('0039 333 1234567')).toBe('+393331234567');
  });
  it('un cellulare italiano senza prefisso diventa +39', () => {
    expect(normalizzaNumero('333 1234567')).toBe('+393331234567');
  });
  it('rifiuta numeri incompleti o senza prefisso non italiani', () => {
    expect(normalizzaNumero('12345')).toBeNull();
    expect(normalizzaNumero('06 1234 5678')).toBeNull();
    expect(normalizzaNumero('+0 123456789')).toBeNull();
    expect(normalizzaNumero('ciao')).toBeNull();
  });
});

describe('stato dell\'audio', () => {
  it('mostra il numero accorciato', () => {
    expect(numeroBreve('+393331234567')).toBe('+39 333 …67');
  });
  it('descrive le fasi', () => {
    expect(descriviFase({ fase: 'italiano', fatto: 2, totale: 10 })).toContain('3 di 10');
    expect(descriviFase({ fase: 'fatto', minuti: 42, parti: 1 })).toContain('circa 42 minuti');
    expect(descriviFase({ fase: 'errore', errore: 'Questo video non ha sottotitoli.' })).toBe('Questo video non ha sottotitoli.');
    expect(finita({ fase: 'voce' })).toBe(false);
    expect(finita({ fase: 'fatto' })).toBe(true);
  });
});

describe('creaAudio', () => {
  it('manda al ponte la durata scelta (riassunto) insieme al video', async () => {
    let corpo: any = null;
    const fetchFn = (async (_u: string, o: any) => { corpo = JSON.parse(o.body); return new Response(JSON.stringify({ job: 'J1' }), { status: 202 }); }) as any;
    const id = await creaAudio({ bridgeUrl: 'https://ponte.esempio.ts.net:8443', bridgeToken: 't' } as any,
      { id: 'abcdefghijk', title: 'T', channelTitle: 'C' } as any, { numero: '+393331234567', sistema: 'signal' }, fetchFn, 10);
    expect(id).toBe('J1');
    expect(corpo).toMatchObject({ v: 'abcdefghijk', durata: 10, numero: '+393331234567' });
  });
  it('senza durata chiede tutta la trascrizione (0)', async () => {
    let corpo: any = null;
    const fetchFn = (async (_u: string, o: any) => { corpo = JSON.parse(o.body); return new Response(JSON.stringify({ job: 'J2' }), { status: 202 }); }) as any;
    await creaAudio({ bridgeUrl: 'https://p', bridgeToken: 't' } as any, { id: 'abcdefghijk' } as any, { numero: '+393331234567', sistema: 'signal' }, fetchFn);
    expect(corpo.durata).toBe(0);
  });
});
