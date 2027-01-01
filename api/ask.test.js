import { describe, it, expect, vi, beforeEach } from 'vitest';
const stato = vi.hoisted(() => ({ io: { admin: false } }));
vi.mock('./_lib.js', () => ({
  errore: (m, s = 400) => new Response(JSON.stringify({ error: m }), { status: s }),
  stessaOrigine: () => true, utenteDa: async () => stato.io, consuma: async () => true,
}));
import ask from './ask.js';
const chiedi = (b) => ask.fetch(new Request('https://x/api/ask', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'D' }], ...b }) }));
let f;
beforeEach(() => {
  process.env.PONTE_URL = 'https://ponte/'; process.env.PONTE_TOKEN = 't'; stato.io = { admin: false };
  f = vi.fn(async () => new Response('event: done\ndata: {}\n\n')); vi.stubGlobal('fetch', f);
});
const inviato = () => JSON.parse(f.mock.calls[0][1].body);
describe('/api/ask', () => {
  it('famiglia: sempre Muse, anche se chiede Claude o un modello', async () => {
    const r = await chiedi({ provider: 'claude', model: 'opus', web: true });
    expect(r.status).toBe(200);
    expect(f.mock.calls[0][0]).toBe('https://ponte/ask');
    expect(inviato()).toMatchObject({ provider: 'nemotron', model: '', web: true, motore: 'bing' });
  });
  it('amministratore: può scegliere; GLM e DeepSeek cloud diventano Muse', async () => {
    stato.io = { admin: true };
    await chiedi({ provider: 'claude' }); expect(inviato().provider).toBe('claude');
    f.mockClear(); await chiedi({ provider: 'glm' }); expect(inviato().provider).toBe('nemotron');
  });
  it('senza accesso 401, Studio spento 502', async () => {
    stato.io = null; expect((await chiedi({})).status).toBe(401);
    stato.io = { admin: false }; f.mockRejectedValueOnce(new Error('giù')); expect((await chiedi({})).status).toBe(502);
  });
});
