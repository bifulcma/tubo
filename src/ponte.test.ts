import { describe, it, expect, vi } from 'vitest';
import { askBridge, parseBridgeSseStream, normalizeBridgeUrl, fetchTranscript } from './ponte';

function createMockReadableStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(encoder.encode(chunks[index]));
        index++;
      } else {
        controller.close();
      }
    },
  });
}

describe('ponte.ts', () => {
  it('normalizza gli indirizzi del ponte', () => {
    expect(normalizeBridgeUrl('https://example.com/')).toBe('https://example.com');
    expect(normalizeBridgeUrl('https://example.com///')).toBe('https://example.com');
    expect(normalizeBridgeUrl('https://example.com:8443')).toBe('https://example.com:8443');
  });

  it('parsifica lo stream SSE concatenando i frammenti di testo e ignorando thinking', async () => {
    const sseData = [
      'event: meta\ndata: {"session": "123"}\n\n',
      'event: thinking\ndata: {"thought": "sto pensando alla risposta..."}\n\n',
      'event: text\ndata: {"t": "Ciao "}\n\n',
      'event: thinking\ndata: {"thought": "ancora riflessioni..."}\n\n',
      'event: text\ndata: {"t": "mondo!"}\n\n',
      'event: done\ndata: {}\n\n',
    ];

    const stream = createMockReadableStream(sseData);
    const result = await parseBridgeSseStream(stream);

    expect(result).toBe('Ciao mondo!');
  });

  it('supporta la callback onChunk durante lo streaming', async () => {
    const sseData = [
      'event: text\ndata: {"t": "Passo 1: "}\n\n',
      'event: text\ndata: {"t": "Completato."}\n\n',
      'event: done\ndata: {}\n\n',
    ];

    const chunks: string[] = [];
    const stream = createMockReadableStream(sseData);
    const result = await parseBridgeSseStream(stream, (chunk) => chunks.push(chunk));

    expect(result).toBe('Passo 1: Completato.');
    expect(chunks).toEqual(['Passo 1: ', 'Completato.']);
  });

  it('lancia un BridgeError quando riceve un evento error nello stream', async () => {
    const sseData = [
      'event: meta\ndata: {}\n\n',
      'event: error\ndata: {"message": "Limite di token superato dal provider"}\n\n',
    ];

    const stream = createMockReadableStream(sseData);
    await expect(parseBridgeSseStream(stream)).rejects.toThrow(
      'Limite di token superato dal provider'
    );
  });

  it('effettua la chiamata POST corretta con intestazioni e corpo specificati', async () => {
    const mockResponseStream = createMockReadableStream([
      'event: text\ndata: {"t": "Risultato AI"}\n\n',
      'event: done\ndata: {}\n\n',
    ]);

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: mockResponseStream,
    });

    const response = await askBridge({
      bridgeUrl: 'https://ponte.esempio.ts.net:8443',
      token: 'segreto123',
      provider: 'nemotron',
      system: 'Sei un assistente per la ricerca video',
      prompt: 'Carl Schmitt katechon',
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(response).toBe('Risultato AI');
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://ponte.esempio.ts.net:8443/ask');
    expect(init.method).toBe('POST');
    expect(init.headers['Authorization']).toBe('Bearer segreto123');
    expect(init.headers['Content-Type']).toBe('application/json');

    const body = JSON.parse(init.body);
    expect(body).toEqual({
      provider: 'nemotron',
      model: '',
      system: 'Sei un assistente per la ricerca video',
      messages: [{ role: 'user', content: 'Carl Schmitt katechon' }],
      web: false,
    });
  });

  it('supporta una conversazione multi-turno con messages', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: createMockReadableStream([
        'event: text\ndata: {"t": "Secondo turno"}\n\n',
        'event: done\ndata: {}\n\n',
      ]),
    });

    const response = await askBridge({
      bridgeUrl: 'https://ponte.esempio.ts.net:8443',
      token: 'segreto123',
      provider: 'claude',
      system: 'Sistema',
      messages: [
        { role: 'user', content: 'Prima domanda\0' },
        { role: 'assistant', content: 'Prima risposta' },
        { role: 'user', content: 'Seconda domanda' },
      ],
      fetchFn: mockFetch as unknown as typeof fetch,
    });

    expect(response).toBe('Secondo turno');
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.messages).toEqual([
      { role: 'user', content: 'Prima domanda' },
      { role: 'assistant', content: 'Prima risposta' },
      { role: 'user', content: 'Seconda domanda' },
    ]);
  });

  it('gestisce gli errori HTTP del server ponte', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      json: vi.fn().mockResolvedValue({ message: 'Token non valido' }),
    });

    await expect(
      askBridge({
        bridgeUrl: 'https://test-bridge.local',
        token: 'token-errato',
        provider: 'argon',
        prompt: 'test',
        fetchFn: mockFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow('Token non valido');
  });

  it('gestisce errore se manca bridgeUrl', async () => {
    await expect(
      askBridge({
        bridgeUrl: '',
        token: '',
        provider: 'claude',
        prompt: 'test',
      })
    ).rejects.toThrow('Indirizzo del ponte AI non configurato.');
  });
});

describe('trascrizione', () => {
  it('raggruppa a blocchi di 30 secondi con orario', async () => {
    const { transcriptToText } = await import('./ponte');
    const t = transcriptToText([{ t: 0, s: 'uno' }, { t: 10, s: 'due' }, { t: 31, s: 'tre' }, { t: 3700, s: 'quattro' }]);
    expect(t).toBe('[0:00] uno due tre\n[1:01:40] quattro');
  });

  it('chiama GET /trascrizione con il token e restituisce i pezzi', async () => {
    const { fetchTranscript } = await import('./ponte');
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, segmenti: [{ t: 1, s: 'ciao' }] }) });
    const segs = await fetchTranscript({ bridgeUrl: 'https://ponte.esempio.ts.net:8443/', token: ' x ', videoId: 'abc12345678', fetchFn: fetchFn as any });
    expect(segs).toEqual([{ t: 1, s: 'ciao' }]);
    expect(fetchFn.mock.calls[0][0]).toBe('https://ponte.esempio.ts.net:8443/trascrizione?v=abc12345678');
    expect(fetchFn.mock.calls[0][1].headers.Authorization).toBe('Bearer x');
    expect(fetchFn.mock.calls[0][1].credentials).toBe('same-origin');
  });

  it('spiega quando il video non ha sottotitoli', async () => {
    const { fetchTranscript } = await import('./ponte');
    const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({ error: 'Questo video non ha sottotitoli.' }) });
    await expect(fetchTranscript({ bridgeUrl: 'https://p', token: 'x', videoId: 'abc12345678', fetchFn: fetchFn as any })).rejects.toThrow('sottotitoli');
  });
});

describe("trascrizione in attesa dello Studio (TuboF, 04/12)", () => {
  it("richiede finché lo Studio non la manda", async () => {
    const risposte = [
      new Response(JSON.stringify({ ok: false, attesa: true }), { status: 202 }),
      new Response(JSON.stringify({ ok: false, attesa: true }), { status: 202 }),
      new Response(JSON.stringify({ ok: true, segmenti: [{ t: 1, s: "ciao" }] }), { status: 200 }),
    ];
    const fetchFn = vi.fn(async () => risposte.shift()!) as any;
    const segs = await fetchTranscript({ bridgeUrl: "/api", token: "x", videoId: "abc12345678", fetchFn, pausaMs: 1 });
    expect(segs).toEqual([{ t: 1, s: "ciao" }]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
  it("dopo troppo tempo dà un errore chiaro", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ attesa: true }), { status: 202 })) as any;
    await expect(fetchTranscript({ bridgeUrl: "/api", token: "x", videoId: "abc12345678", fetchFn, pausaMs: 1, maxAttesaMs: 5 }))
      .rejects.toThrow(/Mac Studio/);
  });
});

describe('linea caduta', () => {
  const base = { bridgeUrl: 'https://ponte.test', token: 't', provider: 'argon' as const, prompt: 'ciao' };
  const muto = (testo: string) => new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(new TextEncoder().encode(testo)); },   // poi resta aperto senza mandare altro
  });

  it('se il ponte tace troppo a lungo si ferma con un errore chiaro', async () => {
    const fetchFn = vi.fn(async () => new Response(muto('event: meta\ndata: {}\n\n')));
    await expect(askBridge({ ...base, fetchFn: fetchFn as any, maxSilenzioMs: 60 })).rejects.toThrow(/linea con lo Studio è caduta/);
  });

  it('anche se la richiesta non riceve mai risposta', async () => {
    const fetchFn = vi.fn(() => new Promise<Response>(() => {}));
    await expect(askBridge({ ...base, fetchFn: fetchFn as any, maxSilenzioMs: 60 })).rejects.toThrow(/linea con lo Studio è caduta/);
  });

  it('i segnali di vita del ponte tengono aperta un’attesa lunga', async () => {
    const enc = new TextEncoder();
    const lento = new ReadableStream<Uint8Array>({
      async start(c) {
        for (let i = 0; i < 8; i++) { await new Promise((r) => setTimeout(r, 50)); c.enqueue(enc.encode(': ping\n\n')); }
        c.enqueue(enc.encode('event: text\ndata: {"t":"ok"}\n\nevent: done\ndata: {}\n\n'));
      },
    });
    const fetchFn = vi.fn(async () => new Response(lento));
    await expect(askBridge({ ...base, fetchFn: fetchFn as any, maxSilenzioMs: 200 })).resolves.toBe('ok');
  });

  it('con «done» finisce subito anche se la linea resta aperta', async () => {
    const fetchFn = vi.fn(async () => new Response(muto('event: text\ndata: {"t":"ecco"}\n\nevent: done\ndata: {}\n\n')));
    await expect(askBridge({ ...base, fetchFn: fetchFn as any })).resolves.toBe('ecco');
  });

  it('«Annulla» resta un annullamento, non un errore di linea', async () => {
    const ctrl = new AbortController();
    const fetchFn = vi.fn((_u: string, o: RequestInit) => new Promise<Response>((_, no) => {
      o.signal!.addEventListener('abort', () => no(new DOMException('stop', 'AbortError')));
    }));
    const p = askBridge({ ...base, fetchFn: fetchFn as any, signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});
