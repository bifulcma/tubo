// Test rapido per l'estrazione dei sottotitoli YouTube da terminale
// Uso: node scripts/test-trascrizione.js [videoId]
// Es:  node scripts/test-trascrizione.js dQw4w9WgXcQ

const vid = process.argv[2] || 'dQw4w9WgXcQ';
console.log(`Verifico estrazione trascrizione per video: ${vid}...`);

async function test() {
  const r = await fetch('https://www.youtube.com/youtubei/v1/player', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    },
    body: JSON.stringify({
      context: { client: { clientName: 'ANDROID', clientVersion: '20.10.38' } },
      videoId: vid,
    }),
  });

  const data = await r.json();
  const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  if (!tracks || !tracks.length) {
    console.log('Nessun sottotitolo disponibile per questo video.');
    return;
  }

  console.log(`Trovate ${tracks.length} tracce lingua:`, tracks.map((t) => t.languageCode).join(', '));
  const subRes = await fetch(tracks[0].baseUrl);
  const xml = await subRes.text();

  function unescapeXml(str) {
    return str
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
  }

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

  console.log(`Estratti ${segmenti.length} segmenti con timestamp.`);
  console.log('Primi 3 segmenti estratti:');
  segmenti.slice(0, 3).forEach((seg) => {
    const min = Math.floor(seg.t / 60);
    const sec = Math.floor(seg.t % 60);
    const time = `${min}:${String(sec).padStart(2, '0')}`;
    console.log(`  [${time}] ${seg.s}`);
  });
}

test().catch(console.error);
