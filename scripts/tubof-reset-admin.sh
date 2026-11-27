#!/bin/zsh
# TuboF: crea un link monouso (7 giorni) per reimpostare la password dell’amministratore.
# Non stampa mai segreti, token o email.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ~/work/tubo

TMPENV=$(mktemp)
chmod 600 "$TMPENV"
trap 'rm -f "$TMPENV"' EXIT

vercel env pull "$TMPENV" --environment=production --yes >/dev/null 2>&1

TMPENV="$TMPENV" node --input-type=module <<'NODE'
import fs from 'node:fs';
import crypto from 'node:crypto';
import { get, put } from '@vercel/blob';

const envText = fs.readFileSync(process.env.TMPENV, 'utf8');
const match = envText.match(/^BLOB_READ_WRITE_TOKEN=(.+)$/m);
if (!match) {
  console.error('BLOB_READ_WRITE_TOKEN mancante.');
  process.exit(1);
}
let token = match[1].trim();
if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
  token = token.slice(1, -1);
}
process.env.BLOB_READ_WRITE_TOKEN = token;

async function leggiJson(path) {
  const r = await get(path, { access: 'private', useCache: false });
  if (!r) return {};
  if (r.statusCode !== 200 || !r.stream) {
    throw new Error(`Lettura di ${path} non riuscita`);
  }
  return JSON.parse(await new Response(r.stream).text());
}

const utenti = await leggiJson('tubof/utenti.json');
const adminEntry = Object.entries(utenti).find(([, u]) => u && u.admin);
if (!adminEntry) {
  console.error('Nessun account admin trovato.');
  process.exit(1);
}
const [email, u] = adminEntry;

const inviti = await leggiJson('tubof/inviti.json');
const ora = Date.now();
for (const [c, i] of Object.entries(inviti)) {
  if (!i || new Date(i.scade).getTime() < ora) delete inviti[c];
}

const codice = crypto.randomBytes(18).toString('base64url');
inviti[codice] = {
  nome: u.nome,
  email,
  reset: true,
  scade: new Date(ora + 7 * 24 * 3600 * 1000).toISOString(),
  da: email,
};

await put('tubof/inviti.json', JSON.stringify(inviti), {
  access: 'private',
  allowOverwrite: true,
  addRandomSuffix: false,
  contentType: 'application/json',
});

process.stdout.write(`https://tubof.vercel.app/#/invito?c=${codice}\n`);
NODE
