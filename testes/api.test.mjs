/* Testes do servidor (/api e /receita) com banco Postgres em memória e login falso.
   Rode com:  npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarAPI } from '../server/api.mjs';
import { criarIdentidade } from '../server/identidade.mjs';
import { criarReceita } from '../server/receita.mjs';
import { identityFalso, navegador, blobsFalso, bancoFalso } from './simulados.mjs';

const ORIGEM = 'https://consultorio.test';
const PDF = (txt = 'teste') => new TextEncoder().encode(`%PDF-1.4\n% ${txt}\n%%EOF\n`);

async function montar({ identity = {}, externo, banco = {} } = {}) {
  const { pool, db } = await bancoFalso(banco);
  const idp = identityFalso(identity);
  const store = blobsFalso();
  const chamadas = [];
  const fetchExterno = async (url, init = {}) => { chamadas.push({ url, init }); return externo ? externo(url, init) : new Response('{}', { status: 200 }); };
  const api = criarAPI({ identidade: (req, ctx) => criarIdentidade({ req, cookies: ctx.cookies, buscar: idp.fetch }), pool, store: () => store, fetch: fetchExterno });
  const receita = criarReceita({ pool });
  return { api, receita, idp, store, db, chamadas };
}

function cliente(app) {
  const nav = navegador();
  async function req(caminho, { corpo, cru, tipo, origem = ORIGEM, metodo } = {}) {
    const headers = {};
    if (origem) headers.origin = origem;
    const init = { method: metodo || (corpo !== undefined || cru ? 'POST' : 'GET'), headers };
    if (corpo !== undefined) { init.body = JSON.stringify(corpo); headers['content-type'] = 'application/json'; }
    if (cru) { init.body = cru; headers['content-type'] = tipo || 'application/pdf'; }
    return app.api(new Request(ORIGEM + caminho, init), { cookies: nav.cookies });
  }
  const json = async (caminho, corpo, opcoes) => { const r = await req(caminho, { corpo, ...opcoes }); return { status: r.status, body: await r.json() }; };
  async function op(nome, args) {
    const r = await json('/api/db', { op: nome, args });
    if (r.status !== 200) throw Object.assign(new Error(r.body.message), { status: r.status });
    return r.body.data;
  }
  return { nav, req, json, op };
}

async function contaNova(app, email = 'ana@consultorio.test', nome = 'Ana Teste') {
  const c = cliente(app);
  const r = await c.json('/api/auth/cadastro', { email, senha: 'senha-segura-1', meta: { nome, crm: '12345', crm_uf: 'BA' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return c;
}

test('login: cadastro, sessão, senha errada, saída, renovação do token e proteção contra outro site', async () => {
  const app = await montar();
  const c = await contaNova(app);
  assert.equal((await c.json('/api/auth/sessao')).body.user.email, 'ana@consultorio.test');
  assert.ok(c.nav.jar.get('nf_jwt') && c.nav.jar.get('nf_refresh'), 'cookies de sessão gravados');

  const perfil = await c.op('perfil.get');
  assert.equal(perfil.nome, 'Ana Teste');
  assert.equal(perfil.crm, '12345');
  const salvo = await c.op('perfil.save', { perfil: { ...perfil, cidade: 'Salvador' } });
  assert.equal(salvo.cidade, 'Salvador');
  await assert.rejects(c.op('perfil.save', { perfil: { inventado: 1 } }), { status: 400 });

  // token vencido: renova pelo cookie nf_refresh sem pedir login
  const antes = `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 5 })).toString('base64url')}.x`;
  c.nav.jar.set('nf_jwt', antes);
  assert.equal((await c.op('perfil.get')).cidade, 'Salvador');
  assert.notEqual(c.nav.jar.get('nf_jwt'), antes);

  // outro site não consegue escrever com o cookie da médica
  assert.equal((await c.req('/api/db', { corpo: { op: 'perfil.get' }, origem: 'https://golpe.test' })).status, 403);
  assert.equal((await c.req('/api/db', { corpo: { op: 'perfil.get' }, origem: null })).status, 403);

  assert.equal((await c.json('/api/auth/sair', {})).status, 200);
  assert.equal((await c.json('/api/auth/sessao')).body.user, null);
  assert.equal((await c.json('/api/db', { op: 'perfil.get' })).status, 401);

  const errada = await c.json('/api/auth/entrar', { email: 'ana@consultorio.test', senha: 'outra-senha' });
  assert.equal(errada.status, 401);
  assert.equal(errada.body.message, 'E-mail ou senha incorretos.');
  assert.equal((await c.json('/api/auth/entrar', { email: 'ANA@consultorio.test', senha: 'senha-segura-1' })).status, 200);
  assert.equal((await c.op('perfil.get')).cidade, 'Salvador');
  assert.equal((await c.json('/api/auth/cadastro', { email: 'ana@consultorio.test', senha: 'senha-segura-1' })).status, 409);
});

test('cadastro fechado, convite, nova senha e link usado', async () => {
  const app = await montar({ identity: { fechado: true } });
  const c = cliente(app);
  const r = await c.json('/api/auth/cadastro', { email: 'x@consultorio.test', senha: 'senha-segura-1', meta: {} });
  assert.equal(r.status, 403);
  assert.match(r.body.message, /só aceita contas convidadas/);

  const convite = app.idp.convidar('medica@consultorio.test');
  assert.equal((await c.json('/api/auth/convite', { token: convite, senha: 'curta' })).status, 400);
  const aceito = await c.json('/api/auth/convite', { token: convite, senha: 'senha-da-medica-1' });
  assert.equal(aceito.status, 200, JSON.stringify(aceito.body));
  assert.equal((await c.op('perfil.get')).email, 'medica@consultorio.test');
  assert.equal((await c.json('/api/auth/convite', { token: convite, senha: 'senha-da-medica-1' })).body.message, 'Este link expirou ou já foi usado. Peça um novo.');

  const outro = cliente(app);
  assert.equal((await outro.json('/api/auth/recuperar', { email: 'medica@consultorio.test' })).status, 200);
  assert.equal((await outro.json('/api/auth/recuperar', { email: 'ninguem@consultorio.test' })).status, 200, 'não revela quem tem cadastro');
  const rec = app.idp.emails.find(e => e.tipo === 'recovery');
  assert.equal((await outro.json('/api/auth/nova-senha', { token: rec.token, senha: 'senha-nova-123' })).status, 200);
  assert.equal((await outro.json('/api/auth/sessao')).body.user.email, 'medica@consultorio.test');
  assert.equal((await outro.json('/api/auth/senha', { senha: 'mais-uma-senha-1' })).status, 200);
  const terceiro = cliente(app);
  assert.equal((await terceiro.json('/api/auth/entrar', { email: 'medica@consultorio.test', senha: 'mais-uma-senha-1' })).status, 200);
});

test('prontuário: pacientes, consultas finalizadas imutáveis, documentos com PDF e link temporário', async () => {
  const app = await montar();
  const a = await contaNova(app);
  const c1 = await a.op('clinicas.save', { clinica: { nome: 'Ágape' } });
  const c2 = await a.op('clinicas.save', { clinica: { nome: 'Abc Saúde', cidade: 'Salvador' } });
  assert.deepEqual((await a.op('clinicas.list')).map(x => x.nome), ['Abc Saúde', 'Ágape']);

  const pac = await a.op('pacientes.save', { paciente: { nome: 'Maria Souza Lima', cpf: '529.982.247-25', data_nascimento: '' }, clinicaIds: [c1.id, c2.id] });
  assert.equal(pac.data_nascimento, null);
  assert.equal(pac.paciente_clinicas.length, 2);
  const pac2 = await a.op('pacientes.save', { paciente: { id: pac.id, nome: 'Maria Souza Lima', telefone: '71999990000' }, clinicaIds: [c2.id] });
  assert.deepEqual(pac2.paciente_clinicas.map(x => x.clinica_id), [c2.id]);
  await a.op('pacientes.vincular', { pacienteId: pac.id, clinicaId: c1.id });
  await a.op('pacientes.vincular', { pacienteId: pac.id, clinicaId: c1.id });
  assert.equal((await a.op('pacientes.get', { id: pac.id })).paciente_clinicas.length, 2);

  const con = await a.op('consultas.save', { consulta: { paciente_id: pac.id, clinica_id: c1.id, data: '2026-12-10T13:00:00Z', tipo: 'Primeira consulta', area: 'Ginecológica', registro: { anotacoes: 'queixa' } } });
  const lista = await a.op('pacientes.list');
  assert.equal(lista.pacientes[0].id, pac.id);
  assert.equal(lista.consultas[0].id, con.id);
  assert.equal(lista.consultas[0].registro, undefined, 'a lista traz só o resumo da consulta');
  assert.equal((await a.op('consultas.list', { pacienteId: pac.id, desde: '2026-12-01' })).length, 1);
  assert.equal((await a.op('consultas.list', { desde: '2026-12-11' })).length, 0);

  const fin = await a.op('consultas.finalizar', { id: con.id });
  assert.equal(fin.status, 'finalizada');
  assert.ok(fin.finalizada_em);
  await assert.rejects(a.op('consultas.save', { consulta: { ...fin, registro: { anotacoes: 'mudou' } } }), /use um adendo/);
  await assert.rejects(a.op('consultas.remove', { id: con.id }), /não pode ser excluída/);
  assert.equal((await a.op('consultas.faturamento', { id: con.id, plano: 'Particular', servico: 'Consulta', valor: 450 })).valor, 450);
  const ad = await a.op('consultas.adendo', { id: con.id, texto: 'Resultado do exame normal.' });
  assert.equal(ad.adendos.length, 1);
  assert.equal(ad.adendos[0].texto, 'Resultado do exame normal.');

  // PDF guardado antes do registro do documento
  const docId = crypto.randomUUID();
  const up = await a.req(`/api/pdf?doc=${docId}&paciente=${pac.id}`, { cru: PDF('receita') });
  assert.equal(up.status, 200);
  assert.equal((await a.req(`/api/pdf?doc=${crypto.randomUUID()}&paciente=${pac.id}`, { cru: new TextEncoder().encode('não é pdf') })).status, 400);
  const doc = await a.op('documentos.inserir', { documento: { id: docId, paciente_id: pac.id, consulta_id: con.id, clinica_id: c1.id, tipo: 'receita', titulo: 'Receita', nome_arquivo: 'Maria_Lima_Receita_10-12-2026.pdf', dados: { itens: [] } }, comArquivo: true });
  assert.ok(doc.arquivo_path.endsWith(`/${pac.id}/${docId}.pdf`));
  await assert.rejects(a.op('documentos.inserir', { documento: { id: crypto.randomUUID(), paciente_id: pac.id, tipo: 'receita', titulo: 'x', nome_arquivo: 'x.pdf' }, comArquivo: true }), { status: 409 });
  const semArquivo = await a.op('documentos.inserir', { documento: { id: crypto.randomUUID(), paciente_id: pac.id, tipo: 'atestado', titulo: 'Atestado', nome_arquivo: 'a.pdf' }, comArquivo: false });
  assert.equal(semArquivo.arquivo_path, null);
  const docs = await a.op('documentos.list', { pacienteId: pac.id });
  assert.equal(docs.length, 2);
  assert.ok('assinatura' in docs[0] && !('dados' in docs[0]));

  const baixado = await a.req(`/api/pdf/${docId}`);
  assert.equal(baixado.status, 200);
  assert.equal(baixado.headers.get('content-type'), 'application/pdf');
  assert.match(new TextDecoder().decode(await baixado.arrayBuffer()), /receita/);

  // link temporário: abre sem login, deixa de valer quando o documento é anulado
  const url = await a.op('documentos.link', { id: docId, dias: 7 });
  assert.ok(url.startsWith(`${ORIGEM}/api/arquivo/`));
  const anonimo = cliente(app);
  const pelaLink = await anonimo.req(url.slice(ORIGEM.length));
  assert.equal(pelaLink.status, 200);
  assert.match(pelaLink.headers.get('content-disposition'), /attachment; filename="Maria_Lima_Receita_10-12-2026.pdf"/);
  assert.equal((await anonimo.req('/api/arquivo/' + 'x'.repeat(32))).status, 404);
  await assert.rejects(a.op('documentos.remove', { id: docId }), { status: 404 }, 'não existe operação de apagar documento');
  const anulado = await a.op('documentos.anular', { id: docId, motivo: 'erro de digitação' });
  assert.ok(anulado.anulado_em);
  await assert.rejects(a.op('documentos.anular', { id: docId, motivo: 'de novo' }), /não pode ser alterado/);
  assert.equal((await anonimo.req(url.slice(ORIGEM.length))).status, 404);

  await assert.rejects(a.op('clinicas.remove', { id: c1.id }), { status: 409 });
  const exp = await a.op('exportar');
  assert.equal(exp.pacientes.length, 1);
  assert.equal(exp.documentos.length, 2);
  assert.equal(exp.perfis.length, 1);
});

test('uma conta nunca alcança os dados de outra', async () => {
  const app = await montar();
  const a = await contaNova(app, 'ana@consultorio.test');
  const b = await contaNova(app, 'bia@outro.test', 'Bia');
  const cl = await a.op('clinicas.save', { clinica: { nome: 'Clínica A' } });
  const pac = await a.op('pacientes.save', { paciente: { nome: 'Paciente da Ana', cpf: '52998224725' }, clinicaIds: [cl.id] });
  const con = await a.op('consultas.save', { consulta: { paciente_id: pac.id, clinica_id: cl.id } });
  const docId = crypto.randomUUID();
  await a.req(`/api/pdf?doc=${docId}&paciente=${pac.id}`, { cru: PDF() });
  await a.op('documentos.inserir', { documento: { id: docId, paciente_id: pac.id, tipo: 'exames', titulo: 'Exames', nome_arquivo: 'e.pdf' }, comArquivo: true });
  const ac = await a.op('acompanhamentos.inserir', { acompanhamento: { paciente_id: pac.id, slug: 'pacienteda', plano: {}, info: {} } });

  assert.deepEqual(await b.op('clinicas.list'), []);
  assert.deepEqual((await b.op('pacientes.list')).pacientes, []);
  assert.equal(await b.op('pacientes.get', { id: pac.id }), null);
  assert.equal(await b.op('consultas.get', { id: con.id }), null);
  assert.equal(await b.op('documentos.get', { id: docId }), null);
  assert.deepEqual(await b.op('acompanhamentos.list'), []);
  assert.equal(await b.op('acompanhamentos.marcar', { id: ac.id, chave: '2026-12-20|x|08:00', feito: true }), null);

  await assert.rejects(b.op('pacientes.save', { paciente: { id: pac.id, nome: 'invadido' } }), { status: 404 });
  await assert.rejects(b.op('consultas.save', { consulta: { id: con.id, orientacoes: 'invadido' } }), { status: 404 });
  const clB = await b.op('clinicas.save', { clinica: { nome: 'Clínica B' } });
  await assert.rejects(b.op('consultas.save', { consulta: { paciente_id: pac.id, clinica_id: clB.id } }), /Paciente não encontrada/);
  const pacB = await b.op('pacientes.save', { paciente: { nome: 'Paciente da Bia' }, clinicaIds: [] });
  await assert.rejects(b.op('pacientes.save', { paciente: { id: pacB.id, nome: 'x' }, clinicaIds: [cl.id] }), /Clínica não encontrada/);
  await assert.rejects(b.op('acompanhamentos.salvar', { id: ac.id, campos: { recado: 'oi' } }), { status: 404 });
  await assert.rejects(b.op('documentos.anular', { id: docId, motivo: 'x' }), { status: 404 });
  assert.equal(await b.op('documentos.link', { id: docId }), '');
  assert.equal((await b.req(`/api/pdf/${docId}`)).status, 404);
  assert.equal((await b.req(`/api/pdf?doc=${crypto.randomUUID()}&paciente=${pac.id}`, { cru: PDF() })).status, 404);
  await b.op('clinicas.remove', { id: cl.id });
  await b.op('consultas.remove', { id: con.id });
  assert.equal((await a.op('clinicas.list')).length, 1, 'apagar pela outra conta não tem efeito');
  assert.ok(await a.op('consultas.get', { id: con.id }));
  const expB = await b.op('exportar');
  assert.equal(expB.pacientes.length, 1);
  assert.equal(expB.perfis[0].nome, 'Bia');
});

test('acompanhamento online: link único, página da paciente com PIN e marcações', async () => {
  const app = await montar();
  const a = await contaNova(app);
  const pac = await a.op('pacientes.save', { paciente: { nome: 'Mariana Silva Lopes', cpf: '529.982.247-25' } });
  const ac = await a.op('acompanhamentos.inserir', { acompanhamento: { paciente_id: pac.id, slug: 'marianasl', plano: { protocolo: 'x' }, info: { nome: 'Mariana' } } });
  assert.equal(ac.slug, 'marianasl');
  assert.deepEqual(await a.op('acompanhamentos.inserir', { acompanhamento: { paciente_id: pac.id, slug: 'outro' } }), { conflito: 'paciente' });
  const pac2 = await a.op('pacientes.save', { paciente: { nome: 'Mariana Souza Lima' } });
  assert.deepEqual(await a.op('acompanhamentos.inserir', { acompanhamento: { paciente_id: pac2.id, slug: 'marianasl' } }), { conflito: 'slug' });
  assert.deepEqual(await a.op('acompanhamentos.slugs', { base: 'marianas' }), ['marianasl']);
  await assert.rejects(a.op('acompanhamentos.salvar', { id: ac.id, campos: { slug: 'X' } }), /2 a 40 letras/);
  assert.equal((await a.op('acompanhamentos.salvar', { id: ac.id, campos: { recado: 'Bom dia!' } })).recado, 'Bom dia!');
  assert.equal((await a.op('acompanhamentos.daPaciente', { pacienteId: pac.id })).id, ac.id);

  const p = cliente(app);
  assert.equal((await p.json('/api/portal/entrar', { slug: 'marianasl', pin: '000000' })).body.erro, 'pin');
  const ent = await p.json('/api/portal/entrar', { slug: 'marianasl', pin: '529982' });
  assert.ok(ent.body.token);
  assert.equal(ent.body.dados.recado, 'Bom dia!');
  const marc = await p.json('/api/portal/marcar', { token: ent.body.token, chave: '2026-12-20|gonal|20:00', feito: true });
  assert.ok(marc.body.marcacoes['2026-12-20|gonal|20:00']);
  assert.ok((await p.json('/api/portal/nota', { token: ent.body.token, dia: '2026-12-20', texto: 'Tudo certo' })).body.notas['2026-12-20']);
  const daMedica = await a.op('acompanhamentos.marcar', { id: ac.id, chave: '2026-12-21|gonal|20:00', feito: true });
  assert.equal(daMedica['2026-12-21|gonal|20:00'].por, 'medica');
  assert.equal((await p.json('/api/portal/dados', { token: ent.body.token })).body.dados.marcacoes['2026-12-21|gonal|20:00'].por, 'medica');
  await a.op('acompanhamentos.salvar', { id: ac.id, campos: { ativo: false } });
  assert.equal((await p.json('/api/portal/dados', { token: ent.body.token })).body.erro, 'sessao', 'bloquear derruba a sessão da paciente');
  assert.equal((await p.json('/api/portal/apagar', {})).status, 404);
});

test('QR Code da receita assinada (padrão ITI) e página com código', async () => {
  const app = await montar();
  const a = await contaNova(app);
  const pac = await a.op('pacientes.save', { paciente: { nome: 'Paciente QR' } });
  const docId = crypto.randomUUID();
  await a.req(`/api/pdf?doc=${docId}&paciente=${pac.id}`, { cru: PDF('assinado') });
  await a.op('documentos.inserir', { documento: { id: docId, paciente_id: pac.id, tipo: 'receita', titulo: 'Receita', nome_arquivo: 'r.pdf', dados: { assinatura: { codigo: 'AB12CD' } } }, comArquivo: true });

  const iti = await app.receita(new Request(`${ORIGEM}/receita/${docId}?_format=application/validador-iti+json&_secretCode=AB12CD`));
  assert.equal(iti.status, 200);
  const j = await iti.json();
  assert.equal(j.version, '1.0.0');
  const link = j.prescription.signatureFiles[0].url;
  const anonimo = cliente(app);
  const pdf = await anonimo.req(link.slice(ORIGEM.length));
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-disposition'), /^inline/);
  assert.equal((await app.receita(new Request(`${ORIGEM}/receita/${docId}?_format=application/validador-iti+json&_secretCode=errado`))).status, 401);
  assert.equal((await app.receita(new Request(`${ORIGEM}/receita/${crypto.randomUUID()}?_format=application/validador-iti+json&_secretCode=AB12CD`))).status, 404);
  const pagina = await app.receita(new Request(`${ORIGEM}/receita/${docId}`));
  assert.equal(pagina.status, 200);
  assert.match(await pagina.text(), /Código do documento/);
  const redir = await app.receita(new Request(`${ORIGEM}/receita/${docId}?codigo=ab12cd`));
  assert.equal(redir.status, 302);
  assert.ok(redir.headers.get('location').startsWith(`${ORIGEM}/api/arquivo/`));
  await a.op('documentos.anular', { id: docId, motivo: 'troca' });
  assert.equal((await app.receita(new Request(`${ORIGEM}/receita/${docId}?_format=application/validador-iti+json&_secretCode=AB12CD`))).status, 404);
});

test('e-mail com os PDFs (Resend) e assinatura digital sem credenciais', async () => {
  const app = await montar({ externo: async () => new Response('{"id":"1"}', { status: 200 }) });
  const a = await contaNova(app);
  const pac = await a.op('pacientes.save', { paciente: { nome: 'Paciente Email' } });
  const docId = crypto.randomUUID();
  await a.req(`/api/pdf?doc=${docId}&paciente=${pac.id}`, { cru: PDF('anexo') });
  await a.op('documentos.inserir', { documento: { id: docId, paciente_id: pac.id, tipo: 'exames', titulo: 'Exames <b>', nome_arquivo: 'e.pdf' }, comArquivo: true });

  const sem = await a.json('/api/email', { documentos: [docId], para: 'p@exemplo.test' });
  assert.equal(sem.status, 503);
  process.env.RESEND_API_KEY = 're_teste'; process.env.EMAIL_REMETENTE = 'Consultório <c@exemplo.test>';
  try {
    assert.equal((await a.json('/api/email', { documentos: [docId], para: 'inválido' })).status, 400);
    const ok = await a.json('/api/email', { documentos: [docId], para: 'p@exemplo.test', mensagem: 'Olá' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const env = JSON.parse(app.chamadas.at(-1).init.body);
    assert.equal(app.chamadas.at(-1).url, 'https://api.resend.com/emails');
    assert.equal(env.attachments[0].filename, 'e.pdf');
    assert.match(Buffer.from(env.attachments[0].content, 'base64').toString(), /anexo/);
    assert.match(env.html, /Exames &lt;b&gt;/);
    assert.equal(env.reply_to, 'ana@consultorio.test');
    const reg = await app.db.query(`select canal, destino from public.envios`);
    assert.deepEqual(reg.rows, [{ canal: 'email', destino: 'p@exemplo.test' }]);
    const b = await contaNova(app, 'bia@outro.test', 'Bia');
    assert.equal((await b.json('/api/email', { documentos: [docId], para: 'p@exemplo.test' })).status, 404);
  } finally { delete process.env.RESEND_API_KEY; delete process.env.EMAIL_REMETENTE; }

  const st = await a.json('/api/assinatura', { acao: 'status' });
  assert.deepEqual(st.body, { provedores: { vidaas: false, teste: false }, sessao: null });
  const aut = await a.json('/api/assinatura', { acao: 'autorizar', provedor: 'vidaas', cpf: '52998224725' });
  assert.equal(aut.status, 503);
  const ass = await a.json('/api/assinatura', { acao: 'assinar', tipo: 'receita', pdf: '' });
  assert.equal(ass.status, 428);
  assert.equal(ass.body.precisaAutorizar, true);
});

test('busca de CID-10', async () => {
  const app = await montar({ banco: { cid: true } });
  const a = await contaNova(app);
  const porCodigo = await a.op('cid.buscar', { termo: 'N97.0' });
  assert.ok(porCodigo.length > 0 && porCodigo.every(x => x.codigo.startsWith('N97.0')), JSON.stringify(porCodigo.slice(0, 3)));
  const porTexto = await a.op('cid.buscar', { termo: 'infertilidade feminina' });
  assert.ok(porTexto.some(x => /infertilidade feminina/i.test(x.descricao)));
  assert.deepEqual(await a.op('cid.buscar', { termo: 'a' }), []);
  assert.ok((await a.op('cid.buscar', { termo: '%%%%' })).length === 0);
});

test('importação única do Supabase: contas, tabelas e PDFs', async () => {
  const U = crypto.randomUUID(), P = crypto.randomUUID(), C = crypto.randomUUID(), K = crypto.randomUUID(), D = crypto.randomUUID(), A = crypto.randomUUID();
  const t = '2026-11-01T12:00:00+00:00';
  const tabelas = {
    perfis: [{ id: U, nome: 'Ana Paula Vianna', tratamento: 'Dra.', crm: '999', crm_uf: 'BA', email: 'medica@consultorio.test', criado_em: t, atualizado_em: t }],
    clinicas: [{ id: C, owner_id: U, nome: 'Clínica Antiga', criado_em: t, atualizado_em: t }],
    pacientes: [{ id: P, owner_id: U, nome: 'Paciente Antiga', cpf: '52998224725', criado_em: t, atualizado_em: t }],
    paciente_clinicas: [{ paciente_id: P, clinica_id: C, owner_id: U }],
    consultas: [{ id: K, owner_id: U, paciente_id: P, clinica_id: C, data: t, status: 'finalizada', finalizada_em: t, registro: { anotacoes: 'antiga' }, adendos: [], criado_em: t, atualizado_em: t }],
    favoritos: [], modelos: [{ id: crypto.randomUUID(), owner_id: U, tipo: 'prescricao', nome: 'Modelo antigo', conteudo: {}, criado_em: t, atualizado_em: t }],
    documentos: [{ id: D, owner_id: U, paciente_id: P, consulta_id: K, clinica_id: C, tipo: 'receita', titulo: 'Receita antiga', nome_arquivo: 'antiga.pdf', emitido_em: t, dados: {}, arquivo_path: `${U}/${P}/${D}.pdf` }],
    envios: [{ id: crypto.randomUUID(), owner_id: U, paciente_id: P, canal: 'email', destino: 'p@x.test', documentos: [D], criado_em: t }],
    valores: [], acompanhamentos: [{ id: A, owner_id: U, paciente_id: P, slug: 'pacientea', criado_em: t, atualizado_em: t }],
    acompanhamento_sessoes: []
  };
  const externo = async (url, init) => {
    const u = new URL(url);
    assert.equal(init.headers.apikey, 'sb_secret_teste');
    if (u.pathname === '/auth/v1/admin/users') return Response.json({ users: [{ id: U, email: 'Medica@Consultorio.test', user_metadata: { nome: 'Ana Paula Vianna' } }] });
    if (u.pathname.startsWith('/rest/v1/')) {
      const [de] = init.headers.Range.split('-').map(Number);
      return Response.json(tabelas[u.pathname.slice(9)].slice(de, de + 1000));
    }
    if (u.pathname === `/storage/v1/object/documentos/${U}/${P}/${D}.pdf`) return new Response(PDF('do supabase'));
    return new Response('não', { status: 404 });
  };
  const app = await montar({ identity: { fechado: true }, externo });
  const m = cliente(app);
  // a médica aceita o convite antes da importação: a conta vazia dá lugar à antiga, com os mesmos ids
  assert.equal((await m.json('/api/auth/convite', { token: app.idp.convidar('medica@consultorio.test'), senha: 'senha-da-medica-1' })).status, 200);
  assert.equal((await m.json('/api/importar', {})).status, 404, 'sem as variáveis do Supabase a rota não existe');
  process.env.SUPABASE_URL = 'https://antigo.supabase.test'; process.env.SUPABASE_SECRET_KEY = 'sb_secret_teste';
  try {
    assert.equal((await cliente(app).json('/api/importar', {})).status, 401, 'precisa estar logada');
    const r = await m.json('/api/importar', {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.pacientes, 1);
    assert.equal(r.body.documentos, 1);
    assert.equal(JSON.stringify(r.body).includes('Paciente Antiga'), false, 'a resposta não traz dados de pacientes');
    assert.equal((await m.json('/api/importar', {})).status, 409, 'só roda com o banco vazio');

    assert.equal((await m.op('perfil.get')).nome, 'Ana Paula Vianna');
    const pacs = await m.op('pacientes.list');
    assert.equal(pacs.pacientes[0].id, P);
    assert.equal((await m.op('consultas.get', { id: K })).status, 'finalizada');
    assert.equal((await m.op('modelos.list')).length, 1);
    assert.equal((await m.req(`/api/pdf/${D}`)).status, 404, 'PDF ainda não copiado');
    const arq = await m.json('/api/importar?etapa=arquivos', {});
    assert.deepEqual(arq.body, { arquivos: 1, copiados: 1, ja_existiam: 0, falhas: 0 });
    assert.deepEqual((await m.json('/api/importar?etapa=arquivos', {})).body, { arquivos: 1, copiados: 0, ja_existiam: 1, falhas: 0 });
    const pdf = await m.req(`/api/pdf/${D}`);
    assert.equal(pdf.status, 200);
    assert.match(new TextDecoder().decode(await pdf.arrayBuffer()), /do supabase/);
    const conta = await app.db.query(`select id, identity_id from app.contas where email = 'medica@consultorio.test'`);
    assert.equal(conta.rows[0].id, U);
    assert.ok(conta.rows[0].identity_id);
    const p = cliente(app);
    assert.ok((await p.json('/api/portal/entrar', { slug: 'pacientea', pin: '529982' })).body.token, 'link da paciente continua valendo');
  } finally { delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SECRET_KEY; }
});

test('importação com as pacientes de outra conta passando para a conta da médica', async () => {
  const t = '2026-11-01T12:00:00+00:00', id = () => crypto.randomUUID();
  // como no Supabase de verdade: uma conta antiga (O) com pacientes atendidas pela médica, e a conta da médica (M)
  const O = id(), M = id(), CO = id(), CM = id(), PO = id(), PM = id(), KO = id(), KM = id(), DO = id(), AO = id();
  const perfil = (pid, nome) => ({ id: pid, nome, crm: '999', crm_uf: 'BA', criado_em: t, atualizado_em: t });
  const tabelas = {
    perfis: [perfil(O, 'Conta Antiga'), perfil(M, 'Ana Paula Vianna')],
    clinicas: [{ id: CO, owner_id: O, nome: 'Clínica da Conta Antiga', criado_em: t, atualizado_em: t },
               { id: CM, owner_id: M, nome: 'Clínica da Médica', criado_em: t, atualizado_em: t }],
    pacientes: [{ id: PO, owner_id: O, nome: 'Paciente da Conta Antiga', cpf: '52998224725', criado_em: t, atualizado_em: t },
                { id: PM, owner_id: M, nome: 'Paciente da Médica', criado_em: t, atualizado_em: t }],
    paciente_clinicas: [{ paciente_id: PO, clinica_id: CO, owner_id: O }, { paciente_id: PM, clinica_id: CM, owner_id: M }],
    consultas: [{ id: KO, owner_id: O, paciente_id: PO, clinica_id: CO, data: t, status: 'finalizada', finalizada_em: t, registro: { anotacoes: 'atendida' }, adendos: [], criado_em: t, atualizado_em: t },
                { id: KM, owner_id: M, paciente_id: PM, clinica_id: CM, data: t, status: 'rascunho', registro: {}, adendos: [], criado_em: t, atualizado_em: t }],
    favoritos: [],
    modelos: [{ id: id(), owner_id: O, tipo: 'prescricao', nome: 'Modelo da conta antiga', conteudo: {}, criado_em: t, atualizado_em: t },
              { id: id(), owner_id: M, tipo: 'prescricao', nome: 'Modelo da médica', conteudo: {}, criado_em: t, atualizado_em: t }],
    documentos: [{ id: DO, owner_id: O, paciente_id: PO, consulta_id: KO, clinica_id: CO, tipo: 'receita', titulo: 'Receita', nome_arquivo: 'r.pdf', emitido_em: t, dados: {}, arquivo_path: `${O}/${PO}/${DO}.pdf` }],
    envios: [{ id: id(), owner_id: O, paciente_id: PO, canal: 'email', destino: 'p@x.test', documentos: [DO], criado_em: t }],
    valores: [],
    acompanhamentos: [{ id: AO, owner_id: O, paciente_id: PO, consulta_id: KO, slug: 'pacienteo', criado_em: t, atualizado_em: t }],
    acompanhamento_sessoes: [{ token_hash: 'x'.repeat(64), acompanhamento_id: AO, criado_em: t, expira_em: '2027-01-01T00:00:00+00:00' }]
  };
  const externo = async (url, init) => {
    const u = new URL(url);
    if (u.pathname === '/auth/v1/admin/users') return Response.json({ users: [{ id: O, email: 'antiga@consultorio.test' }, { id: M, email: 'Medica@Consultorio.test' }] });
    if (u.pathname.startsWith('/rest/v1/')) return Response.json(tabelas[u.pathname.slice(9)].slice(Number(init.headers.Range.split('-')[0]), 1e9));
    if (u.pathname === `/storage/v1/object/documentos/${O}/${PO}/${DO}.pdf`) return new Response(PDF('receita da conta antiga'));
    return new Response('não', { status: 404 });
  };
  const app = await montar({ identity: { fechado: true }, externo });
  const quem = cliente(app);   // quem roda a importação (pode ser outra pessoa logada)
  assert.equal((await quem.json('/api/auth/convite', { token: app.idp.convidar('quem@consultorio.test'), senha: 'senha-de-quem-1' })).status, 200);
  process.env.SUPABASE_URL = 'https://antigo.supabase.test'; process.env.SUPABASE_SECRET_KEY = 'sb_secret_teste';
  try {
    assert.equal((await quem.json('/api/importar', { pacientesPara: 'ninguem@x.test' })).status, 400, 'e-mail que não existe no Supabase');
    const r = await quem.json('/api/importar', { pacientesPara: ' medica@CONSULTORIO.test ' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.passaram_para_a_conta, { clinicas: 1, pacientes: 1, paciente_clinicas: 1, consultas: 1, documentos: 1, envios: 1, acompanhamentos: 1 });
    assert.equal(/Paciente|Clínica/.test(JSON.stringify(r.body)), false, 'a resposta não traz dados');
    assert.deepEqual((await quem.json('/api/importar?etapa=arquivos', {})).body, { arquivos: 1, copiados: 1, ja_existiam: 0, falhas: 0 });

    // a médica aceita o convite depois da importação e encontra tudo na conta dela
    const m = cliente(app);
    assert.equal((await m.json('/api/auth/convite', { token: app.idp.convidar('medica@consultorio.test'), senha: 'senha-da-medica-1' })).status, 200);
    assert.equal((await m.op('perfil.get')).nome, 'Ana Paula Vianna');
    assert.deepEqual((await m.op('pacientes.list')).pacientes.map(p => p.id).sort(), [PO, PM].sort());
    assert.equal((await m.op('clinicas.list')).length, 2);
    assert.equal((await m.op('consultas.get', { id: KO })).status, 'finalizada', 'a consulta finalizada continua finalizada');
    assert.deepEqual((await m.op('modelos.list')).map(x => x.nome), ['Modelo da médica'], 'modelos da outra conta não vêm junto');
    const pdf = await m.req(`/api/pdf/${DO}`);
    assert.equal(pdf.status, 200);
    assert.match(new TextDecoder().decode(await pdf.arrayBuffer()), /receita da conta antiga/);
    assert.equal((await m.op('documentos.list', { pacienteId: PO })).length, 1);
    assert.ok((await cliente(app).json('/api/portal/entrar', { slug: 'pacienteo', pin: '529982' })).body.token, 'link da paciente continua valendo');

    // a conta antiga continua existindo, só sem as pacientes
    const o = cliente(app);
    assert.equal((await o.json('/api/auth/convite', { token: app.idp.convidar('antiga@consultorio.test'), senha: 'senha-da-antiga-1' })).status, 200);
    assert.equal((await o.op('pacientes.list')).pacientes.length, 0);
    assert.deepEqual((await o.op('modelos.list')).map(x => x.nome), ['Modelo da conta antiga']);
    assert.equal((await o.req(`/api/pdf/${DO}`)).status, 404, 'a conta antiga não alcança mais o PDF');
    assert.equal((await quem.op('pacientes.list')).pacientes.length, 0, 'quem importou não vê as pacientes');
  } finally { delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SECRET_KEY; }
});

test('assinatura digital com certificado de teste: PDF assinado, cadeia e metadados do ITI', async t => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, readFileSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const pkijs = await import('pkijs');
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  try { execFileSync('openssl', ['version']); } catch { t.skip('openssl não encontrado'); return; }
  const D = mkdtempSync(join(tmpdir(), 'assinatura-'));
  const ossl = (...a) => execFileSync('openssl', a, { stdio: ['ignore', 'ignore', 'ignore'] });
  ossl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${D}/ca.key`, '-out', `${D}/ca.pem`, '-days', '2', '-subj', '/C=BR/O=Teste/CN=AC Teste',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
  ossl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${D}/leaf.key`, '-out', `${D}/leaf.csr`, '-subj', '/C=BR/O=ICP-Brasil/CN=MEDICA TESTE:12345678909');
  writeFileSync(`${D}/ext.cnf`, 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,nonRepudiation\n');
  ossl('x509', '-req', '-in', `${D}/leaf.csr`, '-CA', `${D}/ca.pem`, '-CAkey', `${D}/ca.key`, '-CAcreateserial', '-out', `${D}/leaf.pem`, '-days', '2', '-extfile', `${D}/ext.cnf`);
  ossl('pkcs8', '-topk8', '-nocrypt', '-in', `${D}/leaf.key`, '-out', `${D}/leaf.pk8`);
  process.env.ASSINATURA_TESTE_CHAVE = readFileSync(`${D}/leaf.pk8`, 'utf8');
  process.env.ASSINATURA_TESTE_CERT = readFileSync(`${D}/leaf.pem`, 'utf8') + readFileSync(`${D}/ca.pem`, 'utf8');
  try {
    const app = await montar();
    const a = await contaNova(app);
    await a.op('perfil.save', { perfil: { tratamento: 'Dra.', especialidade: 'Ginecologia e Reprodução', cidade: 'Salvador/BA' } });
    assert.equal((await a.json('/api/assinatura', { acao: 'status' })).body.provedores.teste, true);
    assert.equal((await a.json('/api/assinatura', { acao: 'autorizar', provedor: 'teste' })).body.ativa, true);
    assert.equal((await a.json('/api/assinatura', { acao: 'status' })).body.sessao.provedor, 'teste');
    const d = await PDFDocument.create(); const pg = d.addPage();
    pg.drawText('Receita de teste', { x: 50, y: 700, font: await d.embedFont(StandardFonts.Helvetica), size: 20 });
    const r = await a.json('/api/assinatura', { acao: 'assinar', tipo: 'receita', pdf: Buffer.from(await d.save()).toString('base64') });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.assinante, { nome: 'MEDICA TESTE', cpf: '12345678909' });
    const pdf = Buffer.from(r.body.pdf, 'base64');
    writeFileSync(`${D}/assinado.pdf`, pdf);

    const txt = pdf.toString('latin1');
    const [, a0, b, c0, d2] = txt.match(/\/ByteRange \[ (\d+) (\d+) (\d+) (\d+) \]/).map(Number);
    assert.equal(a0, 0);
    assert.equal(c0 + d2, pdf.length, 'a assinatura cobre o arquivo inteiro');
    const cms = Buffer.from(txt.slice(b + 1, c0 - 1).replace(/(00)+$/, ''), 'hex');
    const assinado = Buffer.concat([pdf.subarray(0, b), pdf.subarray(c0, c0 + d2)]);
    const sd = new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(cms).content });
    const ca = pkijs.Certificate.fromBER(execFileSync('openssl', ['x509', '-in', `${D}/ca.pem`, '-outform', 'DER']));
    const ok = await sd.verify({ signer: 0, data: assinado.buffer.slice(assinado.byteOffset, assinado.byteOffset + assinado.byteLength), checkChain: true, trustedCerts: [ca] });
    assert.equal(ok, true, 'assinatura RSA íntegra e certificado emitido pela AC de teste');
    assert.match(txt, /\/TransformMethod \/DocMDP/);
    assert.match(txt, /\/SubFilter \/adbe\.pkcs7\.detached/);
    assert.match(txt, /\/2\.16\.76\.1\.12\.1\.1 /, 'OID do ITI de receita');
    assert.match(txt, /\/2\.16\.76\.1\.4\.2\.2\.1 \(12345\)/, 'CRM nos metadados');
    assert.equal((await a.json('/api/assinatura', { acao: 'assinar', tipo: 'orcamento', pdf: r.body.pdf })).status, 400);
    assert.equal((await a.json('/api/assinatura', { acao: 'encerrar' })).status, 200);
    assert.equal((await a.json('/api/assinatura', { acao: 'status' })).body.sessao, null);
  } finally { delete process.env.ASSINATURA_TESTE_CHAVE; delete process.env.ASSINATURA_TESTE_CERT; }
});
