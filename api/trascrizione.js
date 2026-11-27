// TuboF — Trascrizione dei video YouTube (GET /api/trascrizione?v=ID)
// Estrae i sottotitoli tramite Innertube (client Android) e restituisce
// segmenti nel formato { ok: true, segmenti: [{ t: secondi, s: testo }] }.
// Memorizza nella cache di Vercel per 7 giorni.
import { json, errore, utenteDa, cache } from './_lib.js';

function unescapeXml(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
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
    if (inCache && Array.isArray(inCache)) {
      return json({ ok: true, segmenti: inCache });
    }

    // Chiedi i dettagli del player e le tracce dei sottotitoli a Innertube (client Android)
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

    // Scegli la traccia migliore: lingua richiesta, poi italiano, poi inglese, altrimenti la prima disponibile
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
