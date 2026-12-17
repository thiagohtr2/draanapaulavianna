/* =====================================================================
   Camada de dados: servidor (/api no Netlify, produção) ou navegador (demonstração).
   As duas implementações expõem a mesma interface: window.DB
   ===================================================================== */
(function () {
  'use strict';
  const cfg = window.APP_CONFIG || {};
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const agora = () => new Date().toISOString();

  /* ---------------- Servidor (funções /api do Netlify) ---------------- */
  function apiDB() {
    const BASE = '/api';
    let aoMudar = () => {};
    // links dos e-mails do login (Netlify Identity): #confirmation_token=…, #recovery_token=…, #invite_token=…
    let pendente = (() => {
      const m = location.hash.match(/(confirmation|recovery|invite)_token=([^&]+)/);
      if (!m) return null;
      history.replaceState(null, '', location.pathname + location.search);
      return { tipo: m[1], token: decodeURIComponent(m[2]) };
    })();
    let avisou = false;

    async function chamar(caminho, corpo, { semSessao = false } = {}) {
      let r;
      try {
        r = await fetch(BASE + caminho, corpo === undefined ? { credentials: 'same-origin' }
          : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
      } catch (e) { throw new Error('Sem conexão com o servidor. Verifique a internet e tente de novo.'); }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (r.status === 401 && !semSessao) setTimeout(() => aoMudar('SIGNED_OUT', null), 0);
        const e = new Error(j.message || j.erro || 'O serviço está indisponível. Tente novamente em alguns instantes.');
        e.status = r.status;
        if (j.precisaAutorizar) e.precisaAutorizar = true;
        throw e;
      }
      return j;
    }
    const db = (op, args) => chamar('/db', { op, args }).then(r => r.data);
    const livre = { semSessao: true };

    const auth = {
      async session() {
        let user = null;
        try {
          if (pendente && pendente.tipo === 'confirmation') {
            const t = pendente.token; pendente = null;
            user = (await chamar('/auth/confirmar', { token: t }, livre)).user;
          }
          if (!user) user = (await chamar('/auth/sessao', undefined, livre)).user;
        } catch (e) { console.warn('sessão', e); }
        // link de nova senha ou de convite: pede a senha assim que a tela abrir
        if (pendente && !avisou) { avisou = true; setTimeout(() => aoMudar('PASSWORD_RECOVERY', user), 0); }
        return user || null;
      },
      async signIn(email, senha) { return (await chamar('/auth/entrar', { email, senha }, livre)).user; },
      async signUp(email, senha, meta) { const r = await chamar('/auth/cadastro', { email, senha, meta }, livre); return { confirmar: !!r.confirmar }; },
      async signOut() { await chamar('/auth/sair', {}, livre).catch(() => {}); },
      async reset(email) { await chamar('/auth/recuperar', { email }, livre); },
      async novaSenha(senha) {
        if (pendente) {
          await chamar(pendente.tipo === 'invite' ? '/auth/convite' : '/auth/nova-senha', { token: pendente.token, senha }, livre);
          pendente = null;
          setTimeout(() => location.reload(), 900); // já entra com a senha nova
          return;
        }
        await chamar('/auth/senha', { senha });
      },
      onChange(cb) { aoMudar = cb; }
    };

    const perfil = { get: () => db('perfil.get'), save: p => db('perfil.save', { perfil: p }) };
    const crud = (nome, chave) => ({
      list: () => db(`${nome}.list`),
      save: o => db(`${nome}.save`, { [chave]: o }),
      async remove(id) { await db(`${nome}.remove`, { id }); }
    });
    const clinicas = crud('clinicas', 'clinica');

    const comClinicas = p => p && ({ ...p, clinicas: (p.paciente_clinicas || []).map(x => x.clinica_id) });
    const pacientes = {
      async list() {
        const { pacientes: ps, consultas: cs } = await db('pacientes.list');
        const por = {}; cs.forEach(c => { (por[c.paciente_id] = por[c.paciente_id] || []).push(c); });
        return ps.map(p => ({ ...comClinicas(p), consultas: por[p.id] || [], ultima: (por[p.id] || [])[0] ? por[p.id][0].data : null }));
      },
      async get(id) { return comClinicas(await db('pacientes.get', { id })); },
      async save(p, clinicaIds) {
        const { clinicas: _c, paciente_clinicas: _pc, ultima: _u, consultas: _cs, hist: _h, areaUltima: _a, ...rest } = p;
        return comClinicas(await db('pacientes.save', { paciente: rest, clinicaIds: clinicaIds || null }));
      },
      async vincular(pacienteId, clinicaId) { await db('pacientes.vincular', { pacienteId, clinicaId }); }
    };

    const consultas = {
      list: (o = {}) => db('consultas.list', o),
      get: id => db('consultas.get', { id }),
      save: c => db('consultas.save', { consulta: c }),
      finalizar: id => db('consultas.finalizar', { id }),
      // plano, serviço e valor podem ser corrigidos mesmo depois de finalizada (não fazem parte do prontuário)
      faturamento: (id, { plano, servico, valor }) => db('consultas.faturamento', { id, plano, servico, valor }),
      adendo: (id, texto) => db('consultas.adendo', { id, texto }),
      async remove(id) { await db('consultas.remove', { id }); }
    };

    const favoritos = crud('favoritos', 'favorito');
    const valores = crud('valores', 'valor');
    const modelos = { ...crud('modelos', 'modelo'), saveMany: lista => db('modelos.saveMany', { lista }) };

    const documentos = {
      list: (o = {}) => db('documentos.list', o),
      get: id => db('documentos.get', { id }),
      async salvar(doc, blob) {
        const id = doc.id || uuid();
        let comArquivo = false;
        if (blob) {
          try {
            const r = await fetch(`${BASE}/pdf?doc=${encodeURIComponent(id)}&paciente=${encodeURIComponent(doc.paciente_id)}`,
              { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/pdf' }, body: blob });
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || `HTTP ${r.status}`);
            comArquivo = true;
          } catch (e) {
            if (doc.dados && doc.dados.assinatura) throw new Error('Não foi possível guardar o PDF assinado. Verifique a internet e tente de novo.');
            console.warn('PDF não enviado ao armazenamento; será regerado a partir dos dados.', e);
          }
        }
        return db('documentos.inserir', { documento: { ...doc, id }, comArquivo });
      },
      async pdf(doc) {
        if (!doc.arquivo_path) return null;
        try { const r = await fetch(`${BASE}/pdf/${encodeURIComponent(doc.id)}`, { credentials: 'same-origin' }); return r.ok ? await r.blob() : null; } catch (e) { return null; }
      },
      anular: (id, motivo) => db('documentos.anular', { id, motivo: motivo || '' }),
      linkTemporario: (doc, dias = 7) => db('documentos.link', { id: doc.id, dias }).catch(() => '')
    };

    const envios = {
      email: ({ documentos: ids, para, assunto, mensagem, pacienteId }) => chamar('/email', { documentos: ids, para, assunto, mensagem, paciente_id: pacienteId }),
      async registrar(e) { await db('envios.registrar', { envio: e }); }
    };

    /* Assinatura digital (certificado ICP-Brasil em nuvem) */
    const b64de = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
    const b64para = t => { const s = atob(t); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
    const chamarAssinatura = corpo => chamar('/assinatura', corpo);
    const assinatura = {
      status: () => chamarAssinatura({ acao: 'status' }),
      autorizar: (provedor, cpf, duracao) => chamarAssinatura({ acao: 'autorizar', provedor, cpf, duracao }),
      verificar: id => chamarAssinatura({ acao: 'verificar', id }),
      encerrar: () => chamarAssinatura({ acao: 'encerrar' }),
      async assinar(bytes, tipo) { const r = await chamarAssinatura({ acao: 'assinar', tipo, pdf: b64de(bytes) }); return { ...r, pdf: b64para(r.pdf) }; },
      urlValidacao: id => `${location.origin}/receita/${id}`
    };

    const cid = { buscar: termo => (normTxt(termo).trim().length < 2 ? Promise.resolve([]) : db('cid.buscar', { termo })) };

    /* Acompanhamento online (tela da médica): um por paciente, com link curto (iniciais) */
    const acompanhamentos = {
      list: () => db('acompanhamentos.list'),
      daPaciente: pacienteId => db('acompanhamentos.daPaciente', { pacienteId }),
      async criar(a, base) {
        base = baseSlug(base);
        const usados = await db('acompanhamentos.slugs', { base });
        for (let i = 0; i < 12; i++) {
          const slug = proximoSlug(base, usados);
          const r = await db('acompanhamentos.inserir', { acompanhamento: { ...camposAcomp(a), paciente_id: a.paciente_id, slug } });
          if (!r.conflito) return r;
          if (r.conflito === 'paciente') return acompanhamentos.daPaciente(a.paciente_id); // já criado em outra aba
          usados.push(slug); // o link já é de outra paciente: tenta o próximo número
        }
        throw new Error('Não foi possível criar o link da paciente. Tente de novo.');
      },
      salvar(id, campos) { conferirSlug(campos); return db('acompanhamentos.salvar', { id, campos: camposAcomp(campos) }); },
      // uma dose por vez (a paciente pode estar marcando outra ao mesmo tempo)
      async marcar(id, chave, feito) { return (await db('acompanhamentos.marcar', { id, chave, feito: !!feito })) || {}; }
    };

    /* Página da paciente: sem login, só pelas funções portal_* (link + 6 primeiros números do CPF) */
    const p = (fn, corpo) => chamar('/portal/' + fn, corpo, livre).then(r => r || {});
    const portal = {
      entrar: (slug, pin) => p('entrar', { slug, pin }),
      dados: token => p('dados', { token }),
      marcar: (token, chave, feito) => p('marcar', { token, chave, feito: !!feito }),
      nota: (token, dia, texto) => p('nota', { token, dia, texto }),
      sair: token => p('sair', { token })
    };

    return { modo: 'servidor', auth, perfil, clinicas, pacientes, consultas, favoritos, valores, modelos, documentos, cid, envios, assinatura, acompanhamentos, portal, exportar: () => db('exportar') };
  }

  const normTxt = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // link da paciente: primeiro nome (ou o nome composto) + iniciais dos outros nomes, sem hífen
  // (anapmv, anapaulamv) e, se já houver outro igual, um número (anapmv2…). A médica pode escolher outro.
  const SLUGS_RESERVADOS = ['assets', 'vendor', 'supabase', 'testes', 'index', 'paciente', 'api', 'receita', 'netlify'];
  const normSlug = s => normTxt(s).replace(/[^a-z0-9]+/g, '').replace(/^[^a-z]+/, '').slice(0, 40);
  const slugValido = s => typeof s === 'string' && /^[a-z][a-z0-9]{1,39}$/.test(s);
  const baseSlug = b => { const x = normSlug(b); return x.length >= 2 ? x.slice(0, 36) : 'ciclo'; };
  function proximoSlug(base, usados) {
    for (let i = 1; i < 1000; i++) { const s = i === 1 ? base : base + i; if (!usados.includes(s) && !SLUGS_RESERVADOS.includes(s)) return s; }
    throw new Error('Não há link livre para este nome.');
  }
  function conferirSlug(c) {
    if (c.slug === undefined) return;
    if (SLUGS_RESERVADOS.includes(c.slug)) throw new Error('Esse nome é usado pelo próprio site. Escolha outro.');
    if (!slugValido(c.slug)) throw new Error('Use de 2 a 40 letras ou números, começando por uma letra.');
  }
  // o que a médica grava (as marcações e anotações da paciente só mudam uma a uma)
  const camposAcomp = c => Object.fromEntries(['plano', 'info', 'recado', 'ativo', 'consulta_id', 'slug'].filter(k => c[k] !== undefined).map(k => [k, c[k]]));

  /* ---------------- Demonstração (navegador) ---------------- */
  function demoDB() {
    const KEY = 'apv-demo-v1';
    let mem = null;
    const load = () => { if (mem) return mem; try { mem = JSON.parse(localStorage.getItem(KEY)); } catch (e) { mem = null; } if (!mem) { mem = seed(); persist(); } if (!mem.modelos) { mem.modelos = seedModelos(); persist(); } if (!mem.documentos) { mem.documentos = []; persist(); } if (!mem.valores) { mem.valores = []; persist(); } return mem; };
    const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { /* modo privado: fica só na memória */ } };
    const tick = (v) => new Promise(r => setTimeout(() => r(JSON.parse(JSON.stringify(v))), 60));
    let logado = false; try { logado = sessionStorage.getItem('apv-demo-login') === '1'; } catch (e) {}
    const user = { id: 'demo', email: 'demonstracao@exemplo.com' };

    const auth = {
      async session() { return logado ? user : null; },
      async signIn() { logado = true; try { sessionStorage.setItem('apv-demo-login', '1'); } catch (e) {} return user; },
      async signUp(email, senha, meta) { const d = load(); Object.assign(d.perfil, { nome: meta.nome || d.perfil.nome, crm: meta.crm || d.perfil.crm, crm_uf: meta.crm_uf || d.perfil.crm_uf, email }); persist(); await auth.signIn(); return { confirmar: false }; },
      async signOut() { logado = false; try { sessionStorage.removeItem('apv-demo-login'); } catch (e) {} },
      async reset() {}, async novaSenha() {}, onChange() {}
    };
    const perfil = { async get() { return tick(load().perfil); }, async save(p) { const d = load(); d.perfil = { ...d.perfil, ...p }; persist(); return tick(d.perfil); } };
    const coll = (nome, ordem) => ({
      async list() { return tick([...load()[nome]].sort(ordem)); },
      async save(o) { const d = load(); const arr = d[nome]; if (o.id) { const i = arr.findIndex(x => x.id === o.id); arr[i] = { ...arr[i], ...o, atualizado_em: agora() }; persist(); return tick(arr[i]); } const n = { ...o, id: uuid(), criado_em: agora() }; arr.push(n); persist(); return tick(n); },
      async remove(id) { const d = load(); d[nome] = d[nome].filter(x => x.id !== id); persist(); }
    });
    const porNome = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');
    const clinicas = coll('clinicas', porNome);
    clinicas.remove = async (id) => { const d = load(); if (d.consultas.some(c => c.clinica_id === id) || d.pc.some(x => x.clinica_id === id)) throw new Error('Há pacientes ou consultas ligadas a esta clínica; ela não pode ser excluída. Você pode marcá-la como inativa.'); d.clinicas = d.clinicas.filter(x => x.id !== id); persist(); };
    const favoritos = coll('favoritos', porNome);
    const modelos = coll('modelos', porNome);
    modelos.saveMany = async (lista) => { const d = load(); const novos = lista.map(m => ({ ...m, id: uuid(), criado_em: agora() })); d.modelos.push(...novos); persist(); return tick(novos); };
    const documentos = {
      async list({ pacienteId, consultaId } = {}) { let a = [...load().documentos].sort((x, y) => y.emitido_em.localeCompare(x.emitido_em)); if (pacienteId) a = a.filter(x => x.paciente_id === pacienteId); if (consultaId) a = a.filter(x => x.consulta_id === consultaId); return tick(a); },
      async get(id) { return tick(load().documentos.find(x => x.id === id) || null); },
      async salvar(doc) { const d = load(); const n = { emitido_em: agora(), ...doc, id: doc.id || uuid(), arquivo_path: null, anulado_em: null, motivo_anulacao: '' }; d.documentos.push(n); persist(); return tick(n); },
      async pdf() { return null; },
      async anular(id, motivo) { const d = load(); const x = d.documentos.find(y => y.id === id); x.anulado_em = agora(); x.motivo_anulacao = motivo || ''; persist(); return tick(x); },
      async linkTemporario() { return ''; }
    };
    const envios = {
      async email() { await tick(null); throw new Error('Na demonstração o e-mail não é enviado. Com o banco conectado, os PDFs vão anexados para a paciente.'); },
      async registrar() { return tick(null); }
    };
    // Demonstração: assinatura simulada (o PDF sai marcado como TESTE, sem validade)
    let sessaoDemo = null;
    const assinatura = {
      async status() { return tick({ provedores: { vidaas: false, teste: true }, sessao: sessaoDemo, demo: true }); },
      async autorizar(provedor) { sessaoDemo = { provedor: 'teste', expira_em: new Date(Date.now() + 8 * 3600e3).toISOString() }; return tick({ id: 'demo', ativa: true }); },
      async verificar() { return tick({ ativa: true }); },
      async encerrar() { sessaoDemo = null; return tick({ ok: true }); },
      async assinar(bytes) { const d = load(); return tick({ pdf: bytes, provedor: 'teste', em: agora(), assinante: { nome: [d.perfil.tratamento, d.perfil.nome].filter(Boolean).join(' '), cpf: '' } }); },
      urlValidacao: id => `${location.origin}/receita/${id}`
    };
    const cid = {
      async buscar(termo) {
        const t = normTxt(termo).trim(); if (t.length < 2) return [];
        const partes = t.split(/\s+/);
        const lista = (window.CID_DEMO || []).filter(c => { const b = normTxt(c.codigo.replace('.', '') + ' ' + c.codigo + ' ' + c.descricao); return /^[a-z]\d/.test(t) ? b.startsWith(t.replace('.', '')) : partes.every(p => b.includes(p)); });
        return tick(lista.slice(0, 25));
      }
    };
    const pacientes = {
      async list() { const d = load(); const por = {}; [...d.consultas].sort((a, b) => b.data.localeCompare(a.data)).forEach(c => { (por[c.paciente_id] = por[c.paciente_id] || []).push({ id: c.id, paciente_id: c.paciente_id, data: c.data, tipo: c.tipo, area: c.area || '', status: c.status }); }); return tick(d.pacientes.map(p => ({ ...p, clinicas: d.pc.filter(x => x.paciente_id === p.id).map(x => x.clinica_id), consultas: por[p.id] || [], ultima: (por[p.id] || [])[0] ? por[p.id][0].data : null })).sort(porNome)); },
      async get(id) { const d = load(); const p = d.pacientes.find(x => x.id === id); return p ? tick({ ...p, clinicas: d.pc.filter(x => x.paciente_id === id).map(x => x.clinica_id) }) : null; },
      async save(p, clinicaIds) {
        const d = load(); const { clinicas: _c, ultima, consultas: _cs, hist: _h, areaUltima: _a, ...rest } = p; let salvo;
        if (rest.id) { const i = d.pacientes.findIndex(x => x.id === rest.id); d.pacientes[i] = { ...d.pacientes[i], ...rest, atualizado_em: agora() }; salvo = d.pacientes[i]; }
        else { salvo = { sexo: 'F', ...rest, id: uuid(), criado_em: agora() }; d.pacientes.push(salvo); }
        if (clinicaIds) { d.pc = d.pc.filter(x => x.paciente_id !== salvo.id).concat(clinicaIds.map(c => ({ paciente_id: salvo.id, clinica_id: c }))); }
        persist(); return pacientes.get(salvo.id);
      },
      async vincular(pid, cid) { const d = load(); if (!d.pc.some(x => x.paciente_id === pid && x.clinica_id === cid)) { d.pc.push({ paciente_id: pid, clinica_id: cid }); persist(); } }
    };
    const consultas = {
      async list({ pacienteId, limite, desde } = {}) { let a = [...load().consultas].sort((x, y) => y.data.localeCompare(x.data)); if (pacienteId) a = a.filter(c => c.paciente_id === pacienteId); if (desde) a = a.filter(c => c.data >= desde); if (limite) a = a.slice(0, limite); return tick(a); },
      async get(id) { return tick(load().consultas.find(c => c.id === id) || null); },
      async save(c) {
        const d = load();
        if (c.id) { const i = d.consultas.findIndex(x => x.id === c.id); if (d.consultas[i].status === 'finalizada') throw new Error('Consulta finalizada: use um adendo para acrescentar informações.'); d.consultas[i] = { ...d.consultas[i], ...c, atualizado_em: agora() }; persist(); return tick(d.consultas[i]); }
        const n = { status: 'rascunho', registro: {}, prescricao: [], exames: [], orientacoes: '', adendos: [], ...c, id: uuid(), criado_em: agora(), data: c.data || agora() }; d.consultas.push(n); persist(); return tick(n);
      },
      async finalizar(id) { const d = load(); const c = d.consultas.find(x => x.id === id); c.status = 'finalizada'; c.finalizada_em = agora(); persist(); return tick(c); },
      async faturamento(id, f) { const d = load(); const c = d.consultas.find(x => x.id === id); Object.assign(c, { plano: f.plano, servico: f.servico, valor: f.valor }); persist(); return tick(c); },
      async adendo(id, texto) { const d = load(); const c = d.consultas.find(x => x.id === id); c.adendos = [...(c.adendos || []), { em: agora(), texto }]; persist(); return tick(c); },
      async remove(id) { const d = load(); const c = d.consultas.find(x => x.id === id); if (c && c.status === 'finalizada') throw new Error('Consulta finalizada não pode ser excluída (prontuário).'); d.consultas = d.consultas.filter(x => x.id !== id); persist(); }
    };
    const valores = {
      async list() { return tick([...(load().valores || [])].sort((a, b) => a.servico.localeCompare(b.servico, 'pt-BR'))); },
      async save(v) {
        const d = load(); d.valores = d.valores || [];
        const dup = d.valores.find(x => x.id !== v.id && x.clinica_id === v.clinica_id && normTxt(x.servico) === normTxt(v.servico) && normTxt(x.plano) === normTxt(v.plano));
        if (dup) throw new Error('Já existe um valor para este serviço e plano nesta clínica.');
        if (v.id) { const i = d.valores.findIndex(x => x.id === v.id); d.valores[i] = { ...d.valores[i], ...v }; persist(); return tick(d.valores[i]); }
        const n = { ...v, id: uuid(), criado_em: agora() }; d.valores.push(n); persist(); return tick(n);
      },
      async remove(id) { const d = load(); d.valores = (d.valores || []).filter(x => x.id !== id); persist(); return tick(null); }
    };
    /* Acompanhamento online na demonstração: guardado à parte (KEY_AC) e lido de novo a cada
       chamada, porque a página da paciente (outra aba) também grava nele */
    const KEY_AC = 'apv-demo-acomp';
    const lerAc = () => { let x = null; try { x = JSON.parse(localStorage.getItem(KEY_AC)); } catch (e) { x = null; } return x && Array.isArray(x.lista) ? x : { lista: [], sessoes: {}, tentativas: {} }; };
    const gravarAc = x => { try { localStorage.setItem(KEY_AC, JSON.stringify(x)); } catch (e) { /* modo privado */ } };
    const acompanhamentos = {
      async list() { return tick(lerAc().lista.slice().sort((a, b) => String(b.atualizado_em).localeCompare(String(a.atualizado_em)))); },
      async daPaciente(pid) { return tick(lerAc().lista.find(a => a.paciente_id === pid) || null); },
      async criar(a, base) {
        const x = lerAc(); const ja = x.lista.find(y => y.paciente_id === a.paciente_id); if (ja) return tick(ja);
        const n = { id: uuid(), consulta_id: null, ativo: true, plano: {}, info: {}, recado: '', ...camposAcomp(a), paciente_id: a.paciente_id, slug: proximoSlug(baseSlug(base), x.lista.map(y => y.slug)), marcacoes: {}, notas: {}, paciente_viu_em: null, paciente_mudou_em: null, criado_em: agora(), atualizado_em: agora() };
        x.lista.push(n); gravarAc(x); return tick(n);
      },
      async salvar(id, campos) {
        const x = lerAc(); const a = x.lista.find(y => y.id === id); if (!a) throw new Error('Acompanhamento não encontrado.');
        conferirSlug(campos);
        if (campos.slug !== undefined && x.lista.some(y => y.slug === campos.slug && y.id !== id)) throw new Error('Este link já é de outra paciente. Escolha outro.');
        Object.assign(a, camposAcomp(campos), { atualizado_em: agora() });
        if (campos.ativo === false) Object.keys(x.sessoes).forEach(t => { if (x.sessoes[t].id === id) delete x.sessoes[t]; });
        gravarAc(x); return tick(a);
      },
      async marcar(id, chave, feito) { const x = lerAc(); const a = x.lista.find(y => y.id === id); if (!a) throw new Error('Acompanhamento não encontrado.'); if (feito) a.marcacoes[chave] = { em: agora(), por: 'medica' }; else delete a.marcacoes[chave]; gravarAc(x); return tick(a.marcacoes); }
    };
    // a página da paciente não carrega a demonstração inteira: lê a ficha direto do navegador
    const cpfDemo = pid => { try { const d = JSON.parse(localStorage.getItem(KEY)); const p = ((d && d.pacientes) || []).find(y => y.id === pid); return String((p && p.cpf) || '').replace(/\D/g, ''); } catch (e) { return ''; } };
    const payload = a => ({ slug: a.slug, plano: a.plano, info: a.info, recado: a.recado, marcacoes: a.marcacoes, notas: a.notas, atualizado_em: a.atualizado_em });
    const daSessao = (x, token) => { const s = x.sessoes[token]; if (!s || new Date(s.expira) < new Date()) return null; const a = x.lista.find(y => y.id === s.id); return a && a.ativo ? a : null; };
    const CHAVE_OK = /^[0-9a-z|:._-]{3,90}$/;
    const portal = {
      async entrar(slug, pin) {
        const x = lerAc(); slug = String(slug || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40); pin = String(pin || '').replace(/\D/g, '');
        if (!slug) return tick({ erro: 'link' });
        const t = (x.tentativas[slug] || []).filter(e => Date.now() - e < 15 * 60e3);
        if (t.length >= 5) return tick({ erro: 'bloqueado' });
        const a = x.lista.find(y => y.slug === slug && y.ativo); const cpf = a ? cpfDemo(a.paciente_id) : '';
        if (!a || cpf.length < 6 || pin.length !== 6 || pin !== cpf.slice(0, 6)) { t.push(Date.now()); x.tentativas[slug] = t; gravarAc(x); return tick({ erro: t.length >= 5 ? 'bloqueado' : 'pin', restam: Math.max(0, 5 - t.length) }); }
        delete x.tentativas[slug];
        const token = (uuid() + uuid()).replace(/-/g, ''); x.sessoes[token] = { id: a.id, expira: new Date(Date.now() + 30 * 864e5).toISOString() };
        a.paciente_viu_em = agora(); gravarAc(x); return tick({ token, dados: payload(a) });
      },
      async dados(token) { const x = lerAc(); const a = daSessao(x, token); if (!a) return tick({ erro: 'sessao' }); a.paciente_viu_em = agora(); gravarAc(x); return tick({ dados: payload(a) }); },
      async marcar(token, chave, feito) {
        const x = lerAc(); const a = daSessao(x, token); if (!a) return tick({ erro: 'sessao' }); if (!CHAVE_OK.test(String(chave || ''))) return tick({ erro: 'chave' });
        if (feito) a.marcacoes[chave] = { em: agora(), por: 'paciente' }; else delete a.marcacoes[chave];
        a.paciente_mudou_em = a.paciente_viu_em = agora(); gravarAc(x); return tick({ marcacoes: a.marcacoes });
      },
      async nota(token, dia, texto) {
        const x = lerAc(); const a = daSessao(x, token); if (!a) return tick({ erro: 'sessao' }); if (!/^(\d{4}-\d{2}-\d{2}|d\d{1,2})$/.test(String(dia || ''))) return tick({ erro: 'dia' });
        const t = String(texto || '').trim().slice(0, 600); if (t) a.notas[dia] = { texto: t, em: agora() }; else delete a.notas[dia];
        a.paciente_mudou_em = a.paciente_viu_em = agora(); gravarAc(x); return tick({ notas: a.notas });
      },
      async sair(token) { const x = lerAc(); delete x.sessoes[token]; gravarAc(x); return tick({ ok: true }); }
    };
    async function exportar() { return { exportado_em: agora(), ...load(), acompanhamentos: lerAc().lista }; }
    return { modo: 'demo', auth, perfil, clinicas, pacientes, consultas, favoritos, valores, modelos, documentos, cid, envios, assinatura, acompanhamentos, portal, exportar, limpar() { mem = null; try { localStorage.removeItem(KEY); localStorage.removeItem(KEY_AC); } catch (e) {} } };
  }

  // Na demonstração, os modelos sugeridos já vêm carregados
  function seedModelos() {
    return (window.MODELOS_BASE || []).map(m => ({ ...JSON.parse(JSON.stringify(m)), id: uuid(), criado_em: agora() }));
  }

  function seed() {
    const c1 = uuid(), c2 = uuid(), p1 = uuid(), p2 = uuid(), p3 = uuid(), k1 = uuid(), k2 = uuid(), k3 = uuid(), k4 = uuid();
    const MED = { tratamento: 'Dra.', nome: 'Ana Paula Vianna', especialidade: 'Ginecologia e Reprodução', crm: '00000', crm_uf: 'BA', rqe: '0000', telefone: '', email: '' };
    const CL = { [c1]: { nome: 'Clínica Vida Mulher', endereco: 'Av. Tancredo Neves, 1000, sala 501', bairro: 'Caminho das Árvores', cidade: 'Salvador', uf: 'BA', cep: '41820-020', telefone: '(71) 3000-0000', email: 'contato@vidamulher.exemplo' }, [c2]: { nome: 'Centro Médico Ondina', endereco: 'Rua Exemplo, 45', bairro: 'Ondina', cidade: 'Salvador', uf: 'BA', cep: '40170-000', telefone: '(71) 3111-1111', email: '' } };
    const PAC = { [p1]: { nome: 'Mariana Souza Lima', nome_social: '', data_nascimento: '1991-05-12', sexo: 'F', cpf: '529.982.247-25' }, [p2]: { nome: 'Juliana Costa Ferreira', nome_social: '', data_nascimento: '1987-09-30', sexo: 'F', cpf: '' } };
    const docSeed = (consulta, pac, cl, n, extra, titulo, resumo) => {
      const data = dias(n);
      const dados = { medico: MED, clinica: CL[cl], paciente: PAC[pac], data, tamanho: 'A4', marcaDagua: true, ...extra };
      const nome = window.DocumentosPDF ? window.DocumentosPDF.nomeDoArquivo(PAC[pac].nome, extra.tipo === 'exames' ? 'Solicitacao de exames' : titulo, new Date(data)) : titulo + '.pdf';
      return { id: uuid(), paciente_id: pac, consulta_id: consulta, clinica_id: cl, tipo: extra.tipo, titulo, nome_arquivo: nome, emitido_em: data, dados, resumo, arquivo_path: null, paginas: extra.itens && extra.itens.some(i => i.antimicrobiano) ? 2 : 1, anulado_em: null, motivo_anulacao: '' };
    };
    const dias = n => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(9 + (n % 7), 30, 0, 0); return d.toISOString(); };
    // dia do ciclo de exemplo (AAAA-MM-DD): o Dia 01 foi há 3 dias
    const diaCiclo = n => { const d = new Date(); d.setDate(d.getDate() - 3 + n - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const CICLO = {
      protocolo: 'FIV / ICSI', inicio: diaCiclo(1), dias: '', nhc: '', modelo_id: '', obs: 'Traga este livreto e os exames de sangue a todos os controles.',
      meds: [
        { nome: 'Gonal-f', dose: '225 UI', via: 'Subcutânea', horario: '20:00', de: 1, ate: 10 },
        { nome: 'Menopur', dose: '75 UI', via: 'Subcutânea', horario: '20:00', de: 1, ate: 10 },
        { nome: 'Cetrotide', dose: '0,25 mg', via: 'Subcutânea', horario: '08:00', de: 6, ate: 9 }
      ],
      controles: [{ data: diaCiclo(5), hora: '08:30', us: true, sangue: true }, { data: diaCiclo(7), hora: '08:30', us: true, sangue: false }, { data: diaCiclo(9), hora: '08:00', us: true, sangue: true }],
      final: [
        { med: 'Cetrotide 0,25 mg', via: 'Subcutânea', data: diaCiclo(10), hora: '08:00' },
        { med: 'Ovidrel 250 mcg', via: 'Subcutânea', data: diaCiclo(10), hora: '20:00' },
        { med: 'Azitromicina 1 g (1 comprimido) ou 500 mg (2 comprimidos), após o jantar', via: 'Oral', data: diaCiclo(11), hora: '20:00' }
      ],
      procedimento: { data: diaCiclo(12), hora: '08:00' }
    };
    return {
      perfil: { tratamento: 'Dra.', nome: 'Ana Paula Vianna', especialidade: 'Ginecologia e Reprodução', crm: '00000', crm_uf: 'BA', rqe: '0000', telefone: '', email: 'demonstracao@exemplo.com', cidade: 'Salvador', pdf_tamanho: 'A4', pdf_marca_dagua: true, modelos_iniciados: true },
      clinicas: [
        { id: c1, nome: 'Clínica Vida Mulher', endereco: 'Av. Tancredo Neves, 1000, sala 501', bairro: 'Caminho das Árvores', cidade: 'Salvador', uf: 'BA', cep: '41820-020', telefone: '(71) 3000-0000', email: 'contato@vidamulher.exemplo', ativa: true },
        { id: c2, nome: 'Centro Médico Ondina', endereco: 'Rua Exemplo, 45', bairro: 'Ondina', cidade: 'Salvador', uf: 'BA', cep: '40170-000', telefone: '(71) 3111-1111', email: '', ativa: true }
      ],
      pacientes: [
        { id: p1, nome: 'Mariana Souza Lima', data_nascimento: '1991-05-12', sexo: 'F', cpf: '529.982.247-25', telefone: '(71) 98888-0001', convenio: 'Particular', alergias: 'Dipirona', antecedentes: 'Hipotireoidismo', medicacoes_uso: 'Levotiroxina 50 mcg', observacoes: '' },
        { id: p2, nome: 'Juliana Costa Ferreira', data_nascimento: '1987-09-30', sexo: 'F', telefone: '(71) 98888-0002', convenio: 'Plano exemplo', alergias: '', antecedentes: '', medicacoes_uso: '', observacoes: '' },
        { id: p3, nome: 'Beatriz Almeida Rocha', data_nascimento: '1996-01-08', sexo: 'F', telefone: '(71) 98888-0003', convenio: 'Particular', alergias: '', antecedentes: 'Síndrome dos ovários policísticos', medicacoes_uso: '', observacoes: '' }
      ],
      pc: [{ paciente_id: p1, clinica_id: c1 }, { paciente_id: p1, clinica_id: c2 }, { paciente_id: p2, clinica_id: c1 }, { paciente_id: p3, clinica_id: c2 }],
      consultas: [
        { id: k1, paciente_id: p1, clinica_id: c1, data: dias(62), tipo: 'Primeira consulta', area: 'Fertilidade', plano: 'Particular', servico: 'Consulta de fertilidade', valor: 700, status: 'finalizada', finalizada_em: dias(62),
          registro: { motivo: 'Desejo de engravidar.', hda: 'Tentando engravidar há 14 meses, ciclos regulares.', ciclo: 'Regular, 28/5 dias', gestacoes: '0', partos: '0', cesareas: '0', abortos: '0', contracepcao: 'Nenhum há 14 meses', tentante: '14 meses', pa: '110x70', peso: '62', altura: '1,64', exame_fisico: 'Bom estado geral.', exame_gineco: 'Especular sem alterações.', hipotese: 'Infertilidade feminina não especificada', cid: 'N97.9', cid_desc: 'Infertilidade feminina não especificada', conduta: 'Solicitada investigação inicial do casal.', retorno: 'Com exames' },
          prescricao: [], exames: [], orientacoes: '', adendos: [] },
        { id: k2, paciente_id: p1, clinica_id: c2, data: dias(3), tipo: 'Retorno', area: 'Fertilidade', plano: 'Particular', servico: '', valor: null, status: 'rascunho',
          registro: { anotacoes: 'Retorno com exames da investigação: AMH 2,1 ng/mL; contagem de folículos antrais 12.\nConduta: FIV com protocolo antagonista.', ciclo_tratamento: CICLO }, prescricao: [], exames: [], orientacoes: '', adendos: [] },
        { id: k3, paciente_id: p2, clinica_id: c1, data: dias(20), tipo: 'Primeira consulta', area: 'Ginecológica', plano: 'Plano exemplo', servico: 'Consulta + preventivo', valor: 150, status: 'finalizada', finalizada_em: dias(20),
          registro: { anotacoes: 'Queixa: corrimento vaginal há 5 dias, com odor.\nExame ginecológico: conteúdo vaginal acinzentado, bolhoso; teste das aminas positivo.\nHipótese: vaginose bacteriana.\nConduta: tratamento oral; retorno se persistir.' }, prescricao: [], exames: [], orientacoes: '', adendos: [] },
        { id: k4, paciente_id: p1, clinica_id: c1, data: dias(30), tipo: 'Retorno', area: 'Fertilidade', plano: 'Particular', servico: 'Retorno de fertilidade', valor: 400, status: 'finalizada', finalizada_em: dias(30),
          registro: { motivo: 'Retorno com exames da investigação.', hipotese: 'Infertilidade feminina', cid: 'N97.9', cid_desc: 'Infertilidade feminina não especificada', conduta: 'Indução da ovulação com coito programado.' }, prescricao: [], exames: [], orientacoes: '', adendos: [] }
      ],
      documentos: [
        docSeed(k1, p1, c1, 62, { tipo: 'receita', itens: [{ nome: 'Ácido fólico', apresentacao: '5 mg comprimido', via: 'Oral', quantidade: '1 caixa', posologia: 'Tomar 1 comprimido ao dia, de uso contínuo.', antimicrobiano: false, controlado: false }], orientacoes: 'Retorno com os exames.', incluirOrientacoes: true }, 'Receita', 'Ácido fólico 5 mg comprimido'),
        docSeed(k1, p1, c1, 62, { tipo: 'exames', exames: [{ nome: 'Hormônio antimülleriano (AMH)' }, { nome: 'TSH e T4 livre' }, { nome: 'Ultrassonografia transvaginal com contagem de folículos antrais' }], indicacao: 'Investigação de infertilidade conjugal.' }, 'Solicitação de exames', 'Hormônio antimülleriano (AMH) · TSH e T4 livre · Ultrassonografia transvaginal com contagem de folículos antrais'),
        docSeed(k3, p2, c1, 20, { tipo: 'receita', itens: [{ nome: 'Metronidazol', apresentacao: '250 mg comprimido', via: 'Oral', quantidade: '28 comprimidos', posologia: 'Tomar 2 comprimidos de 12 em 12 horas por 7 dias.', antimicrobiano: true, controlado: false }], orientacoes: 'Evitar bebida alcoólica durante o tratamento e até 24 horas após.', incluirOrientacoes: true }, 'Receita', 'Metronidazol 250 mg comprimido')
      ],
      modelos: seedModelos(),
      valores: [
        ['Consulta', 'Particular', 450], ['Consulta', 'Plano exemplo', 110], ['Coleta de preventivo', 'Plano exemplo', 45], ['Consulta + preventivo', 'Plano exemplo', 150],
        ['Consulta de fertilidade', 'Particular', 700], ['Retorno de fertilidade', 'Particular', 400], ['Ultrassonografia de monitorização', 'Particular', 250]
      ].map(([servico, plano, valor]) => ({ id: uuid(), clinica_id: c1, servico, plano, valor })).concat([
        ['Consulta', 'Particular', 400], ['Consulta + preventivo', 'Plano exemplo', 140], ['Retorno de fertilidade', 'Particular', 380]
      ].map(([servico, plano, valor]) => ({ id: uuid(), clinica_id: c2, servico, plano, valor }))),
      favoritos: (() => { const vistos = new Set(); const out = []; (window.MODELOS_BASE || []).filter(m => m.tipo === 'prescricao').forEach(m => (m.conteudo.itens || []).forEach(i => { const k = i.nome + '|' + i.apresentacao; if (!vistos.has(k)) { vistos.add(k); out.push({ id: uuid(), ...i }); } })); return out; })()
    };
  }

  window.DB = cfg.SERVIDOR === true ? apiDB() : demoDB();
  window.DB.uuid = uuid;
})();
