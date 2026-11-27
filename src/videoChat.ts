import { AiProvider, AppSettings, VideoItem, nomeLingua } from './types';
import { askBridge, BridgeMessage, TranscriptSegment, transcriptToText } from './ponte';
import { getTranscriptSegments, SOLO_TESTO, TranscriptDigest } from './searchOrchestrator';

export interface VideoChatMessage {
  role: 'user' | 'assistant';
  content: string;
  at: number;
  mode?: 'full' | 'rag';
  chunksUsed?: number;
}

export interface TranscriptChunk {
  id: number;
  startSec: number;
  endSec: number;
  text: string;
}

export interface VideoChatMeta {
  mode: 'full' | 'rag';
  chunksUsed?: number;
  totalChunks?: number;
}

export type TextPart =
  | { type: 'text'; value: string }
  | { type: 'timestamp'; label: string; seconds: number };

export const FULL_TRANSCRIPT_MAX_CHARS = 90_000;
export const RAG_BUDGET_CHARS = 42_000;
export const CHUNK_WINDOW_SEC = 75;
export const CHUNK_STRIDE_SEC = 55;
export const MAX_HISTORY_MESSAGES = 16;

const MAX_FULL_PAYLOAD_CHARS = 160_000;
const MAX_RAG_HISTORY_MESSAGES = 12;
const MAX_RAG_HISTORY_CHARS = 24_000;

const STOPWORDS = new Set([
  // Italiano
  'il', 'lo', 'la', 'le', 'gli', 'un', 'uno', 'una', 'di', 'del', 'dello', 'della', 'dei', 'degli', 'delle',
  'al', 'allo', 'alla', 'ai', 'agli', 'alle', 'dal', 'dallo', 'dalla', 'dai', 'dagli', 'dalle',
  'nel', 'nello', 'nella', 'nei', 'negli', 'nelle', 'sul', 'sullo', 'sulla', 'sui', 'sugli', 'sulle',
  'in', 'con', 'su', 'per', 'tra', 'fra', 'da', 'ed', 'che', 'chi', 'cui', 'come', 'dove', 'quando',
  'quanto', 'quale', 'quali', 'cosa', 'perche', 'ma', 'se', 'non', 'piu', 'anche', 'solo', 'tutto', 'tutti',
  'questo', 'questa', 'questi', 'queste', 'quello', 'quella', 'quelli', 'quelle', 'sono', 'siamo', 'essere',
  'avere', 'fare', 'dice', 'dicono', 'parla', 'parlano', 'video', 'nel', 'nella',
  // Inglese
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'been', 'have', 'has', 'had',
  'what', 'when', 'where', 'which', 'who', 'whom', 'why', 'how', 'not', 'but', 'can', 'will', 'just', 'about',
  'into', 'over', 'after', 'they', 'their', 'them', 'there', 'here', 'then', 'than', 'also', 'more', 'most',
  'some', 'such', 'only', 'very', 'does', 'did', 'said', 'says', 'talk', 'talks',
  // Tedesco
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'und', 'oder', 'aber',
  'nicht', 'ist', 'sind', 'war', 'waren', 'mit', 'von', 'auf', 'fur', 'aus', 'bei', 'nach', 'uber', 'als',
  'auch', 'wie', 'was', 'wer', 'wo', 'wann', 'warum', 'welche', 'dieser', 'diese', 'dieses',
  // Francese
  'les', 'des', 'une', 'est', 'sont', 'dans', 'pour', 'avec', 'par', 'sur', 'pas', 'plus', 'qui', 'que',
  'quoi', 'dont', 'mais', 'donc', 'car', 'comme', 'tout', 'tous', 'cette', 'ces', 'etre', 'avoir',
  // Spagnolo
  'los', 'las', 'una', 'unos', 'unas', 'del', 'con', 'por', 'para', 'sin', 'sobre', 'entre', 'como', 'pero',
  'mas', 'que', 'quien', 'cual', 'cuando', 'donde', 'porque', 'este', 'esta', 'estos', 'estas', 'ese', 'esa',
]);

export function formatTimestamp(t: number): string {
  const safe = Math.max(0, Math.floor(t));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const sec = safe % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')}`;
}

export function parseTimestamp(label: string): number | null {
  const trimmed = label.trim();
  if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(trimmed)) return null;
  const parts = trimmed.split(':').map((n) => Number(n));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [m, s] = parts;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [h, m, s] = parts;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

function pushTextPart(parts: TextPart[], value: string): void {
  if (!value) return;
  const prev = parts[parts.length - 1];
  if (prev && prev.type === 'text') {
    prev.value += value;
  } else {
    parts.push({ type: 'text', value });
  }
}

export function splitTextWithTimestamps(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const bracketRe = /\[([^\[\]\n]+)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = bracketRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      pushTextPart(parts, text.slice(lastIndex, match.index));
    }
    const inner = match[1].trim();
    const rangeMatch = inner.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—]\s*(\d{1,2}:\d{2}(?::\d{2})?)$/);
    if (rangeMatch) {
      const startSec = parseTimestamp(rangeMatch[1]);
      const endSec = parseTimestamp(rangeMatch[2]);
      if (startSec !== null && endSec !== null) {
        parts.push({ type: 'timestamp', label: `${rangeMatch[1]}–${rangeMatch[2]}`, seconds: startSec });
        lastIndex = bracketRe.lastIndex;
        continue;
      }
    }

    const items = inner.split(/\s*[,;]\s*/).filter(Boolean);
    const parsedItems = items.length > 0 ? items.map((item) => ({ item, sec: parseTimestamp(item) })) : [];
    if (parsedItems.length > 0 && parsedItems.every((p) => p.sec !== null)) {
      parsedItems.forEach((p, idx) => {
        if (idx > 0) pushTextPart(parts, ', ');
        parts.push({ type: 'timestamp', label: p.item, seconds: p.sec! });
      });
    } else {
      pushTextPart(parts, match[0]);
    }
    lastIndex = bracketRe.lastIndex;
  }

  if (lastIndex < text.length) {
    pushTextPart(parts, text.slice(lastIndex));
  }

  return parts;
}

export function buildTranscriptChunks(
  segs: TranscriptSegment[],
  windowSec = CHUNK_WINDOW_SEC,
  strideSec = CHUNK_STRIDE_SEC
): TranscriptChunk[] {
  const cleaned = segs
    .map((seg) => ({
      t: Number.isFinite(seg.t) && seg.t >= 0 ? seg.t : 0,
      s: String(seg.s ?? '').replace(/\s+/g, ' ').trim(),
    }))
    .filter((seg) => seg.s.length > 0)
    .sort((a, b) => a.t - b.t);

  if (cleaned.length === 0) return [];

  const safeWindow = Math.max(10, windowSec);
  const safeStride = Math.max(5, strideSec);
  const chunks: TranscriptChunk[] = [];
  let winStart = cleaned[0].t;
  let id = 0;

  while (true) {
    const firstIdx = cleaned.findIndex((seg) => seg.t >= winStart);
    if (firstIdx === -1) break;

    if (cleaned[firstIdx].t > winStart + safeWindow) {
      winStart = cleaned[firstIdx].t;
    }

    const winEnd = winStart + safeWindow;
    const chunkSegs: TranscriptSegment[] = [];
    let lastIdx = firstIdx;
    for (let i = firstIdx; i < cleaned.length; i++) {
      if (cleaned[i].t >= winEnd) break;
      chunkSegs.push(cleaned[i]);
      lastIdx = i;
    }

    if (chunkSegs.length > 0) {
      chunks.push({
        id: id++,
        startSec: Math.floor(chunkSegs[0].t),
        endSec: Math.ceil(chunkSegs[chunkSegs.length - 1].t),
        text: transcriptToText(chunkSegs, Infinity),
      });
    }

    if (lastIdx >= cleaned.length - 1) break;
    winStart += safeStride;
  }

  return chunks;
}

export function tokenizeForSearch(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const rawTokens = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  return rawTokens.filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
}

export function retrieveRelevantChunks(
  chunks: TranscriptChunk[],
  query: string,
  budgetChars = RAG_BUDGET_CHARS
): TranscriptChunk[] {
  if (chunks.length === 0) return [];

  const docTokens = chunks.map((c) => tokenizeForSearch(c.text));
  const totalLen = docTokens.reduce((sum, toks) => sum + toks.length, 0);
  const avgdl = totalLen > 0 ? totalLen / chunks.length : 1;
  const queryTokens = Array.from(new Set(tokenizeForSearch(query)));
  const N = chunks.length;
  const k1 = 1.5;
  const b = 0.75;

  const scores = new Array<number>(N).fill(0);

  for (const qt of queryTokens) {
    const hasExact = docTokens.some((toks) => toks.includes(qt));
    const usePrefix = !hasExact && qt.length >= 5;
    const prefix = usePrefix ? qt.slice(0, Math.max(5, qt.length - 2)) : qt;

    let df = 0;
    const tfs = new Array<number>(N).fill(0);
    for (let i = 0; i < N; i++) {
      let tf = 0;
      for (const tok of docTokens[i]) {
        if (usePrefix ? tok.startsWith(prefix) : tok === qt) {
          tf++;
        }
      }
      tfs[i] = tf;
      if (tf > 0) df++;
    }

    if (df === 0) continue;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    for (let i = 0; i < N; i++) {
      if (tfs[i] === 0) continue;
      const dl = docTokens[i].length;
      const denom = tfs[i] + k1 * (1 - b + b * (dl / avgdl));
      scores[i] += idf * ((tfs[i] * (k1 + 1)) / denom);
    }
  }

  const maxScore = scores.reduce((m, s) => (s > m ? s : m), 0);

  if (maxScore <= 0) {
    const picked: TranscriptChunk[] = [];
    const seenIds = new Set<number>();
    let used = 0;
    const step = Math.max(1, Math.floor(chunks.length / 8));
    const candidateIndices: number[] = [];
    for (let i = 0; i < chunks.length; i += step) candidateIndices.push(i);
    if (candidateIndices[candidateIndices.length - 1] !== chunks.length - 1) {
      candidateIndices.push(chunks.length - 1);
    }
    for (let i = 0; i < chunks.length; i++) {
      if (!candidateIndices.includes(i)) candidateIndices.push(i);
    }
    for (const idx of candidateIndices) {
      const c = chunks[idx];
      if (seenIds.has(c.id)) continue;
      if (picked.length > 0 && used + c.text.length > budgetChars) continue;
      picked.push(c);
      seenIds.add(c.id);
      used += c.text.length;
      if (used >= budgetChars) break;
    }
    return picked.sort((a, b) => a.startSec - b.startSec || a.id - b.id);
  }

  const ranked = chunks
    .map((chunk, idx) => ({ chunk, score: scores[idx] }))
    .sort((a, b) => b.score - a.score || a.chunk.id - b.chunk.id);

  const selected: TranscriptChunk[] = [];
  let usedChars = 0;
  for (const item of ranked) {
    if (selected.length > 0 && item.score <= 0) break;
    if (selected.length > 0 && usedChars + item.chunk.text.length > budgetChars) continue;
    selected.push(item.chunk);
    usedChars += item.chunk.text.length;
    if (usedChars >= budgetChars) break;
  }

  return selected.sort((a, b) => a.startSec - b.startSec || a.id - b.id);
}

function formatVideoHeader(video: VideoItem, digest?: TranscriptDigest | null): string {
  const lines = [`Video: «${video.title}» (${video.channelTitle})`];
  if (digest?.capitoli?.length) {
    lines.push(
      'Capitoli del video:\n' +
        digest.capitoli.map((c) => `- [${formatTimestamp(c.t)}] ${c.titolo}`).join('\n')
    );
  }
  return lines.join('\n');
}

function normalizeHistory(history: VideoChatMessage[], limit: number): BridgeMessage[] {
  const cleaned: BridgeMessage[] = history
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim().length > 0)
    .slice(-limit)
    .map((m) => ({ role: m.role, content: m.content.trim() }));
  while (cleaned.length > 0 && cleaned[0].role === 'assistant') {
    cleaned.shift();
  }
  return cleaned;
}

function totalMessageChars(msgs: BridgeMessage[]): number {
  return msgs.reduce((sum, m) => sum + m.content.length, 0);
}

export interface AskVideoChatOptions {
  video: VideoItem;
  provider: AiProvider;
  settings: AppSettings;
  history: VideoChatMessage[];
  question: string;
  digest?: TranscriptDigest | null;
  onChunk?: (chunk: string) => void;
  onMeta?: (meta: VideoChatMeta) => void;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  fullThresholdChars?: number;
}

export async function askVideoChat(
  opts: AskVideoChatOptions
): Promise<{ answer: string; mode: 'full' | 'rag'; chunksUsed?: number }> {
  const {
    video,
    provider,
    settings,
    history,
    question,
    digest,
    onChunk,
    onMeta,
    signal,
    fetchFn,
    fullThresholdChars = FULL_TRANSCRIPT_MAX_CHARS,
  } = opts;

  const trimmedQuestion = question.trim();
  if (!trimmedQuestion) {
    throw new Error('Scrivi una domanda sul video.');
  }

  const segs = await getTranscriptSegments(video.id, settings, fetchFn, signal);
  const fullText = transcriptToText(segs, Infinity);
  const mode: 'full' | 'rag' = fullText.length <= fullThresholdChars ? 'full' : 'rag';

  const system = `Sei l'assistente di Tubo per rispondere a domande sui contenuti di un video. Rispondi in ${nomeLingua(settings.aiLanguage)}, anche se il video è in un'altra lingua.
Regole:
- Basati sulla trascrizione fornita nella conversazione; non inventare affermazioni, dati o citazioni assenti dal video.
- Quando ti riferisci a un punto preciso, cita l'orario tra parentesi quadre preso dagli orari della trascrizione, es. [12:34] o [1:02:05].
- Se un argomento non è trattato nel video, dillo chiaramente.
- Se l'utente chiede esplicitamente contesto esterno, confronti o approfondimenti generali, distingui in modo netto ciò che dice il video dal contesto esterno.
- Stile chiaro, diretto e conciso.${SOLO_TESTO}`;

  const header = formatVideoHeader(video, digest);
  let messages: BridgeMessage[];
  let chunksUsed: number | undefined;
  let totalChunks: number | undefined;

  if (mode === 'full') {
    const trimmedHistory = normalizeHistory(history, MAX_HISTORY_MESSAGES);
    const transcriptPrefix = `${header}\n\nTRASCRIZIONE COMPLETA:\n${fullText}\n\n---\n\n`;
    const buildFull = (hist: BridgeMessage[]): BridgeMessage[] => {
      const combined: BridgeMessage[] = [...hist, { role: 'user', content: trimmedQuestion }];
      combined[0] = {
        role: 'user',
        content: `${transcriptPrefix}Domanda: ${combined[0].content}`,
      };
      return combined;
    };

    messages = buildFull(trimmedHistory);
    while (totalMessageChars(messages) > MAX_FULL_PAYLOAD_CHARS && trimmedHistory.length > 0) {
      trimmedHistory.shift();
      while (trimmedHistory.length > 0 && trimmedHistory[0].role === 'assistant') {
        trimmedHistory.shift();
      }
      messages = buildFull(trimmedHistory);
    }
  } else {
    const chunks = buildTranscriptChunks(segs);
    const cleanedHistory = normalizeHistory(history, MAX_RAG_HISTORY_MESSAGES);
    let searchQuery = trimmedQuestion;
    if (trimmedQuestion.length < 50) {
      const prevUser = [...cleanedHistory].reverse().find((m) => m.role === 'user');
      if (prevUser) searchQuery = `${prevUser.content} ${trimmedQuestion}`;
    }

    const selected = retrieveRelevantChunks(chunks, searchQuery, RAG_BUDGET_CHARS);
    chunksUsed = selected.length;
    totalChunks = chunks.length;

    while (totalMessageChars(cleanedHistory) > MAX_RAG_HISTORY_CHARS && cleanedHistory.length > 0) {
      cleanedHistory.shift();
      while (cleanedHistory.length > 0 && cleanedHistory[0].role === 'assistant') {
        cleanedHistory.shift();
      }
    }

    const excerpts = selected.map((c) => c.text).join('\n\n---\n\n');
    const lastUserContent = `${header}\n\nESTRATTI RILEVANTI DALLA TRASCRIZIONE (in ordine cronologico):\n${excerpts}\n\n---\n\nDomanda: ${trimmedQuestion}`;
    messages = [...cleanedHistory, { role: 'user', content: lastUserContent }];
  }

  onMeta?.({ mode, chunksUsed, totalChunks });

  let emitted = false;
  const handleChunk = (chunk: string) => {
    if (chunk) emitted = true;
    onChunk?.(chunk);
  };

  let answer: string;
  try {
    answer = await askBridge({
      bridgeUrl: settings.bridgeUrl,
      token: settings.bridgeToken,
      provider,
      system,
      messages,
      onChunk: handleChunk,
      signal,
      fetchFn,
    });
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError' || emitted) {
      throw err;
    }
    answer = await askBridge({
      bridgeUrl: settings.bridgeUrl,
      token: settings.bridgeToken,
      provider,
      system,
      messages,
      onChunk: handleChunk,
      signal,
      fetchFn,
    });
  }

  return { answer, mode, chunksUsed };
}
