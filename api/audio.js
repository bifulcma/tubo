// TuboF — «Crea audio» (01/12/2026): tutta la trascrizione del video letta in italiano, mandata su Signal.
// Il lavoro lo fa il Mac Studio, che da qui non si raggiunge (ponte solo tailnet). Quindi:
//   1. l'utente chiede l'audio  → POST {azione:'crea', v, titolo, canale}: il lavoro va in coda (Runtime Cache);
//   2. lo Studio ogni 30 s       → GET ?coda=1 (intestazione X-Audio-Segreto = AUDIO_SEGRETO) e prende i lavori nuovi;
//   3. lo Studio racconta        → POST {azione:'stato', job, fase, …} (stesso segreto);
//   4. la pagina del video       → GET ?job=ID per mostrare a che punto è.
// Il numero viene dall'account (Impostazioni › Audio), mai dalla richiesta: si manda solo al proprio numero.
import crypto from 'node:crypto';
import { json, errore, stessaOrigine, utenteDa, consuma, cache } from './_lib.js';

const DURATA = 3 * 24 * 3600;            // un lavoro si ricorda per 3 giorni
const FASI = ['in coda', 'trascrizione', 'italiano', 'voce', 'invio', 'fatto', 'errore'];
const YT = /^[A-Za-z0-9_-]{11}$/;
const DURATE = [0, 5, 10, 15, 20, 30];   // 04/12: 0 = tutta la trascrizione, altrimenti riassunto di al massimo N minuti

function segretoGiusto(req) {
  const atteso = process.env.AUDIO_SEGRETO || '';
  const dato = req.headers.get('x-audio-segreto') || '';
  if (atteso.length < 32 || dato.length !== atteso.length) return false;
  return crypto.timingSafeEqual(Buffer.from(dato), Buffer.from(atteso));
}

const leggiCoda = async () => (await cache.get('audio:coda').catch(() => null)) || [];
const scriviCoda = (c) => cache.set('audio:coda', c.slice(-50), { ttl: DURATA });
const leggiLavoro = (id) => cache.get(`audio:job:${id}`).catch(() => null);
const scriviLavoro = (j) => cache.set(`audio:job:${j.id}`, j, { ttl: DURATA });
const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);

// Lo Studio rimanda una trascrizione chiesta da api/trascrizione.js: {v, segmenti:[{t,s}]} oppure {v, nessuna:true}
async function trascrizioneDalloStudio(b) {
  const v = String(b.v || '');
  if (!YT.test(v)) return errore('Video non valido.');
  if (b.nessuna) {
    await cache.set(`sub:no:${v}`, true, { ttl: 24 * 3600 });
  } else {
    const segmenti = (Array.isArray(b.segmenti) ? b.segmenti : [])
      .slice(0, 20000)
      .map((x) => ({ t: Math.max(0, Math.round(Number(x?.t) * 10) / 10 || 0), s: String(x?.s || '').slice(0, 1000) }))
      .filter((x) => x.s);
    if (!segmenti.length) return errore('Trascrizione vuota.');
    await cache.set(`sub:${v}`, segmenti, { ttl: 7 * 24 * 3600 });
  }
  const coda = (await cache.get('sub:coda').catch(() => null)) || [];
  await cache.set('sub:coda', coda.filter((x) => x !== v), { ttl: 24 * 3600 });
  return json({ ok: true });
}

export default {
  async fetch(req) {
    const url = new URL(req.url);

    // ---------- lo Studio ----------
    if (req.headers.get('x-audio-segreto') !== null) {
      if (!segretoGiusto(req)) return errore('Non autorizzato', 403);
      if (req.method === 'GET' && url.searchParams.get('coda')) {
        const ids = await leggiCoda();
        const lavori = [];
        for (const id of ids) {
          const j = await leggiLavoro(id);
          if (j?.fase === 'nuovo') {
            lavori.push({ id: j.id, v: j.v, titolo: j.titolo, canale: j.canale, numero: j.numero, sistema: j.sistema, durata: j.durata || 0 });
          }
        }
        await cache.set('audio:visto-studio', Date.now(), { ttl: DURATA }).catch(() => {});
        // 04/12: anche le trascrizioni che Supadata non ha potuto fare (vedi api/trascrizione.js)
        const trascrizioni = ((await cache.get('sub:coda').catch(() => null)) || []).slice(0, 10);
        return json({ lavori, trascrizioni });
      }
      if (req.method === 'POST') {
        let b;
        try { b = await req.json(); } catch { return errore('Richiesta non valida'); }
        if (b?.azione === 'trascrizione') return trascrizioneDalloStudio(b);
        if (b?.azione !== 'stato' || !FASI.includes(b.fase)) return errore('Richiesta non valida');
        const j = await leggiLavoro(String(b.job || ''));
        if (!j) return errore('Lavoro sconosciuto', 404);
        Object.assign(j, {
          fase: b.fase, fatto: num(b.fatto), totale: num(b.totale), minuti: num(b.minuti), parti: num(b.parti),
          errore: String(b.errore || '').slice(0, 300), aggiornato: Date.now(),
        });
        await scriviLavoro(j);
        // preso dallo Studio: fuori dalla coda
        await scriviCoda((await leggiCoda()).filter((x) => x !== j.id));
        return json({ ok: true });
      }
      return errore('Metodo non consentito', 405);
    }

    // ---------- l'utente ----------
    const io = await utenteDa(req);
    if (!io) return errore('Accesso scaduto: entra di nuovo.', 401);

    if (req.method === 'GET') {
      const j = await leggiLavoro(String(url.searchParams.get('job') || ''));
      if (!j || j.email !== io.email) return errore('Audio sconosciuto.', 404);
      let nota = j.errore || '';
      if (j.fase === 'nuovo' && Date.now() - j.creato > 3 * 60 * 1000) {
        const visto = await cache.get('audio:visto-studio').catch(() => null);
        if (!visto || Date.now() - visto > 3 * 60 * 1000) {
          nota = 'Il Mac Studio di Marco ora non risponde: l’audio partirà da solo quando torna acceso.';
        }
      }
      return json({ fase: j.fase, fatto: j.fatto || 0, totale: j.totale || 0, minuti: j.minuti || 0, parti: j.parti || 0, errore: nota });
    }

    if (req.method !== 'POST') return errore('Metodo non consentito', 405);
    if (!stessaOrigine(req)) return errore('Origine non consentita', 403);
    let b;
    try { b = await req.json(); } catch { return errore('Richiesta non valida'); }
    if (b?.azione !== 'crea') return errore('Azione sconosciuta.');
    if (!YT.test(String(b.v || ''))) return errore('Video non valido.');
    const durata = Number(b.durata || 0);
    if (!DURATE.includes(durata)) return errore('Durata non valida.');
    const dest = io.audio;
    if (!dest?.numero) return errore('Prima scrivi il tuo numero in Impostazioni › Audio dei video.');
    if (dest.sistema !== 'signal') return errore('Per ora gli audio arrivano solo su Signal.');
    const coda = await leggiCoda();
    if (coda.length >= 20) return errore('Ci sono già troppi audio in attesa: riprova più tardi.', 429);
    if (!(await consuma(io, 'audio', 1))) return errore('Hai finito gli audio di oggi: riprova domani.', 429);

    const j = {
      id: crypto.randomBytes(12).toString('base64url'),
      v: b.v, titolo: String(b.titolo || '').slice(0, 200), canale: String(b.canale || '').slice(0, 120),
      numero: dest.numero, sistema: dest.sistema, email: io.email, durata,
      fase: 'nuovo', fatto: 0, totale: 0, minuti: 0, parti: 0, errore: '', creato: Date.now(),
    };
    await scriviLavoro(j);
    await scriviCoda([...coda, j.id]);
    return json({ job: j.id });
  },
};
