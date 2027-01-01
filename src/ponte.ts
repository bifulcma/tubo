import { AiProvider } from './types';

export interface BridgeMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface AskBridgePayload {
  provider: AiProvider;
  model: string;
  system: string;
  messages: BridgeMessage[];
  web: boolean;
  /** Seconda richiesta della stessa domanda: se la risposta è già pronta il ponte la ridà subito. */
  riprova?: true;
}

export interface AskBridgeOptions {
  bridgeUrl: string;
  token: string;
  provider: AiProvider;
  prompt?: string;
  messages?: BridgeMessage[];
  system?: string;
  model?: string;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  onChunk?: (chunk: string) => void;
  /** Se true il ponte può cercare in rete per verificare (default false). */
  web?: boolean;
  riprova?: boolean;
  /** Silenzio massimo del ponte prima di considerare caduta la linea (il ponte manda un segnale ogni 15 s). */
  maxSilenzioMs?: number;
}

export class BridgeError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'BridgeError';
  }
}

/**
 * Normalizza l'indirizzo del ponte rimuovendo eventuali slash finali.
 */
export function normalizeBridgeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export const MSG_LINEA_CADUTA = 'La linea con lo Studio è caduta mentre aspettavo la risposta. Tocca «Riprova».';

/**
 * Chiama `onCaduta` se per `maxMs` non arriva nulla. Al ritorno da una sospensione (iPhone in tasca)
 * concede altri 20 s, perché i dati già arrivati potrebbero essere ancora da leggere.
 */
function sorvegliaLinea(maxMs: number, onCaduta: () => void) {
  const passo = Math.min(5000, Math.max(10, maxMs / 4));
  let ultimo = Date.now();
  let giro = ultimo;
  const t = setInterval(() => {
    const ora = Date.now();
    if (ora - giro > passo + 10000) ultimo = Math.max(ultimo, ora - maxMs + Math.min(20000, maxMs));
    giro = ora;
    if (ora - ultimo > maxMs) {
      clearInterval(t);
      onCaduta();
    }
  }, passo);
  return { vivo: () => { ultimo = Date.now(); }, ferma: () => clearInterval(t) };
}

/**
 * Parsifica uno stream Server-Sent Events (SSE) secondo le specifiche del ponte di Tubo:
 * - evento `meta`: metadati iniziali
 * - evento `text`: dati in formato {"t": "<pezzo di testo>"} da concatenare
 * - evento `thinking`: ignorato
 * - evento `error`: dati in formato {"message": "<errore>"} -> solleva eccezione
 * - evento `done`: conclusione dello stream
 */
export async function parseBridgeSseStream(
  stream: ReadableStream<Uint8Array>,
  onChunk?: (chunk: string) => void,
  onVivo?: () => void
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';
  let finito = false;

  let currentEvent = 'message';
  let currentData = '';

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) {
      // Linea vuota indica la fine di un evento SSE
      if (currentEvent === 'text' && currentData) {
        try {
          const parsed = JSON.parse(currentData);
          if (parsed && typeof parsed.t === 'string') {
            fullText += parsed.t;
            onChunk?.(parsed.t);
          }
        } catch {
          // Se per qualche motivo non è JSON, usa currentData se non vuoto
          fullText += currentData;
          onChunk?.(currentData);
        }
      } else if (currentEvent === 'error' && currentData) {
        let msg = 'Errore sconosciuto restituito dal ponte AI';
        try {
          const parsed = JSON.parse(currentData);
          if (parsed && parsed.message) {
            msg = parsed.message;
          }
        } catch {
          msg = currentData;
        }
        throw new BridgeError(msg);
      } else if (currentEvent === 'done') {
        finito = true;
      }
      // Reset evento
      currentEvent = 'message';
      currentData = '';
      return;
    }

    if (line.startsWith(':')) {
      // Commento SSE, ignora
      return;
    }

    if (line.startsWith('event:')) {
      currentEvent = line.slice(6).trim();
      return;
    }

    if (line.startsWith('data:')) {
      const dataContent = line.slice(5).trim();
      currentData = currentData ? currentData + '\n' + dataContent : dataContent;
      return;
    }
  };

  try {
    while (!finito) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      onVivo?.();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r\n|\r|\n/);
      // L'ultimo elemento potrebbe essere parziale
      buffer = lines.pop() || '';
      for (const line of lines) {
        processLine(line);
      }
    }

    // Processa eventuale buffer residuo
    if (buffer) {
      processLine(buffer);
      // Forza il flush dell'ultimo blocco se non terminato da linea vuota
      processLine('');
    }
    // Con «done» la risposta è completa: non si aspetta che la linea si chiuda
    if (finito) reader.cancel().catch(() => {});
  } finally {
    reader.releaseLock();
  }

  return fullText;
}

/**
 * Invia una richiesta all'endpoint /ask del ponte AI e attende la risposta completa concatenando lo stream SSE.
 */
export async function askBridge(options: AskBridgeOptions): Promise<string> {
  const {
    bridgeUrl,
    token,
    provider,
    prompt = '',
    messages,
    system = '',
    model = '',
    signal,
    fetchFn = fetch,
    onChunk,
    web = false,
    riprova = false,
    maxSilenzioMs = 60000,
  } = options;

  if (!bridgeUrl) {
    throw new BridgeError('Indirizzo del ponte AI non configurato.');
  }

  const endpoint = `${normalizeBridgeUrl(bridgeUrl)}/ask`;

  const payloadMessages: BridgeMessage[] = messages?.length
    ? messages.map((m) => ({
        role: m.role,
        content: String(m.content ?? '').replace(/\0/g, ''),
      }))
    : [
        {
          role: 'user',
          content: String(prompt ?? '').replace(/\0/g, ''),
        },
      ];

  const payload: AskBridgePayload = {
    provider,
    model,
    system: String(system ?? '').replace(/\0/g, ''),
    messages: payloadMessages,
    web,
    ...(riprova ? { riprova: true as const } : {}),
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token.trim()}`;
  }

  // La linea può cadere in silenzio (app sospesa, cambio rete): senza un limite si aspetterebbe per sempre.
  const ctrl = new AbortController();
  const annulla = () => ctrl.abort();
  if (signal?.aborted) ctrl.abort();
  signal?.addEventListener('abort', annulla, { once: true });
  let segnalaCaduta: (e: Error) => void = () => {};
  const caduta = new Promise<never>((_, no) => { segnalaCaduta = no; });
  caduta.catch(() => {});
  const linea = sorvegliaLinea(maxSilenzioMs, () => {
    segnalaCaduta(new BridgeError(MSG_LINEA_CADUTA));
    ctrl.abort();
  });
  try {
    return await Promise.race([chiedi(), caduta]);
  } finally {
    linea.ferma();
    signal?.removeEventListener('abort', annulla);
  }

  async function chiedi(): Promise<string> {
  let response: Response;
  try {
    response = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
  } catch (err: any) {
    if (err.name === 'AbortError') {
      throw err;
    }
    throw new BridgeError(`Impossibile contattare il ponte AI su ${bridgeUrl}: ${err.message}`);
  }

  if (!response.ok) {
    let errorDetail = '';
    try {
      const errorJson = await response.json();
      errorDetail = errorJson.message || errorJson.error || JSON.stringify(errorJson);
    } catch {
      try {
        errorDetail = await response.text();
      } catch {
        errorDetail = response.statusText;
      }
    }
    throw new BridgeError(
      `Il ponte AI ha risposto con errore HTTP ${response.status}: ${errorDetail || response.statusText}`,
      response.status
    );
  }

  if (!response.body) {
    throw new BridgeError('Il ponte AI ha restituito una risposta senza corpo stream.');
  }

  linea.vivo();
  return parseBridgeSseStream(response.body, onChunk, linea.vivo);
  }
}


// --- Trascrizione di un video YouTube dal ponte (GET /trascrizione?v=ID) ---
export interface TranscriptSegment { t: number; s: string }

export async function fetchTranscript(opts: {
  bridgeUrl: string;
  token: string;
  videoId: string;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  /** 04/12: TuboF risponde 202 «attesa» quando la trascrizione la sta facendo il Mac Studio: si richiede ogni pausaMs */
  pausaMs?: number;
  maxAttesaMs?: number;
}): Promise<TranscriptSegment[]> {
  const { bridgeUrl, token, videoId, signal, fetchFn = fetch, pausaMs = 5000, maxAttesaMs = 150000 } = opts;
  const inizio = Date.now();
  let res: Response;
  let data: any = {};
  for (;;) {
    res = await fetchFn(`${normalizeBridgeUrl(bridgeUrl)}/trascrizione?v=${encodeURIComponent(videoId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token.trim()}` },
      credentials: 'same-origin',
      signal,
    });
    data = {};
    try { data = await res.json(); } catch { /* niente */ }
    if (res.status !== 202 || !data?.attesa) break;
    if (Date.now() - inizio > maxAttesaMs) {
      throw new Error('Il Mac Studio non ha ancora mandato la trascrizione: riprova tra qualche minuto.');
    }
    await new Promise<void>((ok, no) => {
      const t = setTimeout(ok, pausaMs);
      signal?.addEventListener('abort', () => { clearTimeout(t); no(new DOMException('Annullato', 'AbortError')); }, { once: true });
    });
  }
  if (!res.ok) {
    if (res.status === 404 && data?.error) throw new Error(data.error);
    if (res.status === 404) throw new Error('Il ponte non conosce ancora le trascrizioni (aggiornalo).');
    throw new Error(data?.error || `Errore del ponte (${res.status})`);
  }
  return Array.isArray(data.segmenti) ? data.segmenti : [];
}

/** «[12:34] testo…» a blocchi di circa 30 secondi, tagliato a maxChars. */
export function transcriptToText(segs: TranscriptSegment[], maxChars = 120000): string {
  const mmss = (t: number) => {
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = Math.floor(t % 60);
    return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')}`;
  };
  const righe: string[] = [];
  let inizio = -1, buf: string[] = [];
  for (const seg of segs) {
    if (inizio < 0) inizio = seg.t;
    buf.push(seg.s.replace(/\s+/g, ' ').trim());
    if (seg.t - inizio >= 30) { righe.push(`[${mmss(inizio)}] ${buf.join(' ')}`); inizio = -1; buf = []; }
  }
  if (buf.length) righe.push(`[${mmss(inizio)}] ${buf.join(' ')}`);
  let out = righe.join('\n');
  if (Number.isFinite(maxChars) && maxChars > 0 && out.length > maxChars) {
    out = out.slice(0, maxChars) + '\n[… trascrizione tagliata …]';
  }
  return out;
}
