// TuboF — Trascrizione dei video YouTube (GET /api/trascrizione?v=ID)
// 1. Prova prima il ponte dello Studio (PONTE_URL + PONTE_TOKEN), che usa un IP
//    residenziale senza incorrere nei blocchi anti-bot di YouTube.
// 2. Se non configurato o non raggiungibile, fa fallback su Innertube (client Android).
// 3. Memorizza i segmenti estratti nella cache di Vercel per 7 giorni.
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
    if (inCache && Array.isArray(inCache) && inCache.length > 0) {
      return json({ ok: true, segmenti: inCache });
    }

    // 1. Prova prima tramite il ponte dello Studio sul Mac
    const ponteUrl = (process.env.PONTE_URL || '').trim().replace(/\/+$/, '');
    const ponteToken = (process.env.PONTE_TOKEN || '').trim();
    if (ponteUrl && ponteToken) {
      try {
        const pRes = await fetch(`${ponteUrl}/trascrizione?v=${encodeURIComponent(vid)}`, {
          headers: { Authorization: `Bearer ${ponteToken}` },
          signal: req.signal,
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

    // 2. Fallback: chiedi i sottotitoli a Innertube (client Android)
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
