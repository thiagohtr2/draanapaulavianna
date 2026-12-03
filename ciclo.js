/* =====================================================================
   Calendário do ciclo para o acompanhamento online — o mesmo na página
   da paciente (portal.js) e na tela da médica (app.js).
   A partir do ciclo (formato de registro.ciclo_tratamento) monta os dias,
   as doses de cada dia, a reta final, os controles e o procedimento.
   Cada dose tem uma chave estável para marcar: "AAAA-MM-DD|medicacao|HH:MM"
   (sem o Dia 01 definido: "dN|medicacao|HH:MM").
   ===================================================================== */
(function () {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const clean = s => String(s == null ? '' : s).replace(/\r/g, '').trim();
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SEM = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];
  const SEM_LONGO = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const dLocal = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null; };
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const isoHoje = (ref = new Date()) => iso(ref);
  const somaDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const difDias = (a, b) => Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate(), 12) - new Date(a.getFullYear(), a.getMonth(), a.getDate(), 12)) / 864e5);
  const hora = h => { const m = /^(\d{1,2}):(\d{2})/.exec(clean(h)); return m ? `${pad(m[1])}:${m[2]}` : ''; };
  const horaTxt = h => (hora(h) ? hora(h).replace(':', 'h') : '');
  const diaCurto = d => (d ? `${SEM[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : '');
  const diaLongo = d => (d ? `${SEM_LONGO[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]}` : '');
  const chaveTxt = s => clean(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';
  const RE_GATILHO = /ovidrel|gonapeptyl|gatilho|hcg|choriomon|triptorrelina|decapeptyl|leuprorrelina/i;

  /**
   * cal = { inicio, n (dias do calendário de medicações), dias: [{ n, data, id, itens, controles, proc }],
   *         proc: { d, hora, aDefinir, rotulo }, controles, finais, semDia (reta final fora dos dias) }
   */
  // fora da fertilidade (modo geral), sem procedimento: o calendário vai até o último dia das medicações
  // (só quando todas têm o “ao dia”; senão vale o padrão de 14 dias)
  function ultimoDiaMeds(ci) {
    if (!ci || ci.modo !== 'geral') return 0;
    const meds = (ci.meds || []).filter(m => clean(m.nome));
    if (!meds.length || meds.some(m => !(parseInt(m.ate, 10) > 0))) return 0;
    return Math.max(...meds.map(m => Math.max(parseInt(m.de, 10) || 1, parseInt(m.ate, 10))));
  }
  function montar(ci, { rotuloProc = 'Procedimento' } = {}) {
    ci = ci || {};
    const inicio = dLocal(ci.inicio);
    const pr = ci.procedimento || {};
    const procDia = pr.a_definir ? null : dLocal(pr.data);
    let n = parseInt(ci.dias, 10);
    if (!(n > 0)) n = inicio && procDia && procDia >= inicio ? difDias(inicio, procDia) + 1 : ultimoDiaMeds(ci) || 14;
    n = Math.max(1, Math.min(35, n));
    const meds = (ci.meds || []).filter(m => clean(m.nome)).map(m => {
      let de = parseInt(m.de, 10) || 1, ate = parseInt(m.ate, 10) || n; if (ate < de) [de, ate] = [ate, de];
      return { nome: clean(m.nome), dose: clean(m.dose), via: clean(m.via), hora: hora(m.horario), de, ate };
    });
    const finais = (ci.final || []).filter(f => clean(f.med)).map(f => ({ nome: clean(f.med), via: clean(f.via), d: dLocal(f.data), hora: hora(f.hora), gatilho: RE_GATILHO.test(f.med) }));
    const controles = (ci.controles || []).map(c => ({ d: dLocal(c.data), hora: hora(c.hora), us: c.us !== false, sangue: !!c.sangue })).filter(c => c.d)
      .sort((a, b) => a.d - b.d || a.hora.localeCompare(b.hora));
    // os dias vão do Dia 01 até o último dia das medicações, da reta final, dos controles ou do procedimento
    let total = n;
    if (inicio) [...finais.map(f => f.d), ...controles.map(c => c.d), procDia].filter(Boolean).forEach(d => { const k = difDias(inicio, d) + 1; if (k > total && k <= 45) total = k; });
    const dias = [];
    for (let k = 1; k <= total; k++) {
      const data = inicio ? somaDias(inicio, k - 1) : null; const id = data ? iso(data) : 'd' + k;
      const usadas = new Set();
      const chave = base => { let c = base, i = 2; while (usadas.has(c)) c = `${base}-${i++}`; usadas.add(c); return c; };
      const itens = meds.filter(m => k >= m.de && k <= m.ate && k <= n)
        .map(m => ({ tipo: 'med', nome: m.nome, dose: m.dose, via: m.via, hora: m.hora, gatilho: false, base: `${id}|${chaveTxt(m.nome)}|${m.hora}` }));
      if (data) finais.filter(f => f.d && iso(f.d) === id).forEach(f => itens.push({ tipo: 'final', nome: f.nome, dose: '', via: f.via, hora: f.hora, gatilho: f.gatilho, base: `${id}|f-${chaveTxt(f.nome)}|${f.hora}` }));
      itens.sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
      itens.forEach(it => { it.chave = chave(it.base); delete it.base; });
      dias.push({ n: k, data, id, itens, controles: data ? controles.filter(c => iso(c.d) === id) : [], proc: !!(data && procDia && iso(procDia) === id) });
    }
    const dentro = d => inicio && d && difDias(inicio, d) >= 0 && difDias(inicio, d) < total;
    return {
      inicio, n, total, dias, controles, finais, protocolo: clean(ci.protocolo), obs: clean(ci.obs),
      proc: { d: procDia, hora: hora(pr.hora), aDefinir: !procDia && !!pr.a_definir, rotulo: rotuloProc },
      semDia: finais.filter(f => !dentro(f.d))
    };
  }

  // situação até hoje: doses de hoje, doses de dias passados sem marcação, próximo compromisso
  function resumo(cal, marc, ref = new Date()) {
    marc = marc || {}; const h = iso(ref);
    const diaHoje = cal.dias.find(d => d.id === h) || null;
    let semMarcar = 0, feitas = 0, ate = 0;
    cal.dias.forEach(d => { if (!d.data || d.id > h) return; d.itens.forEach(it => { ate++; if (marc[it.chave]) feitas++; else if (d.id < h) semMarcar++; }); });
    const hojeItens = diaHoje ? diaHoje.itens : [];
    const proximos = [];
    cal.dias.forEach(d => {
      if (!d.data || d.id < h) return;
      d.controles.forEach(c => proximos.push({ d: d.data, id: d.id, hora: c.hora, tipo: 'controle', us: c.us, sangue: c.sangue }));
      d.itens.filter(it => it.tipo === 'final').forEach(it => proximos.push({ d: d.data, id: d.id, hora: it.hora, tipo: 'final', nome: it.nome, gatilho: it.gatilho }));
      if (d.proc) proximos.push({ d: d.data, id: d.id, hora: cal.proc.hora, tipo: 'proc' });
    });
    proximos.sort((a, b) => a.id.localeCompare(b.id) || (a.hora || '99').localeCompare(b.hora || '99'));
    return { diaHoje, hojeFeitas: hojeItens.filter(i => marc[i.chave]).length, hojeTotal: hojeItens.length, semMarcar, feitas, ate, proximos, ultimoDia: cal.dias.length ? cal.dias[cal.dias.length - 1] : null };
  }

  const icone = nome => (window.DocumentosPDF && window.DocumentosPDF.iconeSVG ? window.DocumentosPDF.iconeSVG(nome) : '');
  const CHECK = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M5 12.6l4.3 4.3L19 7.2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const quando = (em, ref = new Date()) => {
    const d = new Date(em); if (isNaN(d)) return '';
    const h = `${pad(d.getHours())}h${pad(d.getMinutes())}`;
    return iso(d) === iso(ref) ? `hoje às ${h}` : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} às ${h}`;
  };
  const controleTxt = c => [c.us ? 'Ultrassom' : '', c.sangue ? (c.us ? 'exame de sangue' : 'Exame de sangue') : ''].filter(Boolean).join(' e ') || 'Controle';

  // uma dose: botão que a paciente toca depois de usar
  function htmlDose(it, marc, { desativado = false } = {}) {
    const m = (marc || {})[it.chave]; const feito = !!m;
    const det = [it.dose, horaTxt(it.hora), it.via ? it.via.toLowerCase() : ''].filter(Boolean).join(' · ');
    return `<li><button type="button" class="ac-dose${feito ? ' feito' : ''}${it.gatilho ? ' gatilho' : ''}" data-chave="${esc(it.chave)}" aria-pressed="${feito}" ${desativado ? 'disabled' : ''}>
      <span class="ac-check" aria-hidden="true">${CHECK}</span>
      <span class="ac-dose-txt"><b>${esc(it.nome)}</b>${det ? `<span class="ac-dose-det">${esc(det)}</span>` : ''}${feito ? `<span class="ac-dose-feito">Feito ${esc(quando(m.em))}${m.por === 'medica' ? ' · marcado pela equipe' : ''}</span>` : it.gatilho ? '<span class="ac-dose-alerta">No horário exato</span>' : ''}</span>
    </button></li>`;
  }
  // compromissos do dia (controles e procedimento)
  function htmlEventos(d, cal) {
    const ev = d.controles.map(c => `<li>${icone(c.us ? 'ultrassom' : 'exames')}<span>${esc(controleTxt(c))}${c.hora ? ` às ${horaTxt(c.hora)}` : ''}</span></li>`);
    if (d.proc) ev.push(`<li class="ac-ev-proc">${icone('puncao')}<span>${esc(cal.proc.rotulo)}${cal.proc.hora ? ` às ${horaTxt(cal.proc.hora)}` : ''}</span></li>`);
    return ev.length ? `<ul class="ac-eventos">${ev.join('')}</ul>` : '';
  }
  /**
   * Os dias do ciclo, um cartão por dia. opts: { marcacoes, notas, hoje (AAAA-MM-DD), futuroDesativado, rotuloNota }
   */
  function htmlDias(cal, { marcacoes = {}, notas = {}, hoje = isoHoje(), futuroDesativado = false, rotuloNota = 'Anotação da paciente' } = {}) {
    return `<ol class="ac-dias">${cal.dias.map(d => {
      const quandoDia = !d.data ? '' : d.id === hoje ? 'hoje' : d.id < hoje ? 'passado' : 'futuro';
      const faltam = d.itens.filter(it => !marcacoes[it.chave]).length;
      const sit = quandoDia === 'passado' && d.itens.length ? (faltam ? `<span class="chip warn">${faltam === 1 ? 'Falta 1' : `Faltam ${faltam}`}</span>` : '<span class="chip ok">Tudo feito</span>') : '';
      const gat = d.itens.some(it => it.gatilho);
      const nota = (notas[d.id] || {}).texto;
      return `<li class="ac-dia ${quandoDia}${d.proc ? ' proc' : ''}" id="ac-dia-${esc(d.id)}" data-dia="${esc(d.id)}">
        <div class="ac-dia-head"><span class="ac-dia-n">Dia ${pad(d.n)}</span>${d.data ? `<span class="ac-dia-data">${esc(diaCurto(d.data))}</span>` : ''}${quandoDia === 'hoje' ? '<span class="chip ac-chip-hoje">Hoje</span>' : ''}${gat ? '<span class="chip ac-chip-gat">Gatilho</span>' : ''}${sit}</div>
        ${htmlEventos(d, cal)}
        ${d.itens.length ? `<ul class="ac-doses">${d.itens.map(it => htmlDose(it, marcacoes, { desativado: futuroDesativado && quandoDia === 'futuro' })).join('')}</ul>` : (d.controles.length || d.proc ? '' : '<p class="small muted">Sem medicação neste dia.</p>')}
        ${nota ? `<p class="ac-nota"><b>${esc(rotuloNota)}:</b> ${esc(nota)}</p>` : ''}
      </li>`;
    }).join('')}</ol>`;
  }

  window.CicloCalendario = { montar, ultimoDiaMeds, resumo, htmlDias, htmlDose, htmlEventos, iso, isoHoje, dLocal, diaCurto, diaLongo, horaTxt, quando, controleTxt, chaveTxt, icone, CHECK, esc };
})();
