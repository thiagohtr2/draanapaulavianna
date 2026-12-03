"""Auditoria de layout: procura elementos sobrepostos, textos cortados, conteúdo vazando de cartões
e rolagem horizontal, em todas as telas e diálogos principais, em 7 larguras (320 a 1920 px).

    python testes/sobreposicao.py            # todas as larguras
    python testes/sobreposicao.py 390 1366   # só algumas
"""
import asyncio, sys, json
from playwright.async_api import async_playwright
from comum import servidor, navegador, nova_pagina, entrar_demo, LARGURAS

DETECT = r"""(root) => {
  root = root ? document.querySelector(root) : document.body;
  const SEL = 'button, a, input, select, textarea, .label, .field > span, .chip, .area-selo, .hist-ant, .hist-ult b, .valor, .stat b, .resumo-prod li > *, .fat-dica, h1, h2, h3, p, img, .avatar, .title, .meta > span, .num, summary h2, dt, dd, .savestate, .stat span';
  const vis = e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && !e.closest('.sr-only') && !e.closest('[hidden]') && !e.closest('details:not([open]) > :not(summary)'); };
  const layer = e => { let p = e; while (p && p !== document.body) { const cs = getComputedStyle(p); if (cs.position === 'fixed' || cs.position === 'sticky' || p.tagName === 'DIALOG') return p; p = p.parentElement; } return null; };
  const els = [...root.querySelectorAll(SEL)].filter(vis);
  const clip = e => { let r = e.getBoundingClientRect(); r = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; let p = e.parentElement; while (p && p !== document.body) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowY + cs.overflowX)) { const q = p.getBoundingClientRect(); r = { left: Math.max(r.left, q.left), top: Math.max(r.top, q.top), right: Math.min(r.right, q.right), bottom: Math.min(r.bottom, q.bottom) }; } p = p.parentElement; } return r; };
  const rects = els.map(clip), lay = els.map(layer);
  const name = e => (e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0,2).join('.') : '') + ' "' + (e.textContent || e.value || e.alt || '').trim().slice(0, 28) + '"');
  const out = [];
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    const a = els[i], b = els[j]; if (lay[i] !== lay[j] || a.contains(b) || b.contains(a)) continue;
    const r = rects[i], s = rects[j];
    const w = Math.min(r.right, s.right) - Math.max(r.left, s.left), h = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
    if (w > 1 && h > 1) out.push('SOBREPÕE: ' + name(a) + '  x  ' + name(b) + ` (${Math.round(w)}x${Math.round(h)})`);
  }
  for (const e of els) {
    if (e.matches('button, .chip, .btn, .title, h1, h2, h3, .label, .field > span, .stat b, .valor') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible') out.push('CORTADO: ' + name(e));
    const p = e.closest('.card, .row, .rx, dialog .dlg, .pad-item, .summary-card, .orc-item, .assin-box, .orc-total, .area-selo');
    // (o que está dentro de uma faixa que desliza para o lado conta só a parte visível)
    if (p && p !== e) { const pr = p.getBoundingClientRect(), r = rects[els.indexOf(e)]; if (r.right > r.left && (r.right > pr.right + 1 || r.left < pr.left - 1)) out.push('VAZA DO CARTÃO: ' + name(e)); }
  }
  const W = document.documentElement.clientWidth; if (document.documentElement.scrollWidth > W) out.push('ROLAGEM HORIZONTAL ' + document.documentElement.scrollWidth + '>' + W);
  return [...new Set(out)];
}"""


async def main(larguras):
    rel = {}
    with servidor() as BASE:
        async with async_playwright() as p:
            b = await navegador(p)
            for w in larguras:
                pg = await nova_pagina(b, w, 900)
                async def chk(nome, root=None, pagina=None):
                    q = pagina or pg
                    await q.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove())")
                    r = await q.evaluate(DETECT, root)
                    if r: rel[nome] = r
                esc = lambda: pg.keyboard.press('Escape')
                await entrar_demo(pg, BASE)
                cs = await pg.evaluate("DB.consultas.list()")
                rasc = [c['id'] for c in cs if c['status'] == 'rascunho'][0]
                fin = [c['id'] for c in cs if c['status'] == 'finalizada'][0]
                ps = await pg.evaluate("DB.pacientes.list()")
                for r in ['#inicio', '#pacientes', '#modelos', '#clinicas', '#perfil', '#valores', '#producao', '#financeiro', '#paciente-' + ps[2]['id'], '#consulta-' + rasc, '#consulta-' + fin]:
                    await pg.goto(BASE + r); await pg.wait_for_timeout(400); await chk(f'{w} {r[:20]}')
                for tm in ['medicamentos', 'prescricao', 'exames', 'atestado', 'orientacao', 'ciclo', 'etapas', 'livreto', 'orcamento', 'texto']:
                    await pg.goto(BASE + '#modelos'); await pg.wait_for_timeout(250); await pg.click(f'[data-tm="{tm}"]'); await pg.wait_for_timeout(200); await chk(f'{w} modelos-{tm}')
                    if tm != 'medicamentos':
                        await pg.click('[data-mid] >> nth=0'); await pg.wait_for_timeout(300); await chk(f'{w} dlg-modelo-{tm}', 'dialog'); await esc(); await pg.wait_for_timeout(150)
                await pg.goto(BASE + '#producao'); await pg.wait_for_timeout(300)
                for per in ['ano', 'pers']:
                    await pg.click(f'[data-pp="{per}"]'); await pg.wait_for_timeout(200); await chk(f'{w} producao-{per}')
                await pg.goto(BASE + '#valores'); await pg.wait_for_timeout(300); await pg.click('[data-vid] >> nth=0'); await pg.wait_for_timeout(300); await chk(f'{w} dlg-valor', 'dialog'); await esc(); await pg.wait_for_timeout(150)
                await pg.goto(BASE + '#consulta-' + fin); await pg.wait_for_timeout(400)
                await pg.click('[data-x="fat-editar"]'); await pg.wait_for_timeout(300); await chk(f'{w} dlg-faturamento', 'dialog'); await esc(); await pg.wait_for_timeout(150)
                # anotações anteriores: outras áreas, adendo e palavra comprida
                gin = await pg.evaluate("""rasc => DB.consultas.get(rasc).then(async c => {
                  const fins = (await DB.consultas.list({ pacienteId: c.paciente_id })).filter(x => x.status === 'finalizada');
                  await DB.consultas.adendo(fins[0].id, 'Resultado do exame: ' + 'A'.repeat(90) + ' sem alterações.');
                  return DB.consultas.save({ paciente_id: c.paciente_id, clinica_id: c.clinica_id, tipo: 'Retorno', area: 'Ginecológica', plano: 'Particular', data: new Date().toISOString(), status: 'rascunho', registro: { anotacoes: 'Retorno.' }, prescricao: [], exames: [], orientacoes: '', adendos: [] });
                }).then(x => x.id)""", rasc)
                await pg.goto(BASE + '#consulta-' + gin); await pg.wait_for_timeout(500)
                await pg.click('#anot-ant summary'); await pg.wait_for_timeout(150)
                await pg.check('#anot-ant [data-ant-outras]'); await pg.wait_for_timeout(150)
                await chk(f'{w} consulta-anteriores', '#s-anot')
                await pg.evaluate(f"DB.consultas.remove('{gin}')")
                await pg.goto(BASE + '#consulta-' + rasc); await pg.wait_for_timeout(400)
                await chk(f'{w} consulta-anteriores-area', '#s-anot')
                for tp, mod in [('orientacoes', 'Transfer'), ('orcamento', 'FIV')]:
                    await pg.click(f'[data-x="doc-novo"][data-tipo="{tp}"]'); await pg.wait_for_timeout(250)
                    if await pg.locator('dialog[open]').count(): await pg.click('dialog[open] .btn-danger'); await pg.wait_for_timeout(250)
                    await pg.click('#doc-editor [data-ed="usar-modelo"]'); await pg.wait_for_timeout(250)
                    await pg.click(f'dialog[open] #em-l [data-id] >> text={mod}'); await pg.wait_for_timeout(400)
                    await chk(f'{w} editor-{tp}', '#doc-editor')
                await pg.click('[data-x="doc-novo"][data-tipo="receita"]'); await pg.wait_for_timeout(250)
                if await pg.locator('dialog[open]').count(): await pg.click('dialog[open] .btn-danger'); await pg.wait_for_timeout(250)
                await pg.check('#doc-editor [data-e="assinar"]'); await chk(f'{w} editor-receita-assinar', '#doc-editor')
                await chk(f'{w} ciclo-e-livreto', '#s-ciclo')
                await pg.click('#ciclo-corpo [data-cx="padrao-usar"]'); await pg.wait_for_timeout(300); await pg.click('dialog[open] #em-l [data-id] >> nth=0'); await pg.wait_for_timeout(300)
                if await pg.locator('dialog[open] [data-ok]:has-text("Substituir")').count(): await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(300)
                await chk(f'{w} dlg-dia01', 'dialog'); await esc(); await pg.wait_for_timeout(150)
                pac = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>c.paciente_id)")
                await pg.goto(BASE + '#paciente-' + pac); await pg.wait_for_timeout(400)
                await pg.click('[data-aba="docs"]'); await pg.wait_for_timeout(200); await pg.click('[data-x="novo-doc"]'); await pg.wait_for_timeout(250); await pg.click('dialog[open] [data-nd="livreto"]'); await pg.wait_for_timeout(600)
                await chk(f'{w} dlg-livreto', 'dialog'); await esc(); await pg.wait_for_timeout(150)
                # acompanhamento online: ficha, tela da médica, Início e a página da paciente (PIN e painel)
                await pg.goto(BASE + '#paciente-' + pac); await pg.wait_for_timeout(500); await chk(f'{w} ficha-acomp-sem-link', '#acomp-card')
                await pg.evaluate("""rasc => DB.consultas.get(rasc).then(c => {
                  const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
                  const ci = { ...c.registro.ciclo_tratamento, inicio: d(-3), dias: '', controles: [{ data: d(1), hora: '08:30', us: true, sangue: true }, { data: d(3), hora: '08:30', us: true, sangue: false }],
                    final: [{ med: 'Ovidrel 250 mcg', via: 'Subcutânea', data: d(6), hora: '20:00' }, { med: 'Azitromicina 1 g (1 comprimido) ou 500 mg (2 comprimidos), após o jantar', via: 'Oral', data: d(7), hora: '20:00' }],
                    meds: [{ nome: 'Gonal-f', dose: '225 UI', via: 'Subcutânea', horario: '20:00', de: 1, ate: 9 }, { nome: 'Menopur', dose: '75 UI', via: 'Subcutânea', horario: '20:00', de: 1, ate: 9 }, { nome: 'Cetrotide', dose: '0,25 mg', via: 'Subcutânea', horario: '08:00', de: 5, ate: 9 }],
                    procedimento: { data: d(8), hora: '08:00' }, obs: 'Traga os exames de sangue a todos os controles.' };
                  return DB.consultas.save({ ...c, registro: { ...c.registro, ciclo_tratamento: ci } });
                })""", rasc)
                await pg.goto(BASE + '#consulta-' + rasc); await pg.reload(); await pg.wait_for_timeout(700)
                await pg.click('[data-x="acomp-publicar"]'); await pg.wait_for_timeout(900); await chk(f'{w} consulta-acomp', '#s-ciclo')
                await pg.goto(BASE + '#paciente-' + pac); await pg.wait_for_timeout(600); await chk(f'{w} ficha-acomp')
                raiz = BASE.rsplit('/', 1)[0] + '/'
                pp = await pg.context.new_page(); pp.on('pageerror', lambda e: pg.erros.append('paciente: ' + str(e)))
                await pp.goto(raiz + 'marianasl'); await pp.wait_for_timeout(700); await chk(f'{w} paciente-pin', None, pp)
                await pp.fill('#pin', '000000'); await pp.press('#pin', 'Enter'); await pp.wait_for_timeout(500); await chk(f'{w} paciente-pin-errado', None, pp)
                await pp.fill('#pin', '529982'); await pp.press('#pin', 'Enter'); await pp.wait_for_timeout(900)
                await pp.click('[data-sec="hoje"] .ac-dose >> nth=0'); await pp.wait_for_timeout(500)
                await pp.fill('#nota-hoje', 'Leve cólica à noite, apliquei às 20h10.'); await pp.click('#f-nota button[type=submit]'); await pp.wait_for_timeout(500)
                await pp.click('.portal-cuidados summary'); await pp.wait_for_timeout(200); await chk(f'{w} paciente-painel', None, pp)
                await pg.goto(BASE + '#acompanhamento-' + pac); await pg.wait_for_timeout(700)
                await pg.fill('#ac-recado', 'A partir de hoje, Gonal-f 150 UI. Ultrassom amanhã às 8h30.'); await pg.wait_for_timeout(1300)
                await pg.click('#ac-plano summary'); await pg.wait_for_timeout(300); await chk(f'{w} acompanhamento-medica')
                await pg.click('[data-x="ac-trocar-link"]'); await pg.wait_for_timeout(300); await chk(f'{w} dlg-trocar-link', 'dialog'); await esc(); await pg.wait_for_timeout(150)
                await pp.reload(); await pp.wait_for_timeout(900); await chk(f'{w} paciente-painel-recado', None, pp)
                await pp.close()
                await pg.goto(BASE + '#inicio'); await pg.wait_for_timeout(500); await chk(f'{w} inicio-com-acomp')
                # acompanhamento fora da fertilidade: cartão na consulta de ginecologia e plano geral
                ju = await pg.evaluate("DB.pacientes.list().then(l => l.find(p => p.nome.startsWith('Juliana')).id)")
                clin = await pg.evaluate("DB.clinicas.list().then(l => l[0].id)")
                cg = await pg.evaluate(f"""DB.consultas.save({{paciente_id:'{ju}', clinica_id:'{clin}', tipo:'Retorno', area:'Ginecológica', plano:'Particular', data:new Date().toISOString(), status:'rascunho', registro:{{anotacoes:''}}, prescricao:[], exames:[], orientacoes:'', adendos:[]}}).then(c => c.id)""")
                await pg.goto(BASE + '#consulta-' + cg); await pg.wait_for_timeout(800); await chk(f'{w} consulta-gineco-acomp', '#acomp-consulta')
                await pg.click('#acomp-consulta [data-x="acomp-criar"]'); await pg.wait_for_timeout(1200); await chk(f'{w} acompanhamento-geral-vazio')
                await pg.click('#ac-plano [data-cx="med-add"]'); await pg.wait_for_timeout(300); await pg.fill('#acp-mn-0', 'Metronidazol 250 mg'); await pg.wait_for_timeout(1200)
                await chk(f'{w} acompanhamento-geral')
                await pg.goto(BASE + '#paciente-' + ps[2]['id']); await pg.wait_for_timeout(400)
                await pg.click('main .card [data-x="nova"]'); await pg.wait_for_timeout(500); await chk(f'{w} dlg-nova-consulta', 'dialog'); await esc(); await pg.wait_for_timeout(150)
                await pg.click('[data-aba="docs"]'); await pg.wait_for_timeout(200); await chk(f'{w} ficha-documentos')
                await pg.click('[data-x="juntar-docs"]'); await pg.wait_for_timeout(250); await chk(f'{w} dlg-juntar', 'dialog'); await esc(); await pg.wait_for_timeout(150)
                await pg.click('[data-x="enviar-docs"]'); await pg.wait_for_timeout(300); await chk(f'{w} dlg-enviar', 'dialog'); await esc()
                if pg.erros: rel[f'{w} ERROS JS'] = pg.erros
                await pg.context.close()
            await b.close()
    print(json.dumps(rel, ensure_ascii=False, indent=1))
    print(f'telas com problema: {len(rel)}')
    sys.exit(1 if rel else 0)

if __name__ == '__main__':
    asyncio.run(main([int(x) for x in sys.argv[1:]] or LARGURAS))
