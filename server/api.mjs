/* =====================================================================
   API do consultório (/api/*), no lugar do acesso direto ao Supabase.
     auth/*        login, cadastro, convite, senha (Netlify Identity, cookies HttpOnly)
     db            operações de dados (server/ops.mjs), sempre presas à conta logada
     pdf           guardar/baixar o PDF de um documento (Netlify Blobs)
     arquivo/<t>   link temporário de um PDF (sem login; o token é a chave)
     email         enviar documentos à paciente (Resend)
     assinatura    assinatura digital (server/assinatura.mjs)
     portal/<fn>   página da paciente (sem login; link + PIN, funções portal_* do banco)
     importar      cópia única dos dados do Supabase (server/importar.mjs)
   ===================================================================== */
import { OPS, PORTAL, HttpError, fail, uuid, sha256hex, caminhoPDF } from './ops.mjs';
import { assinatura } from './assinatura.mjs';
import { importar } from './importar.mjs';

const JSON_MAX = 5 * 1024 * 1024;   // as funções do Netlify aceitam até 6 MB por requisição
const PDF_MAX = 5.5 * 1024 * 1024;
const semCache = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const responder = (dados, status = 200) => Response.json(dados, { status, headers: semCache });

async function corpoJSON(req) {
  if (!String(req.headers.get('content-type') || '').startsWith('application/json')) fail(415, 'Envie JSON.');
  const bruto = await req.text();
  if (Buffer.byteLength(bruto) > JSON_MAX) fail(413, 'Dados grandes demais.');
  try { const v = JSON.parse(bruto || '{}'); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; return v; } catch { fail(400, 'JSON inválido.'); }
}
const texto = (v, max) => { if (typeof v !== 'string' || v.length > max) fail(400, 'Dados inválidos.'); return v; };
const emailValido = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const nomeArquivo = n => String(n || 'documento.pdf').replace(/[\r\n"\\]/g, '');
const disposicao = (nome, download) => `${download ? 'attachment' : 'inline'}; filename="${nomeArquivo(nome).replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nomeArquivo(nome))}`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function erroResposta(e) {
  if (e instanceof HttpError) return responder({ message: e.message }, e.status);
  // P0001 = raise exception dos gatilhos do banco (mensagem já em português)
  if (e.code === 'P0001') return responder({ message: e.message }, 400);
  if (e.code === '23505') return responder({ message: /slug/.test(`${e.constraint} ${e.message}`) ? 'Este link já é de outra paciente. Escolha outro.' : 'Este registro já existe.' }, 409);
  if (e.code === '23503' || e.code === '23001') {
    const onde = `${e.constraint} ${e.message} ${e.detail || ''}`;
    return responder({ message: /consultas/.test(onde) ? 'Esta paciente ou clínica tem consultas registradas e não pode ser excluída.'
      : /paciente_clinicas/.test(onde) ? 'Esta clínica tem pacientes vinculadas e não pode ser excluída.'
      : 'Há registros ligados a este item; ele não pode ser excluído.' }, 409);
  }
  if (e.code === '23514' && /slug/.test(`${e.constraint} ${e.message}`)) return responder({ message: 'Use de 2 a 40 letras ou números, começando por uma letra.' }, 400);
  if (['22P02', '22007', '22008', '22003', '23502', '23514'].includes(e.code)) {
    console.error('api dados', { code: e.code, table: e.table, column: e.column, constraint: e.constraint }); // sem os valores (dados de pacientes)
    return responder({ message: 'Dados inválidos. Confira os campos.' }, 400);
  }
  if (e.code === 'DB_NOT_CONFIGURED') return responder({ message: 'O banco do Netlify ainda não foi ativado para este site.' }, 503);
  console.error('api', { code: typeof e.code === 'string' ? e.code : 'INESPERADO', type: e.name || 'Error', msg: e.message });
  return responder({ message: 'O serviço está indisponível. Tente novamente em alguns instantes.' }, 503);
}

const usuarioPublico = u => u ? { id: u.id, email: u.email || '', user_metadata: u.userMetadata || {} } : null;

/* deps (injetáveis para os testes):
     identidade(req, context) → login (server/identidade.mjs)   pool() → pg.Pool
     store() → Netlify Blobs 'documentos'                         agora(), fetch */
export function criarAPI({ identidade, pool, store: abrirStore, agora = () => new Date().toISOString(), fetch: buscar = fetch }) {
  let store;
  // transação com a conta da requisição em app.user_id (lido por app.uid() no banco)
  async function tx(uid, fn) {
    const c = await pool().connect();
    try {
      await c.query('begin');
      if (uid) await c.query(`select set_config('app.user_id', $1, true)`, [uid]);
      const r = await fn(c);
      await c.query('commit');
      return r;
    } catch (e) { await c.query('rollback').catch(() => {}); throw e; }
    finally { c.release(); }
  }

  /* Conta do app para o usuário do Identity: pela ligação já feita, ou pelo e-mail (contas trazidas do
     Supabase), ou uma conta nova. O e-mail do Identity já foi confirmado (convite ou link de confirmação). */
  async function contaDe(u) {
    const email = String(u.email || '').toLowerCase();
    return tx(null, async c => {
      let r = (await c.query(`select id from app.contas where identity_id = $1`, [u.id])).rows[0];
      if (!r && email) r = (await c.query(`update app.contas set identity_id = $1 where email = $2 and identity_id is null returning id`, [u.id, email])).rows[0];
      if (!r) {
        const m = u.userMetadata || {};
        r = (await c.query(`insert into app.contas (id, email, identity_id, meta) values ($1, $2, $1, $3) on conflict do nothing returning id`,
          [u.id, email, JSON.stringify({ nome: m.nome || m.full_name || '', crm: m.crm || '', crm_uf: m.crm_uf || '' })])).rows[0];
      }
      if (!r) fail(403, 'Esta conta não está liberada neste consultório.');
      return r.id;
    });
  }

  async function lerPDF(arquivoPath) {
    const b = await store.get(arquivoPath, { type: 'arrayBuffer' });
    return b ? new Uint8Array(b) : null;
  }

  async function enviarEmail(c, corpo, uid) {
    const chave = process.env.RESEND_API_KEY, remetente = process.env.EMAIL_REMETENTE;
    if (!chave || !remetente) return [503, { erro: 'O envio por e-mail ainda não foi configurado no servidor (faltam RESEND_API_KEY e EMAIL_REMETENTE).' }];
    const ids = Array.isArray(corpo.documentos) ? corpo.documentos.slice(0, 10).map(uuid) : [];
    const para = String(corpo.para ?? '').trim();
    if (!ids.length) return [400, { erro: 'Nenhum documento escolhido.' }];
    if (!emailValido(para)) return [400, { erro: 'E-mail da paciente inválido.' }];
    const docs = (await c.query(`select id, paciente_id, titulo, nome_arquivo, arquivo_path, anulado_em from public.documentos where owner_id = app.uid() and id = any($1::uuid[])`, [ids])).rows;
    if (docs.length !== new Set(ids).size) return [404, { erro: 'Documento não encontrado.' }];
    if (docs.some(d => d.anulado_em)) return [400, { erro: 'Há documento anulado na seleção.' }];
    if (new Set(docs.map(d => d.paciente_id)).size !== 1) return [400, { erro: 'Os documentos precisam ser da mesma paciente.' }];
    const anexos = [];
    for (const d of docs) {
      if (!d.arquivo_path) return [409, { erro: `O PDF de “${d.titulo}” não está no armazenamento. Abra o documento e baixe para enviar manualmente.` }];
      const bytes = await lerPDF(d.arquivo_path);
      if (!bytes) return [500, { erro: `Não foi possível ler o PDF de “${d.titulo}”.` }];
      anexos.push({ filename: d.nome_arquivo, content: Buffer.from(bytes).toString('base64') });
    }
    const perfil = (await c.query(`select tratamento, nome, email from public.perfis where id = app.uid()`)).rows[0];
    const medica = [perfil?.tratamento, perfil?.nome].filter(Boolean).join(' ') || 'Consultório';
    const mensagem = String(corpo.mensagem ?? '').slice(0, 4000);
    const lista = docs.map(d => `<li>${esc(d.titulo)}</li>`).join('');
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#2A1B21;line-height:1.5">
    <p>${esc(mensagem).replace(/\n/g, '<br>')}</p>
    <p style="margin-top:16px">Documentos em anexo:</p><ul>${lista}</ul>
    <p style="margin-top:24px;color:#6A555D;font-size:13px">${esc(medica)}<br>Este e-mail contém informações de saúde e é destinado exclusivamente à paciente.</p></div>`;
    const r = await buscar('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: remetente, to: [para], subject: String(corpo.assunto ?? `Seus documentos — ${medica}`).slice(0, 200),
        html, text: `${mensagem}\n\nDocumentos em anexo:\n${docs.map(d => '- ' + d.titulo).join('\n')}\n\n${medica}`,
        reply_to: perfil?.email || undefined, attachments: anexos })
    });
    if (!r.ok) { console.error('Resend', r.status, (await r.text()).slice(0, 300)); return [502, { erro: 'O serviço de e-mail recusou o envio. Confira a configuração do remetente.' }]; }
    await c.query('savepoint envio');
    await c.query(`insert into public.envios (paciente_id, canal, destino, documentos) values ($1, 'email', $2, $3::uuid[])`, [docs[0].paciente_id, para, docs.map(d => d.id)])
      .then(() => c.query('release savepoint envio'), () => c.query('rollback to savepoint envio'));
    return [200, { ok: true }];
  }

  const comContaOuNulo = async u => { await contaDe(u); return responder({ user: usuarioPublico(u) }); };

  return async function handler(req, context = {}) {
    try {
      const url = new URL(req.url), caminho = url.pathname.replace(/^\/api\/?/, '');
      const origem = url.origin;
      if (!['GET', 'POST'].includes(req.method)) fail(405, 'Método indisponível.');
      // só aceita escrita vinda das páginas do próprio site
      if (req.method === 'POST' && req.headers.get('origin') !== origem) fail(403, 'Sessão expirada. Recarregue a página e tente de novo.');
      store = abrirStore();
      const identity = identidade(req, context);

      // ---------- sem login ----------
      if (caminho.startsWith('portal/') && req.method === 'POST') {
        const fn = Object.hasOwn(PORTAL, caminho.slice(7)) ? PORTAL[caminho.slice(7)] : null;
        if (!fn) fail(404, 'Operação indisponível.');
        const [nome, params] = fn(await corpoJSON(req));
        const r = await tx(null, c => c.query(`select public.${nome}(${params.map((_, i) => '$' + (i + 1)).join(', ')}) as r`, params));
        return responder(r.rows[0]?.r ?? {});
      }
      if (caminho.startsWith('arquivo/') && req.method === 'GET') {
        const token = caminho.slice(8);
        if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) fail(404, 'Link inválido.');
        const d = (await tx(null, c => c.query(`select d.arquivo_path, d.nome_arquivo, l.download from public.documento_links l
          join public.documentos d on d.id = l.documento_id where l.token_hash = $1 and l.expira_em > now() and d.anulado_em is null`, [sha256hex(token)]))).rows[0];
        if (!d) return new Response('Este link expirou ou não existe. Peça um novo à médica.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...semCache } });
        const bytes = await lerPDF(d.arquivo_path);
        if (!bytes) fail(404, 'Arquivo não encontrado.');
        return new Response(bytes, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': disposicao(d.nome_arquivo, d.download), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
      }

      if (caminho.startsWith('auth/') && req.method === 'POST' && caminho !== 'auth/senha') {
        const corpo = await corpoJSON(req), acao = caminho.slice(5);
        if (acao === 'sair') { await identity.sair(); return responder({ ok: true }); }
        const senhaNova = () => { const s = texto(corpo.senha, 256); if (s.length < 8) fail(400, 'A senha precisa ter pelo menos 8 caracteres.'); return s; };
        const comConta = async u => { await contaDe(u); return responder({ user: usuarioPublico(u) }); };
        if (acao === 'confirmar') return comConta(await identity.token('confirmar', texto(corpo.token, 2048)));
        if (acao === 'convite') return comConta(await identity.token('convite', texto(corpo.token, 2048), senhaNova()));
        if (acao === 'nova-senha') return comConta(await identity.token('recuperacao', texto(corpo.token, 2048), senhaNova()));
        if (['entrar', 'cadastro', 'recuperar'].includes(acao)) {
          const email = texto(corpo.email, 320).trim().toLowerCase();
          if (!emailValido(email)) fail(400, 'Informe um e-mail válido.');
          if (acao === 'recuperar') { await identity.recuperar(email); return responder({ ok: true }); }
          if (acao === 'entrar') return comConta(await identity.login(email, texto(corpo.senha, 256)));
          const meta = corpo.meta && typeof corpo.meta === 'object' ? corpo.meta : {};
          const r = await identity.cadastro(email, senhaNova(), { full_name: String(meta.nome || '').slice(0, 120), nome: String(meta.nome || '').slice(0, 120),
            crm: String(meta.crm || '').slice(0, 20), crm_uf: String(meta.crm_uf || '').slice(0, 2) });
          if (r.logado) await contaDe(r.user);
          return responder({ confirmar: !r.logado, user: r.logado ? usuarioPublico(r.user) : null });
        }
        fail(404, 'Operação indisponível.');
      }

      // ---------- com login ----------
      const u = await identity.sessao();
      if (caminho === 'auth/sessao' && req.method === 'GET') return u ? comContaOuNulo(u) : responder({ user: null });
      if (!u) fail(401, 'Sessão expirada. Entre novamente.');
      const uid = await contaDe(u);

      if (caminho === 'auth/senha' && req.method === 'POST') {
        const senha = texto((await corpoJSON(req)).senha, 256);
        if (senha.length < 8) fail(400, 'A senha precisa ter pelo menos 8 caracteres.');
        await identity.trocarSenha(senha);
        return responder({ ok: true });
      }
      if (caminho === 'importar' && req.method === 'POST') {
        const etapa = url.searchParams.get('etapa');
        const { pacientesPara } = etapa ? {} : await corpoJSON(req);
        return responder(await importar({ tx, store, buscar, etapa, pacientesPara }));
      }
      if (caminho === 'db' && req.method === 'POST') {
        const { op, args } = await corpoJSON(req);
        const fn = Object.hasOwn(OPS, op) ? OPS[op] : null;
        if (!fn) fail(404, 'Operação indisponível.');
        const ctx = { uid, store, origem, agora };
        return responder({ data: await tx(uid, c => fn(c, args && typeof args === 'object' ? args : {}, ctx)) ?? null });
      }
      if (caminho === 'pdf' && req.method === 'POST') {
        // guarda o PDF antes de registrar o documento (como era no Storage do Supabase)
        if (req.headers.get('content-type') !== 'application/pdf') fail(415, 'Envie um PDF.');
        if (Number(req.headers.get('content-length')) > PDF_MAX) fail(413, 'PDF grande demais.');
        const docId = uuid(url.searchParams.get('doc')), pacienteId = uuid(url.searchParams.get('paciente'));
        const bytes = new Uint8Array(await req.arrayBuffer());
        if (bytes.byteLength > PDF_MAX) fail(413, 'PDF grande demais.');
        if (!Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) fail(400, 'O arquivo precisa ser um PDF.');
        await tx(uid, async c => {
          if (!(await c.query(`select 1 from public.pacientes where id = $1 and owner_id = app.uid()`, [pacienteId])).rows[0]) fail(404, 'Paciente não encontrada.');
          if ((await c.query(`select 1 from public.documentos where id = $1`, [docId])).rows[0]) fail(409, 'Documento já emitido.');
        });
        const caminhoArq = caminhoPDF(uid, pacienteId, docId);
        await store.set(caminhoArq, bytes, { metadata: { contentType: 'application/pdf' } });
        return responder({ arquivo_path: caminhoArq });
      }
      if (caminho.startsWith('pdf/') && req.method === 'GET') {
        const d = (await tx(uid, c => c.query(`select arquivo_path, nome_arquivo from public.documentos where id = $1 and owner_id = app.uid()`, [uuid(caminho.slice(4))]))).rows[0];
        if (!d || !d.arquivo_path) fail(404, 'Arquivo não encontrado.');
        const bytes = await lerPDF(d.arquivo_path);
        if (!bytes) fail(404, 'Arquivo não encontrado.');
        return new Response(bytes, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': disposicao(d.nome_arquivo, true), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
      }
      if (caminho === 'email' && req.method === 'POST') {
        const corpo = await corpoJSON(req);
        const [status, r] = await tx(uid, c => enviarEmail(c, corpo, uid));
        return responder(r, status);
      }
      if (caminho === 'assinatura' && req.method === 'POST') {
        const corpo = await corpoJSON(req);
        const [status, r] = await tx(uid, c => assinatura(c, corpo));
        return responder(r, status);
      }
      fail(404, 'Operação indisponível.');
    } catch (e) { return erroResposta(e); }
  };
}
