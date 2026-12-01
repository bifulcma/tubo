import { useEffect, useState, type FormEvent } from 'react';
import { Headphones, Check } from 'lucide-react';
import { FAMIGLIA, conto } from '../famiglia';
import {
  SISTEMI_AUDIO, normalizzaNumero, caricaDestinazioneLocale, salvaDestinazioneLocale, type SistemaAudio,
} from '../audio';

const scheda = 'p-6 rounded-2xl bg-slate-900/60 border border-slate-800 light:bg-white light:border-slate-200 space-y-4';
const campo =
  'w-full py-2.5 px-3.5 text-sm bg-slate-950 border border-slate-800 rounded-xl focus:border-indigo-500 focus:outline-none text-slate-100 light:bg-slate-50 light:border-slate-300 light:text-slate-900';

/** Impostazioni › Audio dei video: il numero e il sistema su cui arrivano gli audio. */
export function AudioImpostazioni() {
  const [numero, setNumero] = useState('');
  const [sistema, setSistema] = useState<SistemaAudio>('signal');
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(false);
  const [occupato, setOccupato] = useState(false);

  useEffect(() => {
    if (FAMIGLIA) {
      conto.io().then((r) => {
        const a = r.utente?.audio;
        if (a) { setNumero(a.numero); setSistema(a.sistema); }
      }).catch(() => {});
    } else {
      const d = caricaDestinazioneLocale();
      if (d) { setNumero(d.numero); setSistema(d.sistema); }
    }
  }, []);

  const salva = async (e: FormEvent) => {
    e.preventDefault();
    setOk(false);
    const vuoto = !numero.trim();
    const n = vuoto ? '' : normalizzaNumero(numero);
    if (n === null) { setMsg('Numero non valido: scrivilo con il prefisso, es. +39 333 1234567.'); return; }
    if (!SISTEMI_AUDIO.find((s) => s.id === sistema)?.pronto) { setMsg('Per ora gli audio arrivano solo su Signal.'); return; }
    setOccupato(true);
    try {
      if (FAMIGLIA) await conto.impostaAudio(n, sistema);
      else salvaDestinazioneLocale(n ? { numero: n, sistema } : null);
      setNumero(n);
      setMsg(n ? 'Salvato: gli audio arriveranno qui.' : 'Numero tolto.');
      setOk(true);
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setOccupato(false);
    }
  };

  return (
    <form onSubmit={salva} className={scheda}>
      <div className="flex items-center gap-2 text-indigo-400">
        <Headphones className="w-4 h-4" />
        <h3 className="font-bold text-sm sm:text-base text-white light:text-slate-900">Audio dei video</h3>
      </div>
      <p className="text-xs text-slate-400 leading-relaxed">
        Nella pagina di un video, «Crea audio» fa leggere <b>tutta la trascrizione in italiano</b> (tradotta se serve) e la manda
        come file audio al tuo numero. Ci vogliono alcuni minuti: puoi chiudere Tubo, arriva da solo.
        {FAMIGLIA && ' Su Signal arriva dal numero di Marco.'}
      </p>
      <div className="grid sm:grid-cols-[1fr_auto_auto] gap-2">
        <input className={campo} type="tel" inputMode="tel" autoComplete="tel" placeholder="Il tuo numero, es. +39 333 1234567"
          value={numero} onChange={(e) => { setNumero(e.target.value); setOk(false); }} />
        <select className={campo + ' sm:w-auto'} value={sistema} onChange={(e) => setSistema(e.target.value as SistemaAudio)}
          aria-label="Dove mandarlo">
          {SISTEMI_AUDIO.map((s) => (
            <option key={s.id} value={s.id} disabled={!s.pronto}>{s.nome}{s.pronto ? '' : ' (presto)'}</option>
          ))}
        </select>
        <button disabled={occupato}
          className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5">
          {ok ? <Check className="w-4 h-4" /> : null} Salva
        </button>
      </div>
      {msg && <p className="text-xs text-slate-300 light:text-slate-600">{msg}</p>}
    </form>
  );
}
