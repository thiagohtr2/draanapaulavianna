// Servidor local para testar o app inteiro sem o Netlify: site (dist/), /api e /receita com
// banco Postgres em memória e login falso (tudo some ao parar). Nunca use dados reais aqui.
//   npm run dev   →  http://localhost:8888
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { criarAPI } from '../server/api.mjs';
import { criarIdentidade } from '../server/identidade.mjs';
import { criarReceita } from '../server/receita.mjs';
import { identityFalso, blobsFalso, bancoFalso } from '../testes/simulados.mjs';

await import('./build.mjs');
const PORTA = Number(process.env.PORT) || 8888;
const { pool } = await bancoFalso({ cid: true });
const idp = identityFalso({ autoconfirm: true });
const store = blobsFalso();
const api = criarAPI({ identidade: (req, ctx) => criarIdentidade({ req, cookies: ctx.cookies, buscar: idp.fetch, seguro: false }), pool, store: () => store });
const receita = criarReceita({ pool });

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.pdf': 'application/pdf' };

function cookies(req) {
  const recebidos = Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).filter(Boolean)
    .map(p => { const i = p.indexOf('='); return [p.slice(0, i), decodeURIComponent(p.slice(i + 1))]; }));
  const enviar = [];
  return { enviar, get: n => recebidos[n], set: o => enviar.push(`${o.name}=${encodeURIComponent(o.value)}; Path=${o.path || '/'}; SameSite=${o.sameSite || 'Lax'}`
    + `${o.httpOnly ? '; HttpOnly' : ''}${o.expires ? '; Expires=' + new Date(o.expires).toUTCString() : ''}${o.secure ? '; Secure' : ''}`) };
}

async function estatico(caminho) {
  const base = join(process.cwd(), 'dist');
  let arq = normalize(join(base, decodeURIComponent(caminho)));
  if (!arq.startsWith(base)) return null;
  try { if ((await stat(arq)).isDirectory()) arq = join(arq, 'index.html'); return { corpo: await readFile(arq), tipo: TIPOS[extname(arq)] || 'application/octet-stream' }; }
  catch { return null; }
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORTA}`);
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/receita/')) {
      const partes = []; for await (const p of req) partes.push(p);
      const pedido = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(partes) });
      const pote = cookies(req);
      const r = url.pathname.startsWith('/api/') ? await api(pedido, { cookies: pote }) : await receita(pedido);
      const headers = Object.fromEntries(r.headers);
      if (pote.enviar.length) headers['set-cookie'] = pote.enviar;
      res.writeHead(r.status, headers).end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    // só no servidor local: links que o Identity mandaria por e-mail (convite e nova senha)
    if (url.pathname === '/__dev/convidar') { const t = idp.convidar(url.searchParams.get('email')); res.writeHead(302, { Location: `/#invite_token=${t}` }).end(); return; }
    if (url.pathname === '/__dev/emails') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(idp.emails.map(e => ({ ...e, link: `/#${e.tipo === 'recovery' ? 'recovery' : 'confirmation'}_token=${e.token}` })))); return; }
    // _redirects: /:slug → paciente.html (arquivos existentes têm preferência)
    const f = await estatico(url.pathname) || (/^\/[^/.]+\/?$/.test(url.pathname) ? await estatico('/paciente.html') : null);
    if (!f) { res.writeHead(404).end('não encontrado'); return; }
    res.writeHead(200, { 'Content-Type': f.tipo, 'Cache-Control': 'no-store' }).end(f.corpo);
  } catch (e) { console.error(e); res.writeHead(500).end('erro'); }
}).listen(PORTA, () => console.log(`Consultório (dados de teste em memória): http://localhost:${PORTA}`));
