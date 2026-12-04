// TuboF — Trascrizione dei video YouTube (GET /api/trascrizione?v=ID)
// 1. Prova prima il ponte dello Studio (PONTE_URL + PONTE_TOKEN), che usa un IP
//    residenziale senza incorrere nei blocchi anti-bot di YouTube.
//    Nota 1/12/26: il ponte è «tailnet only», quindi da Vercel di solito non si raggiunge.
// 2. Se c'è SUPADATA_API_KEY, chiede i sottotitoli a Supadata (solo sottotitoli già
//    esistenti, mode=native: niente trascrizione con AI a pagamento). YouTube blocca
//    gli IP di Vercel con «Sign in to confirm you're not a bot».
// 3. Senza Supadata (crediti finiti, errore, niente chiave): la fa lo Studio, che la prende dalla coda
//    insieme agli audio (vedi api/audio.js). La pagina riceve 202 «attesa» e richiede finché arriva.
// 3b. Solo se la coda è piena: Innertube (client Android) direttamente da Vercel.
// 4. Memorizza i segmenti estratti nella cache di Vercel per 7 giorni.
import { json, errore, utenteDa, cache } from './_lib.js';

const SUPADATA = 'https://api.supadata.ai/v1/transcript';

function conScadenza(signal, ms) {
  const t = AbortSignal.timeout(ms);
  return signal && AbortSignal.any ? AbortSignal.any([signal, t]) : t;
}

// Supadata → { segmenti } oppure { nessuno: true } (video senza sottotitoli) oppure { errore }
async function daSupadata(vid, lang, chiave, signal) {
  const qs = new URLSearchParams({ url: `https://www.youtube.com/watch?v=${vid}`, mode: 'native', text: 'false' });
  if (lang) qs.set('lang', lang);
  const headers = { 'x-api-key': chiave };
  let r = await fetch(`${SUPADATA}?${qs}`, { headers, signal: conScadenza(signal, 20000) });
  let d = {};
  try { d = await r.json(); } catch {}
  if (r.status === 202 && d?.jobId) {
    // Video lunghi: Supadata lavora in differita, si chiede l'esito ogni secondo.
    const fine = Date.now() + 45000;
    for (;;) {
      if (Date.now() > fine) return { errore: 'La trascrizione richiede troppo tempo: riprova tra poco.' };
      await new Promise((ok) => setTimeout(ok, 1000));
      r = await fetch(`${SUPADATA}/${encodeURIComponent(d.jobId)}`, { headers, signal: conScadenza(signal, 10000) });
      let j = {};
      try { j = await r.json(); } catch {}
      if (j?.status === 'completed') { d = j; break; }
      if (j?.status === 'failed' || !r.ok) return { errore: j?.error?.message || j?.error || 'Trascrizione non riuscita.' };
    }
  } else if (r.status === 206 || r.status === 404) {
    return { nessuno: true };
  } else if (!r.ok) {
    if (r.status === 401 || r.status === 403) return { errore: 'Chiave Supadata non valida.' };
    if (r.status === 402 || r.status === 429) return { errore: 'Trascrizioni finite per questo mese (limite Supadata).' };
    return { errore: d?.message || `Errore Supadata (${r.status})` };
  }
  const pezzi = Array.isArray(d?.content) ? d.content : [];
  const segmenti = pezzi
    .map((p) => ({ t: Math.round(Number(p.offset || 0) / 100) / 10, s: String(p.text || '').replace(/\s+/g, ' ').trim() }))
    .filter((p) => p.s);
  return segmenti.length ? { segmenti } : { nessuno: true };
}

function unescapeXml(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function inAttesa() {
  return json({ ok: false, attesa: true, error: 'Chiedo la trascrizione al Mac Studio (fino a un minuto)…' }, 202);
}

async function chiediAlloStudio(vid) {
  const coda = (await cache.get('sub:coda').catch(() => null)) || [];
  if (!coda.includes(vid)) {
    if (coda.length >= 30) return false;
    await cache.set('sub:coda', [...coda, vid], { ttl: 24 * 3600 }).catch(() => {});
  }
  await cache.set(`sub:chiesto:${vid}`, Date.now(), { ttl: 24 * 3600 }).catch(() => {});
  return true;
}

export default {
  async fetch(req) {
    if (req.method !== 'GET') return errore('Metodo non consentito', 405);
    const io = await utenteDa(req);
    if (!io) return errore('Accesso scaduto: entra di nuovo.', 401);

    const sp = new URL(req.url).searchParams;
    const vid = sp.get('v') || '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(vid)) {
      return errore('Video non valido.', 400);
    }

    const chiaveCache = `sub:${vid}`;
    const inCache = await cache.get(chiaveCache).catch(() => null);
    if (inCache && Array.isArray(inCache) && inCache.length > 0) {
      return json({ ok: true, segmenti: inCache });
    }

    // Già chiesta allo Studio (Supadata finito o in errore): si aspetta la sua risposta, senza ripagare Supadata
    const chiesta = await cache.get(`sub:chiesto:${vid}`).catch(() => null);
    if (chiesta) {
      if (await cache.get(`sub:no:${vid}`).catch(() => null)) {
        return json({ ok: false, error: 'Questo video non ha sottotitoli.' }, 404);
      }
      if (Date.now() - chiesta < 5 * 60 * 1000) return inAttesa();
    }

    // 1. Prova prima tramite il ponte dello Studio sul Mac
    const ponteUrl = (process.env.PONTE_URL || '').trim().replace(/\/+$/, '');
    const ponteToken = (process.env.PONTE_TOKEN || '').trim();
    if (ponteUrl && ponteToken) {
      try {
        const pRes = await fetch(`${ponteUrl}/trascrizione?v=${encodeURIComponent(vid)}`, {
          headers: { Authorization: `Bearer ${ponteToken}` },
          signal: conScadenza(req.signal, 6000),
        });
        let pData = {};
        try { pData = await pRes.json(); } catch {}
        if (pRes.ok && Array.isArray(pData?.segmenti) && pData.segmenti.length > 0) {
          await cache.set(chiaveCache, pData.segmenti, { ttl: 7 * 24 * 3600 }).catch(() => {});
          return json({ ok: true, segmenti: pData.segmenti });
        }
        if (pRes.status === 404) {
          return json({ ok: false, error: pData?.error || 'Questo video non ha sottotitoli.' }, 404);
        }
      } catch {
        // Se il ponte ha problemi di rete, prosegui con il fallback
      }
    }

    // 2. Supadata (servizio esterno, chiave solo sul server)
    const chiaveSupadata = (process.env.SUPADATA_API_KEY || '').trim();
    if (chiaveSupadata) {
      let esito;
      try {
        esito = await daSupadata(vid, sp.get('lang') || '', chiaveSupadata, req.signal);
      } catch (e) {
        esito = { errore: `Supadata non risponde (${e?.message || 'errore di rete'})` };
      }
      if (esito.segmenti) {
        await cache.set(chiaveCache, esito.segmenti, { ttl: 7 * 24 * 3600 }).catch(() => {});
        return json({ ok: true, segmenti: esito.segmenti });
      }
      if (esito.nessuno) {
        return json({ ok: false, error: 'Questo video non ha sottotitoli.' }, 404);
      }
      console.error('trascrizione supadata', vid, esito.errore);
    }

    // 3. 04/12 (Marco: «se supera le 100 fai tu»): senza Supadata (crediti finiti, errore o niente chiave) la
    //    trascrizione la fa lo Studio, da casa: la richiesta va in coda e lo Studio la prende con quelle dell'audio
    //    (ogni 30 s, GET /api/audio?coda=1) e rimanda i segmenti (POST /api/audio, azione «trascrizione»).
    if (await chiediAlloStudio(vid)) return inAttesa();

    // 3. Ultimo ripiego: chiedi i sottotitoli a Innertube (client Android)
    let r;
    try {
      r = await fetch('https://www.youtube.com/youtubei/v1/player', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
        },
        body: JSON.stringify({
          context: { client: { clientName: 'ANDROID', clientVersion: '20.10.38' } },
          videoId: vid,
        }),
        signal: req.signal,
      });
    } catch (e) {
      return errore(`Impossibile contattare YouTube (${e?.message || 'errore di rete'})`, 502);
    }

    let data;
    try {
      data = await r.json();
    } catch {
      return errore('Risposta non valida da YouTube.', 502);
    }

    const playability = data?.playabilityStatus;
    if (playability && playability.status && playability.status !== 'OK') {
      return json({ ok: false, error: playability.reason || 'Video non disponibile.' }, 404);
    }

    const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!Array.isArray(tracks) || tracks.length === 0) {
      return json({ ok: false, error: 'Questo video non ha sottotitoli.' }, 404);
    }

    const preferite = [sp.get('lang'), 'it', 'en'].filter(Boolean);
    let track = null;
    for (const l of preferite) {
      track = tracks.find((t) => t.languageCode === l && t.kind !== 'asr');
      if (track) break;
      track = tracks.find((t) => t.languageCode === l);
      if (track) break;
    }
    if (!track) {
      track = tracks.find((t) => t.kind !== 'asr') || tracks[0];
    }
    if (!track?.baseUrl) {
      return json({ ok: false, error: 'Questo video non ha sottotitoli.' }, 404);
    }

    let subRes;
    try {
      subRes = await fetch(track.baseUrl, { signal: req.signal });
    } catch (e) {
      return errore(`Impossibile scaricare i sottotitoli (${e?.message || 'errore'})`, 502);
    }

    if (!subRes.ok) {
      return json({ ok: false, error: 'Impossibile scaricare i sottotitoli da YouTube.' }, 502);
    }

    const xml = await subRes.text();
    const segmenti = [];
    const pRegex = /<p\s+[^>]*?t="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
    const textRegex = /<text\s+[^>]*?start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
    let m;

    if (xml.includes('<p ')) {
      while ((m = pRegex.exec(xml)) !== null) {
        const t = Math.round(Number(m[1]) / 100) / 10;
        const s = unescapeXml(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
        if (s) segmenti.push({ t, s });
      }
    } else {
      while ((m = textRegex.exec(xml)) !== null) {
        const t = Math.round(Number(m[1]) * 10) / 10;
        const s = unescapeXml(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
        if (s) segmenti.push({ t, s });
      }
    }

    if (!segmenti.length) {
      return json({ ok: false, error: 'Questo video non ha sottotitoli.' }, 404);
    }

    await cache.set(chiaveCache, segmenti, { ttl: 7 * 24 * 3600 }).catch(() => {});
    return json({ ok: true, segmenti });
  },
};
