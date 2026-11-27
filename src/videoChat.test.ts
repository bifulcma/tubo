import { describe, it, expect, vi } from 'vitest';
import {
  askVideoChat,
  buildTranscriptChunks,
  parseTimestamp,
  retrieveRelevantChunks,
  splitTextWithTimestamps,
  VideoChatMeta,
} from './videoChat';
import { DEFAULT_SETTINGS } from './storage';
import { VideoItem } from './types';

function sseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (i < chunks.length) {
        c.enqueue(enc.encode(chunks[i++]));
      } else {
        c.close();
      }
    },
  });
}

function makeVideo(id: string): VideoItem {
  return {
    id,
    title: 'Lezione sul Katechon',
    channelTitle: 'Archivio Filosofia',
    channelId: 'UC_arch',
    description: 'Analisi storica e filosofica.',
    duration: '1:45:00',
    durationSec: 6300,
    viewCount: 1500,
    publishedAt: '2025-05-10',
    thumbnailUrl: '',
  };
}

describe('timestamp e parsing testo', () => {
  it('parsifica timestamp validi e scarta quelli non validi', () => {
    expect(parseTimestamp('0:05')).toBe(5);
    expect(parseTimestamp('12:34')).toBe(12 * 60 + 34);
    expect(parseTimestamp('1:02:03')).toBe(3600 + 2 * 60 + 3);
    expect(parseTimestamp('99:99')).toBeNull();
    expect(parseTimestamp('1:75:00')).toBeNull();
    expect(parseTimestamp('abc')).toBeNull();
  });

  it('divide il testo riconoscendo timestamp singoli, intervalli e liste', () => {
    const parts = splitTextWithTimestamps(
      'Inizia a [12:34], riprende a [1:02:03], approfondisce in [12:30–14:00] e [2:10, 15:40], ma ignora [99:99] e [nota].'
    );
    const ts = parts.filter((p) => p.type === 'timestamp');
    expect(ts).toEqual([
      { type: 'timestamp', label: '12:34', seconds: 754 },
      { type: 'timestamp', label: '1:02:03', seconds: 3723 },
      { type: 'timestamp', label: '12:30–14:00', seconds: 750 },
      { type: 'timestamp', label: '2:10', seconds: 130 },
      { type: 'timestamp', label: '15:40', seconds: 940 },
    ]);
    const textJoined = parts
      .filter((p) => p.type === 'text')
      .map((p) => (p.type === 'text' ? p.value : ''))
      .join('');
    expect(textJoined).toContain('[99:99]');
    expect(textJoined).toContain('[nota]');
  });
});

describe('chunking e BM25', () => {
  it('costruisce finestre temporali sovrapposte con marcatori [mm:ss]', () => {
    const segs = [
      { t: 0, s: 'Introduzione al tema' },
      { t: 35, s: 'Primo sviluppo' },
      { t: 65, s: 'Ponte verso il secondo blocco' },
      { t: 100, s: 'Conclusione parziale' },
    ];
    const chunks = buildTranscriptChunks(segs, 75, 55);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].text).toContain('[0:00]');
    expect(chunks[0].text).toContain('Ponte verso il secondo blocco');
    expect(chunks[1].text).toContain('Ponte verso il secondo blocco');
    expect(chunks[1].text).toContain('Conclusione parziale');
  });

  it('classifica i chunk pertinenti con BM25, gestisce accenti/prefissi e ordina cronologicamente', () => {
    const chunks = [
      { id: 0, startSec: 0, endSec: 60, text: '[0:00] Benvenuti alla lezione introduttiva di storia.' },
      { id: 1, startSec: 60, endSec: 120, text: '[1:00] Qui si analizza la crisi economica e finanziaria del 1929.' },
      { id: 2, startSec: 120, endSec: 180, text: '[2:00] Breve digressione sulla letteratura francese.' },
      { id: 3, startSec: 180, endSec: 240, text: '[3:00] Perche il katechon rappresenta un freno politico secondo Schmitt.' },
    ];
    const selected = retrieveRelevantChunks(chunks, 'perché il fattore economico e katechon', 160);
    const ids = selected.map((c) => c.id);
    expect(ids).toContain(1);
    expect(ids).toContain(3);
    // Ordine cronologico garantito
    for (let i = 1; i < selected.length; i++) {
      expect(selected[i].startSec).toBeGreaterThanOrEqual(selected[i - 1].startSec);
    }
  });

  it('campiona in modo distribuito quando nessun termine trova riscontro', () => {
    const chunks = Array.from({ length: 12 }, (_, i) => ({
      id: i,
      startSec: i * 60,
      endSec: (i + 1) * 60,
      text: `[${i}:00] Contenuto generico numero ${i} sul tema generale della conferenza.`,
    }));
    const selected = retrieveRelevantChunks(chunks, 'argomento totalmente assente xyz', 240);
    expect(selected.length).toBeGreaterThan(1);
    expect(selected[0].id).toBe(0);
    expect(selected[selected.length - 1].id).toBeGreaterThan(0);
  });
});

describe('askVideoChat', () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    bridgeUrl: 'https://ponte.esempio.ts.net:8443',
    bridgeToken: 'tok-test',
    demoMode: false,
  };

  it('in modalità full non mette la trascrizione in system e mantiene prefisso stabile tra i turni', async () => {
    const video = makeVideo('vid-full-01');
    const segs = [
      { t: 5, s: 'Prima parte sul diritto pubblico.' },
      { t: 45, s: 'Seconda parte su Carl Schmitt e il katechon.' },
    ];

    const askBodies: any[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/trascrizione')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, segmenti: segs }) };
      }
      const body = JSON.parse(String(init?.body || '{}'));
      askBodies.push(body);
      const reply = askBodies.length === 1 ? 'Parla del katechon a [0:45].' : 'Lo collega al diritto a [0:05].';
      return {
        ok: true,
        status: 200,
        body: sseStream([
          'event: meta\ndata: {}\n\n',
          `event: text\ndata: ${JSON.stringify({ t: reply.slice(0, 10) })}\n\n`,
          `event: text\ndata: ${JSON.stringify({ t: reply.slice(10) })}\n\n`,
          'event: done\ndata: {}\n\n',
        ]),
      };
    });

    const streamed1: string[] = [];
    const metas1: VideoChatMeta[] = [];
    const res1 = await askVideoChat({
      video,
      provider: 'nemotron',
      settings,
      history: [],
      question: 'Di cosa parla?',
      onChunk: (c) => streamed1.push(c),
      onMeta: (m) => { metas1.push(m); },
      fetchFn: fetchFn as any,
    });

    expect(res1.mode).toBe('full');
    expect(metas1[0]).toEqual({ mode: 'full', chunksUsed: undefined, totalChunks: undefined });
    expect(streamed1.join('')).toBe('Parla del katechon a [0:45].');
    expect(askBodies[0].system.length).toBeLessThan(3000);
    expect(askBodies[0].system).not.toContain('Prima parte sul diritto pubblico');
    expect(askBodies[0].messages[0].content).toContain('TRASCRIZIONE COMPLETA:');

    const res2 = await askVideoChat({
      video,
      provider: 'nemotron',
      settings,
      history: [
        { role: 'user', content: 'Di cosa parla?', at: 1 },
        { role: 'assistant', content: res1.answer, at: 2 },
      ],
      question: 'Approfondisci il primo punto',
      fetchFn: fetchFn as any,
    });

    expect(res2.answer).toBe('Lo collega al diritto a [0:05].');
    expect(askBodies[1].messages).toHaveLength(3);
    expect(askBodies[1].messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(askBodies[1].messages[0].content).toBe(askBodies[0].messages[0].content);
  });

  it('in modalità rag seleziona solo i chunk pertinenti e arricchisce follow-up brevi', async () => {
    const video = makeVideo('vid-rag-001');
    const segs = [
      { t: 0, s: 'Introduzione generale sulla geografia europea e sui confini marittimi.' },
      { t: 80, s: 'Analisi dell energia nucleare in Francia negli anni settanta.' },
      { t: 160, s: 'Discussione dettagliata sul katechon e sul potere frenante nella teologia politica.' },
      { t: 240, s: 'Conclusioni su musica barocca e contrappunto.' },
    ];

    const askBodies: any[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/trascrizione')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, segmenti: segs }) };
      }
      askBodies.push(JSON.parse(String(init?.body || '{}')));
      return {
        ok: true,
        status: 200,
        body: sseStream(['event: text\ndata: {"t":"Risposta RAG"}\n\n', 'event: done\ndata: {}\n\n']),
      };
    });

    const metas: VideoChatMeta[] = [];
    const res = await askVideoChat({
      video,
      provider: 'claude',
      settings,
      history: [
        { role: 'user', content: 'Spiega il katechon nella teologia politica', at: 1 },
        { role: 'assistant', content: 'È introdotto come potere frenante.', at: 2 },
      ],
      question: 'In che senso?',
      fullThresholdChars: 50,
      onMeta: (m) => { metas.push(m); },
      fetchFn: fetchFn as any,
    });

    expect(res.mode).toBe('rag');
    expect(metas[0]?.mode).toBe('rag');
    expect(metas[0]?.chunksUsed).toBeGreaterThan(0);
    const sentLast = askBodies[0].messages[askBodies[0].messages.length - 1].content;
    expect(sentLast).toContain('ESTRATTI RILEVANTI DALLA TRASCRIZIONE');
    expect(sentLast).toContain('katechon');
  });

  it('riprova una volta se fallisce prima del primo chunk, ma non riprova dopo un chunk parziale', async () => {
    const segs = [{ t: 0, s: 'Testo del video per test retry.' }];

    let askCalls1 = 0;
    const fetchRetryOk = vi.fn(async (url: string) => {
      if (url.includes('/trascrizione')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, segmenti: segs }) };
      }
      askCalls1++;
      if (askCalls1 === 1) {
        return { ok: false, status: 503, statusText: 'Busy', json: async () => ({ error: 'Occupato' }) };
      }
      return {
        ok: true,
        status: 200,
        body: sseStream(['event: text\ndata: {"t":"Recuperato"}\n\n', 'event: done\ndata: {}\n\n']),
      };
    });

    const okRes = await askVideoChat({
      video: makeVideo('vid-retry-1'),
      provider: 'argon',
      settings,
      history: [],
      question: 'Prova',
      fetchFn: fetchRetryOk as any,
    });
    expect(okRes.answer).toBe('Recuperato');
    expect(askCalls1).toBe(2);

    let askCalls2 = 0;
    const fetchPartialFail = vi.fn(async (url: string) => {
      if (url.includes('/trascrizione')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, segmenti: segs }) };
      }
      askCalls2++;
      return {
        ok: true,
        status: 200,
        body: sseStream([
          'event: text\ndata: {"t":"Pezzo parziale"}\n\n',
          'event: error\ndata: {"message":"Connessione interrotta"}\n\n',
        ]),
      };
    });

    await expect(
      askVideoChat({
        video: makeVideo('vid-retry-2'),
        provider: 'argon',
        settings,
        history: [],
        question: 'Prova',
        fetchFn: fetchPartialFail as any,
      })
    ).rejects.toThrow('Connessione interrotta');
    expect(askCalls2).toBe(1);
  });
});
