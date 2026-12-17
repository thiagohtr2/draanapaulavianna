/* Peças falsas para testar o servidor sem a internet: Netlify Identity (API GoTrue),
   Netlify Blobs, cookies do navegador e banco Postgres em memória (PGlite). */
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const resposta = (status, corpo) => new Response(corpo === undefined ? null : JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });

/** Netlify Identity falso. fechado = só por convite; autoconfirm = cadastro sem confirmar e-mail */
export function identityFalso({ fechado = false, autoconfirm = true } = {}) {
  const usuarios = new Map();   // e-mail → { id, email, senha, confirmed_at, user_metadata }
  const tokens = new Map();     // access_token → { id, exp }
  const refreshs = new Map();   // refresh_token → id
  const links = new Map();      // token do e-mail → { tipo: 'signup' | 'recovery', email }
  const emails = [];            // { tipo, email, token }
  const pub = u => ({ id: u.id, email: u.email, confirmed_at: u.confirmed_at, user_metadata: u.user_metadata });
  function sessao(u, segundos = 3600) {
    const exp = Math.floor(Date.now() / 1000) + segundos;
    const access = `h.${Buffer.from(JSON.stringify({ sub: u.id, exp })).toString('base64url')}.${randomUUID()}`;
    tokens.set(access, { id: u.id, exp });
    const refresh = randomUUID(); refreshs.set(refresh, u.id);
    return { access_token: access, refresh_token: refresh, token_type: 'bearer', expires_in: segundos };
  }
  const porId = id => [...usuarios.values()].find(u => u.id === id);
  function link(tipo, email) { const t = randomUUID(); links.set(t, { tipo, email }); emails.push({ tipo, email, token: t }); return t; }

  async function fetch(url, init = {}) {
    const caminho = new URL(url).pathname.replace(/^\/\.netlify\/identity/, '');
    const h = init.headers || {};
    const corpo = !init.body ? {} : String(h['Content-Type']).includes('json') ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body));
    const t = tokens.get(String(h.Authorization || '').replace('Bearer ', ''));
    const logado = t && t.exp > Date.now() / 1000 ? porId(t.id) : null;
    const m = init.method || 'GET';
    if (caminho === '/token' && corpo.grant_type === 'password') {
      const u = usuarios.get(String(corpo.username).toLowerCase());
      if (u && u.senha === corpo.password && !u.confirmed_at) return resposta(400, { error: 'invalid_grant', error_description: 'Email not confirmed' });
      if (!u || u.senha !== corpo.password) return resposta(400, { error: 'invalid_grant', error_description: 'Invalid email or password' });
      return resposta(200, sessao(u));
    }
    if (caminho === '/token' && corpo.grant_type === 'refresh_token') {
      const id = refreshs.get(corpo.refresh_token);
      if (!id) return resposta(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
      refreshs.delete(corpo.refresh_token);
      return resposta(200, sessao(porId(id)));
    }
    if (caminho === '/user' && m === 'GET') return logado ? resposta(200, pub(logado)) : resposta(401, { code: 401, msg: 'Invalid token' });
    if (caminho === '/user' && m === 'PUT') {
      if (!logado) return resposta(401, { code: 401, msg: 'Invalid token' });
      if (corpo.password) logado.senha = corpo.password;
      return resposta(200, pub(logado));
    }
    if (caminho === '/signup') {
      if (fechado) return resposta(403, { code: 403, msg: 'Signups not allowed for this instance' });
      const email = String(corpo.email).toLowerCase();
      if (usuarios.has(email)) return resposta(400, { code: 400, msg: 'A user with this email address has already been registered' });
      const u = { id: randomUUID(), email, senha: corpo.password, confirmed_at: autoconfirm ? new Date().toISOString() : null, user_metadata: corpo.data || {} };
      usuarios.set(email, u);
      if (!autoconfirm) link('signup', email);
      return resposta(200, pub(u));
    }
    if (caminho === '/verify') {
      const l = links.get(corpo.token);
      if (!l || (corpo.type === 'recovery') !== (l.tipo === 'recovery')) return resposta(404, { code: 404, msg: 'User not found' });
      links.delete(corpo.token);
      const u = usuarios.get(l.email);
      if (corpo.password) u.senha = corpo.password;
      u.confirmed_at ||= new Date().toISOString();
      return resposta(200, sessao(u));
    }
    if (caminho === '/recover') { if (usuarios.has(String(corpo.email).toLowerCase())) link('recovery', String(corpo.email).toLowerCase()); return resposta(200, {}); }
    if (caminho === '/logout') { tokens.delete(String(h.Authorization || '').replace('Bearer ', '')); return resposta(204); }
    return resposta(404, { code: 404, msg: 'Not found' });
  }

  return {
    fetch, usuarios, emails,
    convidar(email, id = randomUUID()) { usuarios.set(email, { id, email, senha: null, confirmed_at: null, user_metadata: {} }); return link('signup', email); },
    vencerTokens() { for (const t of tokens.values()) t.exp = Math.floor(Date.now() / 1000) - 10; }
  };
}

/** Cookies de um navegador: guarda o que o servidor define, como context.cookies do Netlify */
export function navegador() {
  const jar = new Map();
  return {
    jar,
    cookies: {
      get: n => jar.get(n),
      set: o => { if (o.expires && new Date(o.expires) <= new Date()) jar.delete(o.name); else jar.set(o.name, o.value); }
    }
  };
}

/** Netlify Blobs em memória */
export function blobsFalso() {
  const m = new Map();
  return {
    m,
    async get(k) { const v = m.get(k); return v ? v.data.buffer.slice(v.data.byteOffset, v.data.byteOffset + v.data.byteLength) : null; },
    async set(k, data, o = {}) { m.set(k, { data: new Uint8Array(data), metadata: o.metadata || {} }); return { modified: true }; },
    async getMetadata(k) { return m.has(k) ? { metadata: m.get(k).metadata } : null; }
  };
}

/** Banco Postgres em memória com as migrações do Netlify; pool no formato do pg */
export async function bancoFalso({ cid = false } = {}) {
  const db = await PGlite.create();
  const pasta = new URL('../netlify/database/migrations/', import.meta.url);
  for (const f of (await readdir(pasta)).sort()) {
    if (!cid && f.includes('cid10')) continue;
    await db.exec(await readFile(new URL(f, pasta), 'utf8'));
  }
  let fila = Promise.resolve();   // PGlite tem uma conexão só: uma transação por vez
  const cliente = { query: (sql, params) => db.query(sql, params) };
  const pool = {
    async connect() {
      let liberar; const antes = fila; fila = new Promise(r => { liberar = r; });
      await antes;
      return { ...cliente, release: liberar };
    },
    async query(sql, params) { const c = await pool.connect(); try { return await c.query(sql, params); } finally { c.release(); } }
  };
  return { db, pool: () => pool };
}
