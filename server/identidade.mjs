/* =====================================================================
   Login pelo Netlify Identity, feito pelo servidor (a API GoTrue em
   /.netlify/identity). O navegador nunca vê os tokens: ficam em cookies
   HttpOnly (nf_jwt, válido 1 hora, e nf_refresh, que o renova).
   ===================================================================== */
import { HttpError } from './ops.mjs';

const JWT = 'nf_jwt', REFRESH = 'nf_refresh';
const DURACAO_COOKIE = 60 * 86400 * 1000;   // fica logada até 60 dias sem usar
const MARGEM_S = 300;                       // renova quando faltam 5 minutos

const cache = new Map();                    // token → { user, ate }: evita perguntar ao Identity a cada clique
function lembrar(token, user) {
  if (cache.size > 100) cache.clear();
  cache.set(token, { user, ate: Date.now() + 60_000 });
}

const doToken = t => { try { return JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString()); } catch { return null; } };
export const paraUsuario = d => d && d.id ? { id: d.id, email: String(d.email || '').toLowerCase(), confirmado: !!d.confirmed_at, userMetadata: d.user_metadata || {} } : null;

/* req = Request, cookies = context.cookies do Netlify (get/set), buscar = fetch,
   site = endereço principal do site (context.site.url). O Identity é um só para o site inteiro;
   pelo endereço principal ele responde também quando a página é uma prévia protegida por senha
   (pelo endereço da prévia, a proteção barra a chamada do servidor com 401). */
export function criarIdentidade({ req, cookies, buscar = fetch, seguro = true, site }) {
  const base = new URL('/.netlify/identity', site || req.url).href;

  async function chamar(caminho, { metodo = 'GET', corpo, form, token } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let body;
    if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    else if (corpo) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(corpo); }
    let r;
    try { r = await buscar(base + caminho, { method: metodo, headers, body, signal: AbortSignal.timeout(10_000) }); }
    catch { throw new HttpError(503, 'O serviço de login demorou a responder. Tente de novo em instantes.'); }
    const dados = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = String(dados.error_description || dados.msg || dados.error || '');
      console.error('identity', { caminho, status: r.status, msg });
      return { erro: { status: r.status, msg: msg.toLowerCase() } };
    }
    return { dados };
  }
  const falhou = (e, padrao) => {
    if (e.status === 429 || /rate limit|too many/.test(e.msg)) throw new HttpError(429, 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.');
    if (e.status === 404 && !e.msg) throw new HttpError(503, 'O login do Netlify (Identity) ainda não foi ativado para este site.');
    throw padrao;
  };

  function guardar(t) {
    const expira = new Date(Date.now() + DURACAO_COOKIE);
    const base = { path: '/', httpOnly: true, secure: seguro, sameSite: 'Lax', expires: expira };
    cookies.set({ ...base, name: JWT, value: t.access_token });
    if (t.refresh_token) cookies.set({ ...base, name: REFRESH, value: t.refresh_token });
  }
  function apagar() {
    for (const name of [JWT, REFRESH]) cookies.set({ name, value: '', path: '/', httpOnly: true, secure: seguro, sameSite: 'Lax', expires: new Date(0) });
  }
  async function usuarioDoToken(token) {
    const c = cache.get(token);
    if (c && c.ate > Date.now()) return c.user;
    const r = await chamar('/user', { token });
    const u = r.dados ? paraUsuario(r.dados) : null;
    if (u) lembrar(token, u);
    return u;
  }
  let atual = '';                           // token válido desta requisição (pode ter sido renovado agora)
  async function entrarCom(tokens) {
    guardar(tokens);
    atual = tokens.access_token;
    const u = await usuarioDoToken(tokens.access_token);
    if (!u) throw new HttpError(503, 'Não foi possível entrar. Tente de novo.');
    return u;
  }

  return {
    /** usuário logado (renova o token quando está para vencer), ou null */
    async sessao() {
      let token = cookies.get(JWT) || '';
      const refresh = cookies.get(REFRESH) || '';
      const exp = doToken(token)?.exp || 0;
      if (exp - Date.now() / 1000 < MARGEM_S) {
        if (!refresh) return null;
        const r = await chamar('/token', { metodo: 'POST', form: { grant_type: 'refresh_token', refresh_token: refresh } });
        if (r.erro) { if (r.erro.status === 400 || r.erro.status === 401) apagar(); return null; }
        guardar(r.dados);
        token = r.dados.access_token;
      }
      atual = token;
      return usuarioDoToken(token);
    },
    async login(email, senha) {
      const r = await chamar('/token', { metodo: 'POST', form: { grant_type: 'password', username: email, password: senha } });
      if (r.erro) {
        if (/not confirmed/.test(r.erro.msg)) throw new HttpError(403, 'Confirme seu e-mail pelo link que enviamos antes de entrar.');
        falhou(r.erro, new HttpError(401, 'E-mail ou senha incorretos.'));
      }
      return entrarCom(r.dados);
    },
    /** devolve { user, logado }: logado = false quando o e-mail precisa ser confirmado */
    async cadastro(email, senha, data) {
      const r = await chamar('/signup', { metodo: 'POST', corpo: { email, password: senha, data } });
      if (r.erro) {
        if (/already|registered|exists/.test(r.erro.msg)) throw new HttpError(409, 'Este e-mail já tem cadastro. Use "Entrar" ou "Esqueci minha senha".');
        if (r.erro.status === 403 || /not allowed|disabled/.test(r.erro.msg)) throw new HttpError(403, 'O cadastro está fechado: este consultório só aceita contas convidadas.');
        if (/password/.test(r.erro.msg)) throw new HttpError(400, 'A senha precisa ter pelo menos 8 caracteres.');
        falhou(r.erro, new HttpError(400, 'Não foi possível criar a conta. Confira os dados.'));
      }
      if (r.dados.access_token) return { user: await entrarCom(r.dados), logado: true };
      if (r.dados.confirmed_at) return { user: await this.login(email, senha), logado: true };
      return { user: paraUsuario(r.dados), logado: false };
    },
    /** link do e-mail: confirmar cadastro, aceitar convite (com senha) ou criar senha nova */
    async token(tipo, token, senha) {
      const expirado = new HttpError(400, 'Este link expirou ou já foi usado. Peça um novo.');
      const corpo = tipo === 'recuperacao' ? { type: 'recovery', token } : { type: 'signup', token, ...(tipo === 'convite' ? { password: senha } : {}) };
      const r = await chamar('/verify', { metodo: 'POST', corpo });
      if (r.erro) falhou(r.erro, expirado);
      if (!r.dados.access_token) throw expirado;
      if (tipo === 'recuperacao') {
        const p = await chamar('/user', { metodo: 'PUT', token: r.dados.access_token, corpo: { password: senha } });
        if (p.erro) falhou(p.erro, new HttpError(400, 'Não foi possível salvar a senha. Use pelo menos 8 caracteres.'));
      }
      return entrarCom(r.dados);
    },
    async recuperar(email) {
      const r = await chamar('/recover', { metodo: 'POST', corpo: { email } });
      if (r.erro && (r.erro.status === 429 || /rate limit/.test(r.erro.msg))) falhou(r.erro);
      // e-mail desconhecido responde igual, para não revelar quem tem cadastro
    },
    async trocarSenha(senha) {
      const u = await this.sessao();
      if (!u) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
      const r = await chamar('/user', { metodo: 'PUT', token: atual, corpo: { password: senha } });
      if (r.erro) falhou(r.erro, new HttpError(400, 'Não foi possível salvar a senha. Use pelo menos 8 caracteres.'));
    },
    async sair() {
      const token = cookies.get(JWT);
      if (token) { cache.delete(token); await chamar('/logout', { metodo: 'POST', token }).catch(() => {}); }
      apagar();
    }
  };
}
