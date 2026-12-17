/* =====================================================================
   Operações de dados do app (o que o navegador fazia direto no Supabase).
   Cada operação roda numa transação em que app.user_id = conta logada, e
   toda consulta filtra por owner_id = app.uid(): uma conta nunca alcança
   linhas de outra. As colunas graváveis de cada tabela estão listadas aqui;
   id, owner_id e datas automáticas nunca vêm do navegador.
   ===================================================================== */
import { createHash, randomBytes } from 'node:crypto';

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const fail = (status, message) => { throw new HttpError(status, message); };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuid = v => { if (typeof v !== 'string' || !UUID.test(v)) fail(400, 'Identificador inválido.'); return v.toLowerCase(); };
const uuidOuNulo = v => (v === null || v === undefined || v === '' ? null : uuid(v));
export const sha256hex = s => createHash('sha256').update(s).digest('hex');

const PROTEGIDOS = new Set(['id', 'owner_id', 'criado_em', 'atualizado_em', 'finalizada_em']);
export const COLUNAS = {
  perfis: ['nome', 'tratamento', 'especialidade', 'crm', 'crm_uf', 'rqe', 'telefone', 'email', 'cidade', 'pdf_tamanho', 'pdf_marca_dagua',
    'modelos_iniciados', 'assinatura_provedor', 'assinatura_cpf', 'assinatura_duracao', 'sugestoes_versao'],
  clinicas: ['nome', 'endereco', 'bairro', 'cidade', 'uf', 'cep', 'telefone', 'email', 'ativa'],
  pacientes: ['nome', 'nome_social', 'data_nascimento', 'sexo', 'cpf', 'telefone', 'email', 'endereco', 'cidade', 'uf', 'convenio',
    'carteirinha', 'profissao', 'alergias', 'antecedentes', 'medicacoes_uso', 'observacoes'],
  consultas: ['paciente_id', 'clinica_id', 'data', 'tipo', 'status', 'registro', 'prescricao', 'exames', 'orientacoes', 'adendos',
    'area', 'plano', 'servico', 'valor'],
  favoritos: ['nome', 'apresentacao', 'via', 'quantidade', 'posologia', 'antimicrobiano', 'controlado'],
  valores: ['clinica_id', 'servico', 'plano', 'valor'],
  modelos: ['tipo', 'nome', 'conteudo'],
  documentos: ['paciente_id', 'consulta_id', 'clinica_id', 'tipo', 'titulo', 'nome_arquivo', 'emitido_em', 'dados', 'resumo', 'paginas'],
  envios: ['paciente_id', 'canal', 'destino', 'documentos'],
  acompanhamentos: ['paciente_id', 'consulta_id', 'slug', 'ativo', 'plano', 'info', 'recado']
};
const CAMPOS_ACOMP = ['id', 'paciente_id', 'consulta_id', 'slug', 'ativo', 'plano', 'info', 'recado', 'marcacoes', 'notas',
  'paciente_viu_em', 'paciente_mudou_em', 'criado_em', 'atualizado_em'];
const CAMPOS_DOC_LISTA = ['id', 'paciente_id', 'consulta_id', 'clinica_id', 'tipo', 'titulo', 'nome_arquivo', 'emitido_em', 'resumo',
  'arquivo_path', 'paginas', 'anulado_em', 'motivo_anulacao'];

const objeto = v => { if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, 'Dados inválidos.'); return v; };
function campos(tabela, obj, { permitir = [] } = {}) {
  objeto(obj);
  const ok = COLUNAS[tabela], out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (permitir.includes(k)) { out[k] = v; continue; }
    if (PROTEGIDOS.has(k)) continue;
    if (!ok.includes(k)) fail(400, `Campo desconhecido: ${k}.`);
    out[k] = v;
  }
  return out;
}
const lista = cols => cols.map(c => `"${c}"`).join(', ');
const so = (row, cols) => row && Object.fromEntries(cols.filter(c => c in row).map(c => [c, row[c]]));

// ordem alfabética como no Supabase (en_US): sem diferenciar acento e maiúscula
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
const porTexto = campo => (a, b) => collator.compare(String(a[campo] ?? ''), String(b[campo] ?? ''));

async function linhas(c, sql, params = []) { return (await c.query(sql, params)).rows.map(r => r.r); }
async function linha(c, sql, params = []) { return (await c.query(sql, params)).rows[0]?.r ?? null; }

async function inserir(c, tabela, dados) {
  const cols = Object.keys(dados);
  if (!cols.length) return linha(c, `insert into public.${tabela} default values returning to_jsonb(${tabela}.*) as r`);
  return linha(c, `insert into public.${tabela} (${lista(cols)}) select ${lista(cols)} from jsonb_populate_record(null::public.${tabela}, $1::jsonb)
    returning to_jsonb(${tabela}.*) as r`, [JSON.stringify(dados)]);
}
async function atualizar(c, tabela, id, dados) {
  const cols = Object.keys(dados);
  if (!cols.length) return linha(c, `select to_jsonb(t) as r from public.${tabela} t where t.id = $1 and t.owner_id = app.uid()`, [id]);
  const r = await linha(c, `update public.${tabela} t set (${lista(cols)}) = row(${cols.map(x => `n."${x}"`).join(', ')})
    from jsonb_populate_record(null::public.${tabela}, $1::jsonb) n
    where t.id = $2 and t.owner_id = app.uid() returning to_jsonb(t.*) as r`, [JSON.stringify(dados), id]);
  if (!r) fail(404, 'Registro não encontrado.');
  return r;
}
const remover = (c, tabela, id) => c.query(`delete from public.${tabela} where id = $1 and owner_id = app.uid()`, [uuid(id)]).then(() => null);
const listar = (c, tabela, ordem) => linhas(c, `select to_jsonb(t) as r from public.${tabela} t where t.owner_id = app.uid()`).then(l => l.sort(porTexto(ordem)));
const salvar = (c, tabela, obj) => {
  objeto(obj);
  return obj.id ? atualizar(c, tabela, uuid(obj.id), campos(tabela, obj)) : inserir(c, tabela, campos(tabela, obj));
};

// ---------------- pacientes ----------------
const SQL_PACIENTE = `select to_jsonb(p) || jsonb_build_object('paciente_clinicas', coalesce((select jsonb_agg(jsonb_build_object('clinica_id', pc.clinica_id))
  from public.paciente_clinicas pc where pc.paciente_id = p.id and pc.owner_id = app.uid()), '[]'::jsonb)) as r
  from public.pacientes p where p.owner_id = app.uid()`;
const pacienteGet = (c, id) => linha(c, SQL_PACIENTE + ' and p.id = $1', [uuid(id)]);

// ---------------- acompanhamentos ----------------
const SQL_ACOMP = `select jsonb_build_object(${CAMPOS_ACOMP.map(x => `'${x}', a."${x}"`).join(', ')}) as r from public.acompanhamentos a where a.owner_id = app.uid()`;

// ---------------- documentos (PDF no Netlify Blobs, chave = arquivo_path) ----------------
export const caminhoPDF = (uid, pacienteId, docId) => `${uid}/${pacienteId}/${docId}.pdf`;

export async function criarLink(c, docId, { segundos, download = true, origem }) {
  const doc = await linha(c, `select to_jsonb(d) as r from public.documentos d where d.id = $1 and d.owner_id = app.uid()`, [uuid(docId)]);
  if (!doc || !doc.arquivo_path) return '';
  const token = randomBytes(24).toString('base64url');
  await c.query(`insert into public.documento_links (token_hash, documento_id, download, expira_em) values ($1, $2, $3, now() + make_interval(secs => $4))`,
    [sha256hex(token), doc.id, !!download, Math.max(60, Math.min(Number(segundos) || 600, 30 * 86400))]);
  return `${origem}/api/arquivo/${token}`;
}

/* As operações que o navegador pode pedir. ctx = { uid, store, origem, agora } */
export const OPS = {
  'perfil.get': async (c, _a, ctx) => (await linha(c, `select to_jsonb(p) as r from public.perfis p where p.id = app.uid()`)) || { id: ctx.uid },
  'perfil.save': async (c, { perfil }) => {
    const d = campos('perfis', perfil), cols = Object.keys(d);
    if (!cols.length) return linha(c, `select to_jsonb(p) as r from public.perfis p where p.id = app.uid()`);
    return linha(c, `insert into public.perfis (id, ${lista(cols)}) select app.uid(), ${lista(cols)} from jsonb_populate_record(null::public.perfis, $1::jsonb)
      on conflict (id) do update set (${lista(cols)}) = row(${cols.map(x => `excluded."${x}"`).join(', ')}) returning to_jsonb(perfis.*) as r`, [JSON.stringify(d)]);
  },

  'clinicas.list': c => listar(c, 'clinicas', 'nome'),
  'clinicas.save': (c, { clinica }) => salvar(c, 'clinicas', clinica),
  'clinicas.remove': (c, { id }) => remover(c, 'clinicas', id),

  'pacientes.list': async c => ({
    pacientes: (await linhas(c, SQL_PACIENTE)).sort(porTexto('nome')),
    consultas: await linhas(c, `select jsonb_build_object('id', id, 'paciente_id', paciente_id, 'data', data, 'tipo', tipo, 'area', area, 'status', status) as r
      from public.consultas where owner_id = app.uid() order by data desc limit 10000`)
  }),
  'pacientes.get': (c, { id }) => pacienteGet(c, id),
  'pacientes.save': async (c, { paciente, clinicaIds }) => {
    const p = { ...objeto(paciente) };
    if (p.data_nascimento === '') p.data_nascimento = null;
    const salvo = await salvar(c, 'pacientes', p);
    if (Array.isArray(clinicaIds)) {
      const novas = [...new Set(clinicaIds.map(uuid))];
      const atuais = (await c.query(`select clinica_id from public.paciente_clinicas where paciente_id = $1 and owner_id = app.uid()`, [salvo.id])).rows.map(r => r.clinica_id);
      for (const cl of novas.filter(x => !atuais.includes(x))) await c.query(`insert into public.paciente_clinicas (paciente_id, clinica_id) values ($1, $2)`, [salvo.id, cl]);
      const sair = atuais.filter(x => !novas.includes(x));
      if (sair.length) await c.query(`delete from public.paciente_clinicas where paciente_id = $1 and owner_id = app.uid() and clinica_id = any($2::uuid[])`, [salvo.id, sair]);
    }
    return pacienteGet(c, salvo.id);
  },
  'pacientes.vincular': (c, { pacienteId, clinicaId }) =>
    c.query(`insert into public.paciente_clinicas (paciente_id, clinica_id) values ($1, $2) on conflict (paciente_id, clinica_id) do nothing`, [uuid(pacienteId), uuid(clinicaId)]).then(() => null),

  'consultas.list': (c, { pacienteId, limite, desde } = {}) => {
    const p = [], w = ['owner_id = app.uid()'];
    if (pacienteId) { p.push(uuid(pacienteId)); w.push(`paciente_id = $${p.length}`); }
    if (desde) { if (Number.isNaN(Date.parse(desde))) fail(400, 'Data inválida.'); p.push(desde); w.push(`data >= $${p.length}::timestamptz`); }
    let sql = `select to_jsonb(t) as r from public.consultas t where ${w.join(' and ')} order by data desc`;
    if (limite) { p.push(Math.max(1, Math.min(Number(limite) || 1, 10000))); sql += ` limit $${p.length}`; }
    return linhas(c, sql, p);
  },
  'consultas.get': (c, { id }) => linha(c, `select to_jsonb(t) as r from public.consultas t where t.id = $1 and t.owner_id = app.uid()`, [uuid(id)]),
  'consultas.save': (c, { consulta }) => salvar(c, 'consultas', consulta),
  'consultas.finalizar': (c, { id }) => atualizar(c, 'consultas', uuid(id), { status: 'finalizada' }),
  // plano, serviço e valor podem ser corrigidos mesmo depois de finalizada (não fazem parte do prontuário)
  'consultas.faturamento': (c, { id, plano, servico, valor }) => atualizar(c, 'consultas', uuid(id), campos('consultas', { plano, servico, valor })),
  'consultas.adendo': async (c, { id, texto }, ctx) => {
    if (typeof texto !== 'string' || !texto.trim() || texto.length > 20000) fail(400, 'Escreva o adendo.');
    const r = await linha(c, `update public.consultas t set adendos = t.adendos || jsonb_build_array(jsonb_build_object('em', $2::text, 'texto', $3::text))
      where t.id = $1 and t.owner_id = app.uid() returning to_jsonb(t.*) as r`, [uuid(id), ctx.agora(), texto]);
    if (!r) fail(404, 'Consulta não encontrada.');
    return r;
  },
  'consultas.remove': (c, { id }) => remover(c, 'consultas', id),

  'favoritos.list': c => listar(c, 'favoritos', 'nome'),
  'favoritos.save': (c, { favorito }) => salvar(c, 'favoritos', favorito),
  'favoritos.remove': (c, { id }) => remover(c, 'favoritos', id),

  'valores.list': c => listar(c, 'valores', 'servico'),
  'valores.save': (c, { valor }) => salvar(c, 'valores', valor),
  'valores.remove': (c, { id }) => remover(c, 'valores', id),

  'modelos.list': c => listar(c, 'modelos', 'nome'),
  'modelos.save': (c, { modelo }) => salvar(c, 'modelos', modelo),
  'modelos.saveMany': async (c, { lista: l }) => {
    if (!Array.isArray(l) || l.length > 500) fail(400, 'Lista inválida.');
    const out = [];
    for (const m of l) out.push(await inserir(c, 'modelos', campos('modelos', m)));
    return out;
  },
  'modelos.remove': (c, { id }) => remover(c, 'modelos', id),

  'documentos.list': (c, { pacienteId, consultaId } = {}) => {
    const p = [], w = ['owner_id = app.uid()'];
    if (pacienteId) { p.push(uuid(pacienteId)); w.push(`paciente_id = $${p.length}`); }
    if (consultaId) { p.push(uuid(consultaId)); w.push(`consulta_id = $${p.length}`); }
    return linhas(c, `select jsonb_build_object(${CAMPOS_DOC_LISTA.map(x => `'${x}', d."${x}"`).join(', ')}, 'assinatura', d.dados->'assinatura') as r
      from public.documentos d where ${w.join(' and ')} order by emitido_em desc`, p);
  },
  'documentos.get': (c, { id }) => linha(c, `select to_jsonb(d) as r from public.documentos d where d.id = $1 and d.owner_id = app.uid()`, [uuid(id)]),
  'documentos.inserir': async (c, { documento, comArquivo }, ctx) => {
    const d = campos('documentos', documento, { permitir: ['id'] });
    d.id = d.id ? uuid(d.id) : undefined;
    if (!d.id) fail(400, 'Documento sem identificador.');
    d.paciente_id = uuid(d.paciente_id);
    d.consulta_id = uuidOuNulo(d.consulta_id); d.clinica_id = uuidOuNulo(d.clinica_id);
    if (comArquivo) {
      const caminho = caminhoPDF(ctx.uid, d.paciente_id, d.id);
      if (!(await ctx.store.getMetadata(caminho))) fail(409, 'O PDF não chegou ao servidor. Tente de novo.');
      d.arquivo_path = caminho;
    }
    return inserir(c, 'documentos', d);
  },
  'documentos.anular': (c, { id, motivo }, ctx) => atualizar(c, 'documentos', uuid(id), { anulado_em: ctx.agora(), motivo_anulacao: String(motivo || '').slice(0, 2000) }),
  'documentos.link': (c, { id, dias = 7 }, ctx) => criarLink(c, id, { segundos: Number(dias) * 86400, download: true, origem: ctx.origem }),

  'envios.registrar': (c, { envio }) => inserir(c, 'envios', campos('envios', envio)).then(() => null),

  'cid.buscar': (c, { termo }) => {
    const t = String(termo || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[\\%_]/g, '').slice(0, 80);
    if (t.length < 2) return [];
    const padrao = /^[a-z]\d/.test(t) ? t.replace('.', '') + '%' : '%' + t.split(/\s+/).join('%') + '%';
    return linhas(c, `select jsonb_build_object('codigo', codigo, 'descricao', descricao) as r from public.cid10 where busca ilike $1 order by codigo limit 25`, [padrao]);
  },

  'acompanhamentos.list': c => linhas(c, SQL_ACOMP + ' order by a.atualizado_em desc'),
  'acompanhamentos.daPaciente': (c, { pacienteId }) => linha(c, SQL_ACOMP + ' and a.paciente_id = $1', [uuid(pacienteId)]),
  'acompanhamentos.slugs': async (c, { base }) =>
    (await c.query(`select slug from public.acompanhamentos where owner_id = app.uid() and slug like $1`, [String(base || '').replace(/[^a-z0-9-]/g, '') + '%'])).rows.map(r => r.slug),
  // devolve { conflito: 'paciente' | 'slug' } em vez de erro, para o app tentar o próximo link
  'acompanhamentos.inserir': async (c, { acompanhamento }) => {
    const d = campos('acompanhamentos', acompanhamento);
    await c.query('savepoint acomp');
    try {
      const r = await inserir(c, 'acompanhamentos', d);
      await c.query('release savepoint acomp');
      return so(r, CAMPOS_ACOMP);
    } catch (e) {
      await c.query('rollback to savepoint acomp');
      if (e.code !== '23505') throw e;
      return { conflito: /paciente_id/.test(`${e.constraint || ''} ${e.message} ${e.detail || ''}`) ? 'paciente' : 'slug' };
    }
  },
  'acompanhamentos.salvar': async (c, { id, campos: cs }) => so(await atualizar(c, 'acompanhamentos', uuid(id), campos('acompanhamentos', cs)), CAMPOS_ACOMP),
  'acompanhamentos.marcar': async (c, { id, chave, feito }) =>
    (await c.query(`select public.acompanhamento_marcar($1, $2, $3) as r`, [uuid(id), String(chave || ''), !!feito])).rows[0]?.r ?? null,

  'exportar': async (c, _a, ctx) => {
    const t = async nome => linhas(c, `select to_jsonb(t) as r from public.${nome} t where t.owner_id = app.uid()`);
    return {
      exportado_em: ctx.agora(),
      perfis: await linhas(c, `select to_jsonb(p) as r from public.perfis p where p.id = app.uid()`),
      clinicas: await t('clinicas'), pacientes: await t('pacientes'), paciente_clinicas: await t('paciente_clinicas'),
      consultas: await t('consultas'), favoritos: await t('favoritos'), modelos: await t('modelos'), documentos: await t('documentos'),
      valores: await t('valores'), acompanhamentos: await t('acompanhamentos')
    };
  }
};

// Página da paciente: sem login, só pelas funções portal_* do banco.
export const PORTAL = {
  entrar: ({ slug, pin }) => ['portal_entrar', [String(slug ?? '').slice(0, 80), String(pin ?? '').slice(0, 40)]],
  dados: ({ token }) => ['portal_dados', [String(token ?? '').slice(0, 200)]],
  marcar: ({ token, chave, feito }) => ['portal_marcar', [String(token ?? '').slice(0, 200), String(chave ?? '').slice(0, 120), !!feito]],
  nota: ({ token, dia, texto }) => ['portal_nota', [String(token ?? '').slice(0, 200), String(dia ?? '').slice(0, 20), String(texto ?? '').slice(0, 2000)]],
  sair: ({ token }) => ['portal_sair', [String(token ?? '').slice(0, 200)]]
};
