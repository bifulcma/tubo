import { FAMIGLIA } from './famiglia';
export type AiProvider = 'nemotron' | 'inkling' | 'claude' | 'argon' | 'glm' | 'flash';

export interface AiProviderConfig {
  id: AiProvider;
  name: string;
  description: string;
  shortDescription: string;   // mini-descrizione mostrata accanto al nome
  isLocal: boolean;
  badge: string;
}

/** «Nemotron 3.5 — locale sul Mac Studio» */
export function nomeCompletoAi(p: AiProviderConfig): string {
  return `${p.name} — ${p.shortDescription}`;
}

/** Le AI di TuboF (Ollama Cloud sul server di Vercel): stessi id, modelli diversi. */
const AI_FAMIGLIA: Partial<Record<AiProvider, AiProviderConfig>> = {  // TuboF: niente Inkling (è solo sullo Studio)
  nemotron: {
    id: 'nemotron',
    name: 'Nemotron 3 Super',
    description: 'NVIDIA Nemotron 3 Super via Ollama Cloud: equilibrato',
    shortDescription: 'Ollama Cloud, equilibrato',
    isLocal: false,
    badge: 'Cloud',
  },
  claude: {
    id: 'claude',
    name: 'GLM 5.3',
    description: 'GLM 5.3 via Ollama Cloud: il più accurato, un po’ più lento',
    shortDescription: 'Ollama Cloud, accurato',
    isLocal: false,
    badge: 'Cloud',
  },
  argon: {
    id: 'argon',
    name: 'DeepSeek Flash',
    description: 'DeepSeek V4.1 Flash via Ollama Cloud: rapido',
    shortDescription: 'Ollama Cloud, rapido',
    isLocal: false,
    badge: 'Cloud',
  },
};

const AI_TUBO: Pick<Record<AiProvider, AiProviderConfig>, 'nemotron' | 'inkling' | 'claude' | 'argon'> = {
  nemotron: {
    id: 'nemotron',
    name: 'Nemotron 3.5',
    description: 'NVIDIA Nemotron 3.5 Super via Ollama: privato, nessun costo',
    shortDescription: 'locale sul Mac Studio',
    isLocal: true,
    badge: 'Locale',
  },
  inkling: {
    id: 'inkling',
    name: 'Inkling 2 Mini',
    description: 'Inkling 2 Mini via Ollama: privato, nessun costo, più rapido di Nemotron',
    shortDescription: 'locale sul Mac Studio, rapido',
    isLocal: true,
    badge: 'Locale',
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    description: 'Anthropic Claude: analisi dei testi più raffinata',
    shortDescription: 'Anthropic, nel cloud',
    isLocal: false,
    badge: 'Cloud',
  },
  argon: {
    id: 'argon',
    name: 'Argon',
    description: 'Google Gemini 3.8 Flash via Antigravity',
    shortDescription: 'Gemini Flash, nel cloud, rapido',
    isLocal: false,
    badge: 'Cloud',
  },
};

/** Per l'admin in TuboF: i 4 modelli dello Studio più i 2 veloci su Ollama Cloud. */
const AI_ADMIN_STUDIO: Record<AiProvider, AiProviderConfig> = {
  ...AI_TUBO,
  glm: {
    id: 'glm',
    name: 'GLM 5.3',
    description: 'GLM 5.3 via Ollama Cloud: accurato e veloce',
    shortDescription: 'Ollama Cloud, accurato',
    isLocal: false,
    badge: 'Cloud',
  },
  flash: {
    id: 'flash',
    name: 'DeepSeek Flash',
    description: 'DeepSeek V4.1 Flash via Ollama Cloud: rapidissimo',
    shortDescription: 'Ollama Cloud, rapidissimo',
    isLocal: false,
    badge: 'Cloud',
  },
};

export const AI_PROVIDERS = { ...(FAMIGLIA ? AI_FAMIGLIA : AI_TUBO) } as Record<AiProvider, AiProviderConfig>;

/** In TuboF, quando entra l'admin con il ponte dello Studio configurato, sblocca i 4 modelli dello Studio più GLM 5.3 e DeepSeek Flash. */
export function impostaModelliStudio(attivo: boolean): void {
  if (!FAMIGLIA) return;
  const sorgente = (attivo ? AI_ADMIN_STUDIO : AI_FAMIGLIA) as Record<AiProvider, AiProviderConfig>;
  for (const k of Object.keys(AI_PROVIDERS) as AiProvider[]) delete AI_PROVIDERS[k];
  Object.assign(AI_PROVIDERS, sorgente);
}

export interface VideoItem {
  id: string;
  title: string;
  channelTitle: string;
  channelId: string;
  channelAvatar?: string;
  description: string;
  duration: string; // e.g. "45:12"
  durationSec: number;
  viewCount: number;
  publishedAt: string;
  thumbnailUrl: string;
  aiScore?: number; // 0 - 10
  aiReason?: string;
  aiQuery?: string;      // la richiesta per cui l'AI ha dato il voto
  aiSummary?: string;    // riassunto preparato all'apertura del video
  aiComment?: string;    // commento che giustifica il voto
  aiAutore?: string;     // chi parla (dal passo 3), «non indicato» se non si capisce
  aiAutorita?: LivelloAutorita; // autorevolezza sull'argomento (dal passo 3)
}

export type LivelloAutorita = 'alta' | 'media' | 'bassa' | 'sconosciuta';

export const LIVELLI_AUTORITA: LivelloAutorita[] = ['alta', 'media', 'bassa', 'sconosciuta'];

export function normalizzaLivello(x: unknown): LivelloAutorita | undefined {
  const v = String(x ?? '').trim().toLowerCase();
  return (LIVELLI_AUTORITA as string[]).includes(v) ? (v as LivelloAutorita) : undefined;
}

/** Una ricerca del piano: testo semplice (vecchio formato) o con la sua lingua. */
export type PlannedQuery = string | { q: string; lingua?: string };

export function testoRicerca(r: PlannedQuery): string {
  return typeof r === 'string' ? r : r.q;
}

/** Dati di un canale da YouTube (channels.list). */
export interface ChannelDetails {
  id: string;
  title: string;
  description: string;
  country?: string;
  publishedAt?: string;
  customUrl?: string;
  subscriberCount?: number;   // assente se il canale nasconde gli iscritti
  videoCount?: number;
  viewCount?: number;
  thumbnailUrl?: string;
  uploadsPlaylistId?: string;
  topics?: string[];
  demo?: boolean;
}

/** «Chi parla e con quale autorità»: giudizio dell'AI su canale e relatore. */
export interface ChiParla {
  canale: string;
  autore: string;
  ruolo_affiliazione: string;
  legittimazione: string;
  livello: LivelloAutorita;
  orientamento: string;
  fonti: { titolo: string; url: string }[];
  certezza: 'verificato' | 'dedotto';
  webUsato: boolean;     // false = il ponte non ha potuto cercare in rete
  at: number;
  demo?: boolean;
}

export interface SearchPlan {
  ricerche: PlannedQuery[];
  lingue: string[];
  durata_minima_min: number;
  escludi: string[];
  attualita?: boolean;         // la richiesta chiede cose recenti: la data pesa nel voto
  pubblicato_dopo?: string;    // AAAA-MM-GG (filtro a YouTube e dopo)
  pubblicato_prima?: string;   // AAAA-MM-GG
}

/** Periodo di pubblicazione scelto dall'utente accanto alla ricerca. */
export type Periodo = 'auto' | '7g' | '30g' | '6m' | '1a' | '3a' | '5a';

export interface VideoEvaluation {
  id: string;
  punteggio: number;
  motivo: string;
  autore?: string;
  autorita?: string;
}

export type SearchStepState = 'idle' | 'planning' | 'fetching' | 'evaluating' | 'done' | 'error' | 'cancelled';

export interface SearchStatus {
  step: SearchStepState;
  message: string;
  details?: string;
  plan?: SearchPlan;
  error?: string;
}

export interface AppSettings {
  youtubeApiKey: string;
  bridgeUrl: string;
  bridgeToken: string;
  defaultProvider: AiProvider;
  demoMode: boolean;
  theme: 'dark' | 'light';
  aiLanguage: string;        // lingua delle risposte dell'AI (codice: it, en, de, fr, es)
  videoLanguages: string[];  // lingue preferite dei video; vuoto = decide l'AI
}

export interface HistoryEntry {
  video: VideoItem;
  watchedAt: number;
}

export interface SavedSearch {
  query: string;
  provider: AiProvider;
  at: number;
  status: SearchStatus;
  results: VideoItem[];
  periodo?: Periodo;   // assente nelle ricerche salvate prima = 'auto'
}

export const LINGUE: { code: string; nome: string; nomeNelPrompt: string }[] = [
  { code: 'it', nome: 'Italiano', nomeNelPrompt: 'italiano' },
  { code: 'en', nome: 'English', nomeNelPrompt: 'inglese' },
  { code: 'de', nome: 'Deutsch', nomeNelPrompt: 'tedesco' },
  { code: 'fr', nome: 'Français', nomeNelPrompt: 'francese' },
  { code: 'es', nome: 'Español', nomeNelPrompt: 'spagnolo' },
];

export function nomeLingua(code: string): string {
  return LINGUE.find((l) => l.code === code)?.nomeNelPrompt ?? 'italiano';
}
