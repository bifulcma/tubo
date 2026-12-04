import { useCallback, useEffect, useRef, useState } from 'react';
import { Headphones, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { AppSettings, VideoItem } from '../types';
import { FAMIGLIA, conto } from '../famiglia';
import {
  creaAudio, statoAudio, descriviFase, finita, numeroBreve, lavoroDelVideo, ricordaLavoro,
  caricaDestinazioneLocale, type DestinazioneAudio, type StatoAudio,
  DURATE_AUDIO, caricaDurata, salvaDurata, type DurataAudio,
} from '../audio';

/** Pagina video › «Crea audio»: tutta la trascrizione letta in italiano, mandata al proprio numero. */
export function AudioBox({ video, settings }: { video: VideoItem; settings: AppSettings }) {
  const [dest, setDest] = useState<DestinazioneAudio | null>(null);
  const [destPronta, setDestPronta] = useState(false);
  const [job, setJob] = useState<string | null>(null);
  const [stato, setStato] = useState<StatoAudio | null>(null);
  const [errore, setErrore] = useState('');
  const [invio, setInvio] = useState(false);
  const [durata, setDurata] = useState<DurataAudio>(caricaDurata);
  const scegli = (d: DurataAudio) => { setDurata(d); salvaDurata(d); };
  const timer = useRef<number | null>(null);

  useEffect(() => {
    let vivo = true;
    if (FAMIGLIA) {
      conto.io().then((r) => { if (vivo) { setDest(r.utente?.audio ?? null); setDestPronta(true); } })
        .catch(() => { if (vivo) setDestPronta(true); });
    } else {
      setDest(caricaDestinazioneLocale());
      setDestPronta(true);
    }
    return () => { vivo = false; };
  }, []);

  // tornando sulla pagina si ritrova l'audio in preparazione
  useEffect(() => {
    setJob(lavoroDelVideo(video.id));
    setStato(null);
    setErrore('');
  }, [video.id]);

  const controlla = useCallback(async (id: string) => {
    try {
      const s = await statoAudio(settings, id);
      setStato(s);
      return finita(s);
    } catch (e: any) {
      if (e?.status === 404) { ricordaLavoro(video.id, null); setJob(null); setStato(null); return true; }
      return false; // rete o ponte un momento giù: si riprova
    }
  }, [settings, video.id]);

  useEffect(() => {
    if (!job) return;
    let fermo = false;
    const giro = async () => {
      const fine = await controlla(job);
      if (!fermo && !fine) timer.current = window.setTimeout(giro, 5000);
    };
    giro();
    return () => { fermo = true; if (timer.current) window.clearTimeout(timer.current); };
  }, [job, controlla]);

  const crea = async () => {
    setErrore('');
    setInvio(true);
    try {
      const id = await creaAudio(settings, video, dest, fetch, durata);
      ricordaLavoro(video.id, id);
      setStato({ fase: FAMIGLIA ? 'nuovo' : 'in coda' });
      setJob(id);
    } catch (e: any) {
      setErrore(e.message || 'Non è riuscito.');
    } finally {
      setInvio(false);
    }
  };

  const inCorso = !!job && !finita(stato);
  const manca = destPronta && !dest?.numero;

  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/80 border border-slate-800 light:bg-white light:border-slate-200 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-indigo-500/20 text-indigo-400 light:text-indigo-600">
            <Headphones className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white light:text-slate-900">Ascoltalo come audio</h3>
            <p className="text-[11px] text-slate-400">
              {durata ? `Un riassunto in italiano di al massimo ${durata} minuti, letto da una voce.` : 'Tutta la trascrizione, in italiano, letta da una voce.'} Arriva su Signal
              {dest?.numero ? <> al {numeroBreve(dest.numero)}</> : null} in alcuni minuti.
            </p>
          </div>
        </div>
        {manca ? (
          <a href="#/impostazioni"
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition">
            Scrivi il tuo numero in Impostazioni
          </a>
        ) : (
          <button type="button" onClick={crea} disabled={!destPronta || invio || inCorso}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white border border-indigo-500 hover:bg-indigo-500 transition cursor-pointer disabled:opacity-50">
            {invio || inCorso ? <Loader2 className="w-4 h-4 animate-spin" /> : <Headphones className="w-4 h-4" />}
            <span>{inCorso ? 'In preparazione…' : stato?.fase === 'fatto' ? 'Rifallo' : durata ? `Crea riassunto (max ${durata} min)` : 'Crea audio e manda su Signal'}</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Durata dell'audio">
        <span className="text-[11px] text-slate-400 mr-1">Durata:</span>
        {DURATE_AUDIO.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={durata === d} disabled={inCorso}
            onClick={() => scegli(d)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer disabled:opacity-50 ${
              durata === d
                ? 'bg-indigo-600 text-white border-indigo-500'
                : 'bg-slate-800/60 text-slate-300 border-slate-700 hover:bg-slate-700 light:bg-slate-100 light:text-slate-700 light:border-slate-300'}`}>
            {d ? `max ${d} min` : 'Tutto'}
          </button>
        ))}
      </div>

      {stato && (
        <p className={`text-xs flex items-start gap-1.5 ${
          stato.fase === 'errore' ? 'text-rose-300 light:text-rose-700'
            : stato.fase === 'fatto' ? 'text-emerald-300 light:text-emerald-700' : 'text-slate-300 light:text-slate-600'}`}>
          {stato.fase === 'errore' ? <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            : stato.fase === 'fatto' ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" /> : null}
          <span>{descriviFase(stato)}{inCorso ? ' Puoi chiudere Tubo: arriva da solo.' : ''}</span>
        </p>
      )}
      {errore && <p className="text-xs text-rose-300 light:text-rose-700">{errore}</p>}
    </div>
  );
}
