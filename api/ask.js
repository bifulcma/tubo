// TuboF — come POST /ask del ponte dello Studio, inoltrata al ponte del Mac Studio.
// 01/01/2027: per la famiglia risponde Muse (locale sullo Studio), cerca con Bing. Niente AI a pagamento.
// Risponde in SSE con gli stessi eventi (meta, text {"t":…}, error {"message":…}, done),
// così l'app usa lo stesso codice del Tubo di Marco.
import { errore, stessaOrigine, utenteDa, consuma } from './_lib.js';

const MAX_CARATTERI = 400_000;

export default {
  async fetch(req) {
    if (req.method !== 'POST') return errore('Metodo non consentito', 405);
    if (!stessaOrigine(req)) return errore('Origine non consentita', 403);
    const io = await utenteDa(req);
    if (!io) return errore('Accesso scaduto: entra di nuovo.', 401);

    let b;
    try { b = await req.json(); } catch { return errore('Richiesta non valida'); }

    const ponteUrl = (process.env.PONTE_URL || '').trim().replace(/\/+$/, '');
    const ponteToken = (process.env.PONTE_TOKEN || '').trim();
    if (!ponteUrl || !ponteToken) return errore('Server non configurato (manca il collegamento al Mac Studio).', 500);

    // Solo l'amministratore sceglie il modello (Claude e Argon usano i suoi abbonamenti); per gli altri è sempre Muse.
    const PROVIDER_STUDIO = ['nemotron', 'inkling', 'claude', 'argon'];
    const provider = io.admin && PROVIDER_STUDIO.includes(b?.provider) ? b.provider : 'nemotron';
    const system = typeof b?.system === 'string' ? b.system.replace(/\0/g, '') : '';
    const msgsPonte = (Array.isArray(b?.messages) ? b.messages : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({ role: m.role, content: String(m.content ?? '').replace(/\0/g, '') }));
    if (!msgsPonte.length || msgsPonte[msgsPonte.length - 1].role !== 'user' || !msgsPonte[msgsPonte.length - 1].content.trim()) {
      return errore('Manca la domanda.');
    }
    const totCar = system.length + msgsPonte.reduce((n, m) => n + m.content.length, 0);
    if (totCar > MAX_CARATTERI) return errore('Testo troppo lungo.', 413);
    if (!(await consuma(io, 'ai', 1))) {
      return errore('Hai finito le risposte AI di oggi: riprova domani.', 429);
    }
    let pRes;
    try {
      pRes = await fetch(`${ponteUrl}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ponteToken}` },
        body: JSON.stringify({
          provider,
          model: io.admin && typeof b?.model === 'string' ? b.model : '',
          system,
          messages: msgsPonte,
          web: Boolean(b?.web),
          motore: 'bing',
        }),
        signal: req.signal,
      });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      return errore('Il Mac Studio non risponde: riprova tra qualche minuto.', 502);
    }
    if (!pRes.ok) {
      if (pRes.status === 401 || pRes.status === 403) {
        return errore('Il ponte dello Studio ha rifiutato il token configurato sul server.', 502);
      }
      let detail = '';
      try {
        const rawErr = await pRes.text();
        try {
          const parsedErr = JSON.parse(rawErr);
          detail = String(parsedErr?.error || parsedErr?.message || '');
        } catch {
          detail = rawErr;
        }
        detail = detail.trim().slice(0, 300);
      } catch { /* niente */ }
      return errore(detail || `Errore del ponte dello Studio (${pRes.status})`, pRes.status >= 400 && pRes.status < 600 ? pRes.status : 502);
    }
    if (!pRes.body) {
      return errore('Risposta vuota dal ponte dello Studio.', 502);
    }
    return new Response(pRes.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  },
};
