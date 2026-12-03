/* =====================================================================
   Página da paciente — acompanhamento online do tratamento.
   Endereço: site/<iniciais> (o _redirects do Netlify reescreve para
   paciente.html). A paciente entra com os 6 primeiros números do CPF;
   a sessão fica guardada no aparelho (30 dias) se ela quiser.
   Ela vê o plano do ciclo e marca as medicações que já usou; a médica
   acompanha tudo pelo app (tela "Acompanhamento online").
   ===================================================================== */
(function () {
  'use strict';
  const DB = window.DB, CAL = window.CicloCalendario, PDF = window.DocumentosPDF;
  const { esc } = CAL;
  const $ = (s, r = document) => r.querySelector(s);
  const PIN = 6;
  const MARCA_NOME = 'Dra. Ana Paula Vianna', MARCA_ESP = 'Ginecologia e Reprodução';
  const LOGO = 'assets/logo-symbol.png';
  const root = document.getElementById('root');
  const pad = n => String(n).padStart(2, '0');

  // o link é site/<iniciais>; em testes locais também vale paciente.html#<iniciais> ou ?p=<iniciais>
  const slug = (() => {
    const seg = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');
    const v = seg && !/\.html?$/i.test(seg) ? seg : (new URLSearchParams(location.search).get('p') || location.hash.replace(/^#/, ''));
    return String(v || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
  })();
  const CHAVE = 'apv-acomp-' + slug;
  const lerToken = () => { try { return localStorage.getItem(CHAVE) || sessionStorage.getItem(CHAVE) || ''; } catch (e) { return ''; } };
  const guardarToken = (t, lembrar) => { try { (lembrar ? localStorage : sessionStorage).setItem(CHAVE, t); } catch (e) { /* modo privado: só nesta visita */ } };
  const esquecerToken = () => { try { localStorage.removeItem(CHAVE); sessionStorage.removeItem(CHAVE); } catch (e) { /* nada */ } };
  let token = '', D = null, carregadoEm = 0;

  function toast(msg, erro) {
    const box = $('#toasts'); if (!box) return;
    const t = document.createElement('div'); t.className = 'toast' + (erro ? ' err' : ''); t.setAttribute('role', erro ? 'alert' : 'status'); t.textContent = msg;
    box.appendChild(t); setTimeout(() => t.remove(), erro ? 7000 : 3200);
  }
  const semConexao = () => toast('Sem conexão com o servidor. Verifique a internet e tente de novo.', true);
  const marca = `<div class="marca marca-login"><img src="${LOGO}" alt="" width="76" height="86"><p class="marca-nome">${MARCA_NOME}</p><p class="marca-esp">${MARCA_ESP}</p></div>`;
  const demo = DB.modo === 'demo' ? `<div class="demo-banner" role="note"><b>Demonstração:</b> dados de exemplo, só deste navegador.</div>` : '';

  /* ---------------- entrada com o PIN ---------------- */
  function telaPin(aviso = '') {
    document.title = `Meu acompanhamento — ${MARCA_NOME}`;
    root.innerHTML = `${demo}<main class="auth portal-entrar" id="main">
      <div class="box">
        ${marca}
        <div class="card">
          <h1 class="portal-tit">Meu acompanhamento</h1>
          <p class="muted portal-sub">O acompanhamento do seu tratamento, com o calendário das medicações para você marcar o que já usou.</p>
          <form id="f-pin" class="stack" novalidate>
            <label class="field"><span>Digite os ${PIN} primeiros números do seu CPF</span>
              <input id="pin" class="pin-input" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" maxlength="${PIN}" aria-describedby="pin-msg" required></label>
            <label class="check"><input type="checkbox" id="lembrar" checked> Continuar conectada neste aparelho</label>
            <p id="pin-msg" class="portal-msg" role="alert">${esc(aviso)}</p>
            <button class="btn btn-primary btn-block" type="submit">Entrar</button>
          </form>
        </div>
        <p class="foot">Este link é só seu: não compartilhe o link nem os números do seu CPF.</p>
      </div></main>`;
    const inp = $('#pin'), msg = $('#pin-msg');
    inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, PIN); inp.removeAttribute('aria-invalid'); });
    $('#f-pin').addEventListener('submit', async e => {
      e.preventDefault();
      const pin = inp.value.replace(/\D/g, '');
      if (pin.length !== PIN) { msg.textContent = `Digite os ${PIN} primeiros números do CPF.`; inp.setAttribute('aria-invalid', 'true'); inp.focus(); return; }
      const btn = e.submitter || $('#f-pin button[type=submit]'); btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
      try {
        const r = await DB.portal.entrar(slug, pin);
        if (r.token) { token = r.token; guardarToken(token, $('#lembrar').checked); D = r.dados; carregadoEm = Date.now(); painel(true); return; }
        inp.setAttribute('aria-invalid', 'true'); inp.select();
        msg.textContent = r.erro === 'bloqueado' ? 'Muitas tentativas seguidas. Por segurança, espere 15 minutos e tente de novo.'
          : `Os números não conferem com este link. Confira os ${PIN} primeiros números do seu CPF${r.restam ? ` (mais ${r.restam} ${r.restam === 1 ? 'tentativa' : 'tentativas'})` : ''}. Se continuar, fale com a equipe.`;
      } catch (er) { msg.textContent = er.message || 'Não foi possível entrar. Tente de novo.'; }
      finally { btn.removeAttribute('aria-busy'); btn.disabled = false; }
    });
    if (aviso) inp.setAttribute('aria-invalid', 'true');
    inp.focus();
  }

  function semLink() {
    root.innerHTML = `${demo}<main class="auth portal-entrar" id="main"><div class="box">${marca}<div class="card"><h1 class="portal-tit">Meu acompanhamento</h1>
      <p class="muted portal-sub">Abra o link que a equipe enviou para você — ele termina com as suas iniciais.</p></div></div></main>`;
  }

  /* ---------------- painel da paciente ---------------- */
  const icone = nome => (PDF && (PDF.ICONES_LIVRETO || []).includes(nome) ? PDF.iconeSVG(nome) : '');
  const somenteDigitos = t => String(t || '').replace(/\D/g, '');
  function contatosHTML(k) {
    k = k || {};
    const itens = [];
    const w = somenteDigitos(k.whatsapp);
    if (w) itens.push(`<a class="btn btn-primary" href="https://wa.me/${w.length <= 11 ? '55' + w : w}" target="_blank" rel="noopener">${icone('mensagem')}WhatsApp da equipe</a>`);
    if (somenteDigitos(k.clinica_tel)) itens.push(`<a class="btn btn-ghost" href="tel:+55${somenteDigitos(k.clinica_tel)}">${icone('telefone')}Ligar: ${esc(k.clinica_tel)}</a>`);
    if (somenteDigitos(k.emergencia_tel)) itens.push(`<a class="btn btn-ghost" href="tel:+55${somenteDigitos(k.emergencia_tel)}">${icone('alarme')}Fora do horário: ${esc(k.emergencia_tel)}</a>`);
    if (k.email) itens.push(`<a class="btn btn-ghost" href="mailto:${esc(k.email)}">${icone('email')}Enviar exames por e-mail</a>`);
    const hor = [k.whatsapp && k.whatsapp_horario ? `WhatsApp: ${k.whatsapp_horario}` : '', k.clinica_tel && k.clinica_horario ? `Telefone: ${k.clinica_horario}` : '', k.emergencia_tel && k.emergencia_horario ? `Fora do horário: ${k.emergencia_horario}` : ''].filter(Boolean);
    return `<section class="card portal-contatos" aria-labelledby="h-cont"><h2 id="h-cont">Dúvidas, dor ou sangramento?</h2>
      ${itens.length ? `<div class="actions">${itens.join('')}</div>${hor.length ? `<p class="small muted">${hor.map(esc).join(' · ')}</p>` : ''}` : '<p class="muted">Fale com a equipe pelos contatos do seu livreto.</p>'}
      ${k.obs ? `<p class="small muted">${esc(k.obs)}</p>` : ''}</section>`;
  }
  function proximosHTML(cal, R) {
    const lst = R.proximos.slice(0, 5).map(p => {
      const quando = `${CAL.diaCurto(p.d)}${p.hora ? ` às ${CAL.horaTxt(p.hora)}` : ''}`;
      if (p.tipo === 'controle') return `<li class="ac-prox">${icone(p.us ? 'ultrassom' : 'exames')}<span><b>${esc(CAL.controleTxt(p))}</b><span>${esc(quando)}</span></span></li>`;
      if (p.tipo === 'final') return `<li class="ac-prox${p.gatilho ? ' gatilho' : ''}">${icone(p.gatilho ? 'alarme' : 'injecao')}<span><b>${esc(p.nome)}</b><span>${esc(quando)}${p.gatilho ? ' · no horário exato' : ''}</span></span></li>`;
      return `<li class="ac-prox proc">${icone('puncao')}<span><b>${esc(cal.proc.rotulo)}</b><span>${esc(quando)}</span></span></li>`;
    });
    if (cal.proc.aDefinir) lst.push(`<li class="ac-prox proc">${icone('puncao')}<span><b>${esc(cal.proc.rotulo)}</b><span>Data a definir — a equipe vai combinar com você.</span></span></li>`);
    cal.semDia.forEach(f => lst.push(`<li class="ac-prox">${icone('injecao')}<span><b>${esc(f.nome)}</b><span>${f.d ? esc(CAL.diaCurto(f.d)) : 'Data a definir'}${f.hora ? ` às ${esc(CAL.horaTxt(f.hora))}` : ''}</span></span></li>`));
    return lst.length ? `<h2 class="rule">Próximos passos</h2><ul class="ac-proximos">${lst.join('')}</ul>` : '';
  }

  function painel(entrou) {
    const I = D.info || {}; const plano = D.plano || {};
    const cal = CAL.montar(plano, { rotuloProc: I.rotulo_proc || 'Procedimento' });
    const marc = D.marcacoes || {}, notas = D.notas || {};
    const hoje = CAL.isoHoje(); const R = CAL.resumo(cal, marc);
    const nome = String(I.nome || '').trim();
    const geral = plano.modo === 'geral', oque = geral ? 'tratamento' : 'ciclo';
    document.title = `Meu ${oque}${nome ? ' — ' + nome : ''}`;
    const dHoje = R.diaHoje;
    const ultimo = R.ultimoDia;
    const antes = cal.inicio && hoje < CAL.iso(cal.inicio), depois = cal.inicio && ultimo && hoje > ultimo.id;
    const lead = dHoje ? `Hoje é o <b>Dia ${pad(dHoje.n)}</b> do seu ${oque}` : antes ? `Seu ${oque} começa ${esc(CAL.diaLongo(cal.inicio))} (Dia 01)` : !cal.inicio ? `A equipe ainda vai definir o Dia 01 do seu ${oque}` : `O calendário de medicações deste ${oque} terminou`;
    const alvo = cal.proc.d && cal.inicio ? Math.max(1, Math.round((cal.proc.d - cal.inicio) / 864e5) + 1) : cal.total;
    const prog = dHoje ? Math.min(100, Math.round(dHoje.n / alvo * 100)) : depois ? 100 : 0;
    const procTxt = cal.proc.d ? `${CAL.diaCurto(cal.proc.d)}${cal.proc.hora ? ` às ${CAL.horaTxt(cal.proc.hora)}` : ''}` : cal.proc.aDefinir ? 'data a definir' : '';
    const recado = String(D.recado || '').trim();
    const atualizado = D.atualizado_em ? new Date(D.atualizado_em) : null;
    const nota = (notas[hoje] || {}).texto || '';
    const hojeHTML = dHoje ? `
        ${CAL.htmlEventos(dHoje, cal)}
        ${dHoje.itens.length ? `<p class="small muted">Toque em cada medicação depois de usar.</p><ul class="ac-doses">${dHoje.itens.map(it => CAL.htmlDose(it, marc)).join('')}</ul>` : (dHoje.controles.length || dHoje.proc ? '' : '<p class="muted">Sem medicação hoje.</p>')}
        <form class="portal-nota" id="f-nota" novalidate>
          <label class="field"><span>Como você está hoje? (opcional — a equipe vê)</span><textarea id="nota-hoje" rows="2" maxlength="600" placeholder="Ex.: um pouco de cólica, apliquei às 21h…">${esc(nota)}</textarea></label>
          <div class="actions"><button class="btn btn-ghost" type="submit">Salvar anotação</button></div>
        </form>`
      : antes ? `<p class="muted">Seu calendário começa no Dia 01. Até lá, siga as orientações da equipe.</p>`
      : `<p class="muted">Não há medicação marcada para hoje no calendário.</p>`;
    root.innerHTML = `${demo}
      <header class="topbar portal-topo">
        <span class="brand"><img src="${LOGO}" alt="" width="28" height="32"><span><b>${MARCA_NOME}</b><small>${MARCA_ESP}</small></span></span>
        <span class="spacer"></span>
        <button class="btn btn-quiet" type="button" data-x="sair">Sair</button>
      </header>
      <main id="main" class="main portal-main" tabindex="-1">
        <section class="hello portal-ola">
          <div>
            <p class="muted small">${esc(new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
            <h1>Olá${nome ? ', ' + esc(nome) : ''}</h1>
            <p class="lead">${lead}${cal.protocolo ? ` · ${esc(cal.protocolo)}` : ''}</p>
            ${cal.inicio && !antes ? `<div class="ac-barra" role="img" aria-label="${esc(dHoje ? `Dia ${dHoje.n} de ${alvo}` : geral ? 'Tratamento concluído' : 'Ciclo concluído')}"><span style="width:${prog}%"></span></div>` : ''}
            ${procTxt ? `<p class="small portal-proc"><b>${esc(cal.proc.rotulo)}:</b> ${esc(procTxt)}</p>` : ''}
          </div>
          <img src="${LOGO}" alt="">
        </section>
        ${recado ? `<section class="portal-recado" aria-label="Recado da equipe"><p class="label">Recado da equipe</p><p>${esc(recado)}</p></section>` : ''}
        <section class="card portal-hoje" data-sec="hoje" aria-labelledby="h-hoje">
          <div class="portal-hoje-tit"><h2 id="h-hoje">Hoje</h2>${dHoje && dHoje.itens.length ? `<span class="chip ${R.hojeFeitas === R.hojeTotal ? 'ok' : ''}" id="hoje-conta">${R.hojeFeitas} de ${R.hojeTotal} ${R.hojeTotal === 1 ? 'feita' : 'feitas'}</span>` : ''}</div>
          ${hojeHTML}
        </section>
        ${R.semMarcar ? `<div class="alert" role="note"><p>${R.semMarcar === 1 ? 'Uma medicação de dias anteriores está sem marcação' : `${R.semMarcar} medicações de dias anteriores estão sem marcação`}. Se você já usou, marque no calendário; se esqueceu, avise a equipe.</p></div>` : ''}
        ${proximosHTML(cal, R)}
        <h2 class="rule" id="calendario">Seu calendário</h2>
        <p class="small muted portal-cal-dica">Marque cada medicação depois de usar. Se esquecer de marcar na hora, pode marcar depois.</p>
        ${cal.obs ? `<p class="small portal-obs"><b>Observação:</b> ${esc(cal.obs)}</p>` : ''}
        <div data-sec="cal">${CAL.htmlDias(cal, { marcacoes: marc, notas, hoje, futuroDesativado: true, rotuloNota: 'Sua anotação' })}</div>
        ${(I.etapas || []).length ? `<h2 class="rule">Etapas do tratamento</h2><div class="etapas-previa portal-etapas" style="--por:${Math.max(1, Math.ceil(I.etapas.length / Math.ceil(I.etapas.length / 5)))}">${I.etapas.map((e, k) => `<div class="etapa-p"><span class="etapa-bola">${icone(e.icone)}<b>${k + 1}</b></span><span>${esc(e.texto)}</span></div>`).join('')}</div>` : ''}
        ${(I.cuidados || []).length ? `<details class="card portal-cuidados"><summary><h2>Cuidados durante o tratamento</h2></summary><ul class="ac-cuidados">${I.cuidados.map(c => `<li><span class="etapa-ic">${icone(c.icone)}</span><span><b>${esc(c.titulo)}</b><span>${esc(c.texto)}</span></span></li>`).join('')}</ul></details>` : ''}
        ${contatosHTML(I.contatos)}
        <p class="small muted portal-rodape">Página pessoal${nome ? ' de ' + esc(nome) : ''} · ${esc(I.medica || MARCA_NOME)}${atualizado ? ` · plano atualizado pela equipe em ${pad(atualizado.getDate())}/${pad(atualizado.getMonth() + 1)} às ${pad(atualizado.getHours())}h${pad(atualizado.getMinutes())}` : ''}.</p>
      </main>`;
    ligarPainel();
    if (entrou) { const h = $('#main'); if (h) h.focus({ preventScroll: true }); window.scrollTo(0, 0); }
  }

  function ligarPainel() {
    $('[data-x="sair"]').addEventListener('click', async () => {
      try { await DB.portal.sair(token); } catch (e) { /* sai mesmo assim */ }
      esquecerToken(); token = ''; D = null; telaPin();
    });
    $('#main').addEventListener('click', async e => {
      const b = e.target.closest('button[data-chave]'); if (!b || b.disabled) return;
      const caixa = b.closest('[data-sec]'); const chave = b.dataset.chave, sec = caixa ? caixa.dataset.sec : '';
      const feito = b.getAttribute('aria-pressed') !== 'true';
      const antes = D.marcacoes || {};
      D.marcacoes = { ...antes }; if (feito) D.marcacoes[chave] = { em: new Date().toISOString(), por: 'paciente' }; else delete D.marcacoes[chave];
      redesenhar(sec, chave);
      try {
        const r = await DB.portal.marcar(token, chave, feito);
        if (r.erro === 'sessao') return sessaoTerminou();
        if (r.erro) throw new Error('Não foi possível marcar. Tente de novo.');
        D.marcacoes = r.marcacoes || D.marcacoes; redesenhar(sec, chave);
        if (feito) toast('Marcado. Obrigada!');
      } catch (er) { D.marcacoes = antes; redesenhar(sec, chave); /^Sem conex/.test(er.message) ? semConexao() : toast(er.message, true); }
    });
    const fn = $('#f-nota');
    if (fn) fn.addEventListener('submit', async e => {
      e.preventDefault(); const btn = fn.querySelector('button'); btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
      try {
        const r = await DB.portal.nota(token, CAL.isoHoje(), $('#nota-hoje').value);
        if (r.erro === 'sessao') return sessaoTerminou();
        if (r.erro) throw new Error('Não foi possível salvar a anotação.');
        D.notas = r.notas || {}; toast('Anotação salva. A equipe vai ver.');
        redesenhar('', '');
      } catch (er) { toast(er.message, true); }
      finally { if (btn.isConnected) { btn.removeAttribute('aria-busy'); btn.disabled = false; } }
    });
  }
  // redesenha mantendo a rolagem e o foco no mesmo botão
  function redesenhar(sec, chave) {
    const y = window.scrollY; const nota = $('#nota-hoje'); const rascunho = nota && document.activeElement === nota ? nota.value : null;
    painel(false); window.scrollTo(0, y);
    if (rascunho !== null) { const n = $('#nota-hoje'); if (n) { n.value = rascunho; n.focus({ preventScroll: true }); } }
    if (chave) { const b = $(`[data-sec="${sec}"] [data-chave="${CSS.escape(chave)}"]`) || $(`[data-chave="${CSS.escape(chave)}"]`); if (b) b.focus({ preventScroll: true }); }
  }
  // a equipe trocou o link: quem já estava conectada vai para o endereço novo
  function linkMudou() {
    if (!D || !D.slug || D.slug === slug) return false;
    try { const lembrar = !!localStorage.getItem(CHAVE); esquecerToken(); (lembrar ? localStorage : sessionStorage).setItem('apv-acomp-' + D.slug, token); } catch (e) { /* segue sem guardar */ }
    location.replace(new URL(D.slug, location.href).href);
    return true;
  }
  function sessaoTerminou() { esquecerToken(); token = ''; D = null; telaPin('Sua sessão terminou. Digite de novo os números do CPF.'); }

  async function recarregar() {
    if (!token || Date.now() - carregadoEm < 20000) return;
    try {
      const r = await DB.portal.dados(token);
      if (r.dados) { D = r.dados; carregadoEm = Date.now(); if (linkMudou()) return; if (!document.activeElement || !document.activeElement.matches('textarea')) redesenhar('', ''); }
      else if (r.erro === 'sessao') sessaoTerminou();
    } catch (e) { /* tenta de novo na próxima vez */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recarregar(); });

  async function iniciar() {
    if (!slug) return semLink();
    token = lerToken();
    if (token) {
      root.innerHTML = `<main class="auth portal-entrar" id="main"><div class="box">${marca}<p class="muted" role="status">Carregando o seu acompanhamento…</p></div></main>`;
      try {
        const r = await DB.portal.dados(token);
        if (r.dados) { D = r.dados; carregadoEm = Date.now(); if (linkMudou()) return; return painel(true); }
      } catch (e) { telaPin(e.message || ''); return; }
      esquecerToken(); token = '';
    }
    telaPin();
  }
  iniciar();
})();
