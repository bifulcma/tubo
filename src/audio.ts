/**
 * «Crea audio» (01/12/2026): tutta la trascrizione del video, in italiano, letta dalla voce di Grok,
 * mandata al proprio numero. Il lavoro lo fa il Mac Studio:
 *  - Tubo di Marco: direttamente al ponte (POST /audio, GET /audio?job=…);
 *  - TuboF: a /api/audio, che mette la richiesta in coda; lo Studio la va a prendere da solo.
 * Per ora arriva solo su Signal (dal numero di Marco); WhatsApp e Telegram sono in elenco ma non attivi.
 */
import { FAMIGLIA } from './famiglia';
import { normalizeBridgeUrl } from './ponte';
import type { AppSettings, VideoItem } from './types';

export type SistemaAudio = 'signal' | 'whatsapp' | 'telegram';

/** 04/12/2026: durata massima dell'audio. 0 = tutta la trascrizione; altrimenti un riassunto narrato di al massimo N minuti. */
export const DURATE_AUDIO = [0, 5, 10, 15, 20, 30] as const;
export type DurataAudio = (typeof DURATE_AUDIO)[number];
const CHIAVE_DURATA = 'tubo_audio_durata_v1';

export function caricaDurata(): DurataAudio {
  try {
    const n = Number(localStorage.getItem(CHIAVE_DURATA));
    return (DURATE_AUDIO as readonly number[]).includes(n) ? (n as DurataAudio) : 0;
  } catch { return 0; }
}

export function salvaDurata(d: DurataAudio): void {
  try { localStorage.setItem(CHIAVE_DURATA, String(d)); } catch { /* niente */ }
}

export const SISTEMI_AUDIO: { id: SistemaAudio; nome: string; pronto: boolean }[] = [
  { id: 'signal', nome: 'Signal', pronto: true },
  { id: 'whatsapp', nome: 'WhatsApp', pronto: false },
  { id: 'telegram', nome: 'Telegram', pronto: false },
];

export interface DestinazioneAudio {
  numero: string;
  sistema: SistemaAudio;
}

export type FaseAudio = 'nuovo' | 'in coda' | 'trascrizione' | 'italiano' | 'voce' | 'invio' | 'fatto' | 'errore';

export interface StatoAudio {
  fase: FaseAudio;
  fatto?: number;
  totale?: number;
  errore?: string;
  minuti?: number;
  parti?: number;
  posto?: number;
}

/**
 * Numero in formato internazionale (+39…), oppure null se non valido.
 * Accetta spazi, trattini, punti, parentesi e «00» al posto di «+».
 * Un cellulare italiano scritto senza prefisso (3xx…) diventa +39.
 */
export function normalizzaNumero(testo: string): string | null {
  let n = String(testo || '').trim().replace(/[\s.\-()/]/g, '');
  if (n.startsWith('00')) n = '+' + n.slice(2);
  if (!n.startsWith('+') && /^3\d{8,9}$/.test(n)) n = '+39' + n;
  return /^\+[1-9]\d{7,14}$/.test(n) ? n : null;
}

/** «+39 333 …67»: per mostrare a chi va senza scrivere tutto il numero. */
export function numeroBreve(numero: string): string {
  if (!numero) return '';
  return `${numero.slice(0, 3)} ${numero.slice(3, 6)} …${numero.slice(-2)}`;
}

export const finita = (s: StatoAudio | null) => !!s && (s.fase === 'fatto' || s.fase === 'errore');

export function descriviFase(s: StatoAudio): string {
  const passo = s.totale ? ` (${Math.min((s.fatto ?? 0) + 1, s.totale)} di ${s.totale})` : '';
  switch (s.fase) {
    case 'nuovo': return s.errore || 'Richiesta inviata: aspetto che il Mac Studio la prenda (fino a un minuto)…';
    case 'in coda': return s.posto ? `In coda sul Mac Studio: ${s.posto} audio prima del tuo…` : 'Il Mac Studio sta per iniziare…';
    case 'trascrizione': return 'Prendo la trascrizione del video…';
    case 'italiano': return `Preparo il testo in italiano${passo}…`;
    case 'voce': return `Registro la voce${passo}…`;
    case 'invio': return `Mando su Signal${passo}…`;
    case 'fatto':
      return `Fatto: ${s.minuti ? `circa ${s.minuti} minuti di audio` : 'audio breve'}${s.parti && s.parti > 1 ? ` in ${s.parti} parti` : ''}, mandato su Signal.`;
    case 'errore': return s.errore || 'Non è riuscito.';
    default: return '…';
  }
}

// ---------- dove mandarlo (Tubo di Marco: su questo dispositivo; TuboF: nell'account, sul server) ----------
const CHIAVE_DEST = 'tubo_audio_destinazione_v1';

export function caricaDestinazioneLocale(): DestinazioneAudio | null {
  try {
    const d = JSON.parse(localStorage.getItem(CHIAVE_DEST) || 'null');
    if (d && typeof d.numero === 'string' && d.numero) return { numero: d.numero, sistema: d.sistema || 'signal' };
  } catch { /* niente */ }
  return null;
}

export function salvaDestinazioneLocale(d: DestinazioneAudio | null): void {
  try {
    if (d) localStorage.setItem(CHIAVE_DEST, JSON.stringify(d));
    else localStorage.removeItem(CHIAVE_DEST);
  } catch { /* niente */ }
}

// ---------- lavori in corso, per ritrovarli tornando sulla pagina del video ----------
const CHIAVE_LAVORI = 'tubo_audio_lavori_v1';

export function lavoroDelVideo(videoId: string): string | null {
  try {
    const m = JSON.parse(localStorage.getItem(CHIAVE_LAVORI) || '{}');
    const x = m[videoId];
    return x && Date.now() - x.at < 2 * 24 * 3600 * 1000 ? x.job : null;
  } catch { return null; }
}

export function ricordaLavoro(videoId: string, job: string | null): void {
  try {
    const m = JSON.parse(localStorage.getItem(CHIAVE_LAVORI) || '{}');
    if (job) m[videoId] = { job, at: Date.now() };
    else delete m[videoId];
    for (const [k, x] of Object.entries<any>(m)) if (Date.now() - x.at > 2 * 24 * 3600 * 1000) delete m[k];
    localStorage.setItem(CHIAVE_LAVORI, JSON.stringify(m));
  } catch { /* niente */ }
}

// ---------- chiamate ----------
async function leggi(res: Response): Promise<any> {
  let d: any = {};
  try { d = await res.json(); } catch { /* niente */ }
  if (!res.ok) throw Object.assign(new Error(d?.errore || d?.error || `Errore ${res.status}`), { status: res.status });
  return d;
}

/** Chiede l'audio di un video; restituisce l'id del lavoro. */
export async function creaAudio(
  settings: AppSettings,
  video: VideoItem,
  dest: DestinazioneAudio | null,
  fetchFn: typeof fetch = fetch,
  durata: DurataAudio = 0,
): Promise<string> {
  const base = { v: video.id, titolo: video.title, canale: video.channelTitle, durata };
  if (FAMIGLIA) {
    const d = await leggi(await fetchFn('/api/audio', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ azione: 'crea', ...base }),
    }));
    return d.job;
  }
  if (!dest?.numero) throw new Error('Prima scrivi il tuo numero in Impostazioni › Audio.');
  if (!settings.bridgeUrl || !settings.bridgeToken) throw new Error('Serve il ponte del Mac Studio (Impostazioni).');
  const d = await leggi(await fetchFn(`${normalizeBridgeUrl(settings.bridgeUrl)}/audio`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.bridgeToken.trim()}` },
    body: JSON.stringify({ ...base, numero: dest.numero, sistema: dest.sistema }),
  }));
  return d.job;
}

export async function statoAudio(settings: AppSettings, job: string, fetchFn: typeof fetch = fetch): Promise<StatoAudio> {
  if (FAMIGLIA) {
    return leggi(await fetchFn(`/api/audio?job=${encodeURIComponent(job)}`, { credentials: 'same-origin' }));
  }
  return leggi(await fetchFn(`${normalizeBridgeUrl(settings.bridgeUrl)}/audio?job=${encodeURIComponent(job)}`, {
    headers: { Authorization: `Bearer ${settings.bridgeToken.trim()}` },
  }));
}
