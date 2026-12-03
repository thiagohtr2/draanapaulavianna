"""Testes de ponta a ponta dos fluxos principais, no modo demonstração.

    python testes/fluxos.py          # celular (390 px) e computador (1366 px)
    python testes/fluxos.py 390      # só uma largura
"""
import asyncio, sys
from playwright.async_api import async_playwright
from comum import servidor, navegador, nova_pagina, entrar_demo, Placar

T = Placar()

async def dlg_titulo(pg):
    await pg.wait_for_timeout(900)
    return (await pg.locator('dialog[open] h2').last.text_content()) if await pg.locator('dialog[open]').count() else None

async def fechar(pg):
    for _ in range(8):
        if not await pg.locator('dialog[open]').count(): return
        x = pg.locator('dialog[open] .dlg-head [data-close]').last
        if await x.count(): await x.click()
        else: await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(300)

async def rodar(b, BASE, W):
    print(f'\n== {W} px ==')
    pg = await nova_pagina(b, W, 900, accept_downloads=True)
    await entrar_demo(pg, BASE)
    T.check('R$' not in await pg.text_content('#main') and 'Consultas hoje' in await pg.text_content('.stats-inicio .stat-dest'), 'Início sem valores em R$: o destaque mostra as consultas')
    await pg.click('[data-nav="financeiro"]:visible'); await pg.wait_for_timeout(600)
    T.check('Financeiro' in await pg.text_content('main h1') and await pg.inner_text('.abas-fin a[aria-current="page"]') == 'Produção' and await pg.locator('.prod-stats').count() == 1, 'aba Financeiro no menu abre a produção')
    await pg.click('.abas-fin a[href="#valores"]'); await pg.wait_for_timeout(500)
    T.check(await pg.locator('[data-nav="financeiro"][aria-current="page"]').count() >= 1 and await pg.locator('.page-head [data-x="novo"]').count() == 1, 'Financeiro: a aba “Tabela de valores” fica dentro do Financeiro')

    # ---- pacientes: área, retornos, filtros
    await pg.goto(BASE + '#pacientes'); await pg.wait_for_timeout(500)
    linha = (await pg.locator('#lista-p .row:has-text("Mariana")').inner_text()).replace('\n', ' ')
    T.check('Fertilidade' in linha and '2º retorno' in linha and 'Antes:' in linha, 'lista mostra área, nº do retorno e consultas anteriores', linha[:120])
    await pg.select_option('#f-area', 'Fertilidade'); await pg.wait_for_timeout(200)
    T.check(await pg.locator('#lista-p .row').count() == 1, 'filtro por área')
    await pg.select_option('#f-area', ''); await pg.fill('#busca', 'fertil'); await pg.wait_for_timeout(200)
    T.check(await pg.locator('#lista-p .row').count() == 1, 'busca pela área'); await pg.fill('#busca', '')

    # ---- nova consulta: sugestão de área e retorno
    await pg.click('#lista-p .row:has-text("Mariana")'); await pg.wait_for_timeout(600)
    await pg.click('main .card [data-x="nova"]'); await pg.wait_for_timeout(600)
    dica = (await pg.text_content('#nc-dica')).strip()
    T.check('3º retorno' in dica and await pg.input_value('#nc-area') == 'Fertilidade', 'nova consulta sugere “Fertilidade · 3º retorno”', dica)
    await pg.select_option('#nc-area', 'Obstétrica (pré-natal)'); await pg.wait_for_timeout(150)
    T.check(await pg.input_value('#nc-tipo') == 'Primeira consulta', 'trocar de área sugere primeira consulta')
    await fechar(pg)

    # ---- consulta em andamento: faturamento
    cs = await pg.evaluate("DB.consultas.list()")
    rasc = [c['id'] for c in cs if c['status'] == 'rascunho'][0]
    await pg.goto(BASE + '#consulta-' + rasc); await pg.wait_for_timeout(700)
    # ---- um campo só para toda a consulta
    T.check(await pg.locator('#r-anot').count() == 1 and await pg.locator('#r-motivo, #r-hda, #r-ef, #r-eg, #r-res, #r-cond, #r-pa').count() == 0, 'consulta com um campo só para as anotações')
    # ---- anotações anteriores da mesma área, ao lado (tela larga) ou acima (celular) do campo
    ant = pg.locator('#anot-ant')
    itens = [x.replace('\n', ' ') for x in await ant.locator('.ant-item').all_inner_texts()]
    T.check(await ant.locator('details[open]').count() == 1 and 'Fertilidade · 2 consultas' in await ant.locator('summary').inner_text(), 'retorno mostra as anotações anteriores da mesma área, abertas')
    T.check(len(itens) == 2 and '1º retorno' in itens[0] and 'Indução da ovulação' in itens[0] and 'Primeira consulta' in itens[1] and 'Desejo de engravidar' in itens[1] and 'corrimento' not in ' '.join(itens),
            'anteriores: mais recente primeiro, com os campos das consultas antigas', ' / '.join(i[:60] for i in itens))
    ba, bt = await ant.bounding_box(), await pg.locator('#r-anot').bounding_box()
    T.check(ba['x'] > bt['x'] + bt['width'] - 1 if W >= 1200 else ba['y'] + ba['height'] <= bt['y'], 'anteriores ao lado do campo na tela larga e acima no celular', f"{ba} {bt}")
    await ant.locator('summary').click(); await pg.wait_for_timeout(150)
    T.check(await ant.locator('details[open]').count() == 0 and not await pg.evaluate("document.getElementById('anot-layout').classList.contains('com-ant')"), 'anteriores recolhem e o campo volta a ocupar a largura')
    await ant.locator('summary').click(); await pg.wait_for_timeout(150)
    # barra “Documentos / Finalizar consulta” presa embaixo, sem vão: colada no menu (celular) ou no fim da tela
    vaos = []
    for y in ('document.documentElement.scrollHeight / 2', 'document.documentElement.scrollHeight'):
        await pg.evaluate(f'window.scrollTo(0, {y})'); await pg.wait_for_timeout(200)
        bb = await pg.locator('.bottombar').bounding_box()
        fim = (await pg.locator('.bottomnav').bounding_box())['y'] if W < 1024 else 900
        vaos.append(round(fim - (bb['y'] + bb['height']), 1))
    T.check(all(abs(v) < 1 for v in vaos), 'barra de ações presa embaixo, sem vão por onde a página apareça', str(vaos))
    await pg.evaluate('window.scrollTo(0, 0)')
    await pg.click('[data-padrao="anotacoes"]'); await pg.wait_for_timeout(300)
    await pg.click('dialog[open] .pad-item:has-text("Exame ginecológico normal") [data-usar][data-modo="add"]'); await pg.wait_for_timeout(300)
    T.check('Exame ginecológico: Vulva e vagina' in await pg.input_value('#r-anot'), 'textos padrão antigos entram nas anotações, com o rótulo')
    await pg.fill('#r-anot', 'Retorno com exames.\nConduta: FIV.'); await pg.wait_for_timeout(1500)
    an = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>c.registro.anotacoes)")
    T.check(an == 'Retorno com exames.\nConduta: FIV.', 'anotações salvas no prontuário', repr(an))
    antiga = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>DB.consultas.save({{paciente_id:c.paciente_id, clinica_id:c.clinica_id, tipo:'Retorno', area:'Ginecológica', plano:'Particular', data:new Date().toISOString(), status:'rascunho', registro:{{motivo:'Dor pélvica.', pa:'120x80', exame_gineco:'Toque doloroso.', conduta:'USG.'}}, prescricao:[], exames:[], orientacoes:'', adendos:[]}})).then(x=>x.id)")
    await pg.goto(BASE + '#consulta-' + antiga); await pg.wait_for_timeout(1800)
    tx = await pg.input_value('#r-anot')
    tem_antigo = await pg.evaluate(f"DB.consultas.get('{antiga}').then(c=>'motivo' in c.registro)")
    T.check('Queixa: Dor pélvica.' in tx and 'PA 120x80' in tx and 'Conduta: USG.' in tx and not tem_antigo, 'rascunho antigo: campos reunidos nas anotações', tx.replace('\n', ' | '))
    # esta é de ginecologia: nenhuma anterior na área; as de fertilidade só se ela pedir
    sm = (await ant.locator('summary').inner_text()).replace('\n', ' ')
    T.check('Ginecologia · nenhuma' in sm and await ant.locator('details[open]').count() == 0, 'outra área: sem anotações anteriores dela, recolhido', sm)
    await ant.locator('summary').click(); await pg.wait_for_timeout(150)
    await ant.locator('[data-ant-outras]').check(); await pg.wait_for_timeout(150)
    itens = [x.replace('\n', ' ') for x in await ant.locator('.ant-item').all_inner_texts()]
    T.check(len(itens) == 3 and 'Fertilidade · 2º retorno' in itens[0] and 'Em andamento' in itens[0], '“Mostrar também as outras áreas” traz as de fertilidade, com a área', ' / '.join(i[:50] for i in itens))
    await pg.select_option('#c-area', 'Fertilidade'); await pg.wait_for_timeout(250)
    sm = (await ant.locator('summary').inner_text()).replace('\n', ' ')
    T.check('Fertilidade · 3 consultas' in sm and await ant.locator('details[open]').count() == 1 and await ant.locator('[data-ant-outras]').count() == 0, 'trocar a área troca as anotações anteriores', sm)
    await pg.click('[data-x="excluir"]'); await pg.wait_for_timeout(300); await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(700)
    await pg.goto(BASE + '#consulta-' + rasc); await pg.wait_for_timeout(700)
    await pg.fill('#c-serv', 'Retorno de fertilidade'); await pg.wait_for_timeout(250)
    esperado = await pg.evaluate(f"Promise.all([DB.consultas.get('{rasc}'), DB.valores.list()]).then(([c, v]) => (v.find(x => x.clinica_id === c.clinica_id && x.servico === 'Retorno de fertilidade' && x.plano === 'Particular') || {{}}).valor)")
    val = await pg.input_value('#c-valor')
    T.check(esperado is not None and val == f"{esperado:.2f}".replace('.', ','), 'valor da tabela entra sozinho', f'{val} / tabela {esperado}')
    await pg.wait_for_timeout(1500)
    sv = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>[c.servico,c.valor])")
    T.check(sv == ['Retorno de fertilidade', esperado], 'faturamento salvo na consulta', str(sv))

    # ---- pré-visualizações
    await pg.click('[data-x="doc-novo"][data-tipo="receita"]'); await pg.wait_for_timeout(300)
    await pg.click('#doc-editor [data-med]:has-text("Ácido fólico")'); await pg.wait_for_timeout(150)
    await pg.click('#doc-editor [data-ed="previa"]')
    T.check((await dlg_titulo(pg) or '').startswith('Pré-visualização'), 'pré-visualizar receita'); await fechar(pg)
    await pg.check('#doc-editor [data-e="assinar"]'); await pg.click('#doc-editor [data-ed="previa"]')
    T.check((await dlg_titulo(pg) or '').startswith('Pré-visualização'), 'pré-visualizar receita no modelo eletrônico'); await fechar(pg)
    await pg.uncheck('#doc-editor [data-e="assinar"]')

    # ---- salvar vários sem abrir o PDF e juntar
    await pg.click('#doc-editor [data-ed="salvar"]'); await pg.wait_for_timeout(900)
    T.check(await pg.locator('dialog[open]').count() == 0, '“Salvar” não abre o PDF')
    await pg.click('[data-x="doc-novo"][data-tipo="orientacoes"]'); await pg.wait_for_timeout(300)
    await pg.click('#doc-editor [data-ed="usar-modelo"]'); await pg.wait_for_timeout(300)
    await pg.click('dialog[open] #em-l [data-id] >> text=Inseminação'); await pg.wait_for_timeout(400)
    await pg.click('#doc-editor [data-ed="salvar"]'); await pg.wait_for_timeout(500)
    T.check('data e hora de referência' in (await pg.locator('.toast').last.text_content()), 'folheto exige a data de referência')
    await pg.fill('#doc-editor [data-f="data_ref"]', '2026-11-28T09:00')
    await pg.click('#doc-editor [data-ed="salvar"]'); await pg.wait_for_timeout(900)
    await pg.click('[data-x="doc-novo"][data-tipo="orcamento"]'); await pg.wait_for_timeout(300)
    await pg.click('#doc-editor [data-ed="usar-modelo"]'); await pg.wait_for_timeout(300)
    await pg.click('dialog[open] #em-l [data-id] >> text=Coito'); await pg.wait_for_timeout(400)
    await pg.click('#doc-editor [data-ed="salvar"]'); await pg.wait_for_timeout(400)
    T.check('Preencha o valor' in (await pg.locator('.toast').last.text_content()), 'orçamento exige os valores')
    for i in range(3): await pg.fill(f'#doc-editor [data-oi="{i}"][data-k="valor"]', '500')
    T.check((await pg.text_content('#doc-editor [data-total]')).strip().startswith('R$'), 'total do orçamento na tela')
    await pg.click('#doc-editor [data-ed="salvar"]'); await pg.wait_for_timeout(900)
    T.check(await pg.locator('#docs-lista [data-doc]').count() == 3, '3 documentos salvos na consulta')
    await pg.click('[data-ver-todos]')
    await pg.wait_for_selector('dialog[open] [data-print]', timeout=15000)
    T.check('3 documentos' in (await dlg_titulo(pg) or ''), '“Ver todos em um PDF”')
    T.check(await pg.locator('dialog[open] [data-print]').count() == 1, 'botão “Imprimir tudo”'); await fechar(pg)

    # ---- receita assinada (demonstração: assinatura de teste) — primeiro sem CPF
    await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>DB.pacientes.get(c.paciente_id)).then(p=>DB.pacientes.save({{...p, cpf:''}}, p.clinicas))")
    await pg.reload(); await pg.wait_for_timeout(900)
    await pg.click('[data-x="doc-novo"][data-tipo="receita"]'); await pg.wait_for_timeout(300)
    await pg.click('#doc-editor [data-med]:has-text("Ácido fólico")'); await pg.check('#doc-editor [data-e="assinar"]')
    await pg.click('#doc-editor [data-ed="emitir"]'); await pg.wait_for_timeout(500)
    T.check('CPF' in (await pg.locator('.toast').last.text_content()), 'assinatura exige o CPF da paciente')
    await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>DB.pacientes.get(c.paciente_id)).then(p=>DB.pacientes.save({{...p, cpf:'529.982.247-25'}}, p.clinicas))")
    await pg.reload(); await pg.wait_for_timeout(900)
    await pg.click('#doc-editor [data-ed="emitir"]'); await pg.wait_for_timeout(1600)
    alertas = ' '.join(await pg.eval_on_selector_all('dialog[open] .alert', 'e=>e.map(x=>x.textContent)'))
    T.check('TESTE' in alertas and 'Código de acesso' in alertas, 'receita assinada (teste) com código de acesso'); await fechar(pg)

    # ---- ciclo de fertilidade e livreto da paciente
    await pg.goto(BASE + '#consulta-' + rasc); await pg.wait_for_timeout(900)
    T.check(await pg.locator('#s-ciclo').is_visible() and await pg.locator('#ciclo-corpo [data-cm][data-k="nome"]').count() == 3, 'consulta de fertilidade mostra o ciclo (3 medicações)')
    await pg.click('#ciclo-corpo [data-cadd="Progesterona"]'); await pg.wait_for_timeout(1600)
    n = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>c.registro.ciclo_tratamento.meds.length)")
    T.check(n == 4, 'medicação do ciclo salva no prontuário', str(n))
    await pg.fill('#cic-ph', '09:00'); await pg.click('#ciclo-corpo [data-cx="gatilho"]'); await pg.wait_for_timeout(300)
    hg = await pg.evaluate("[...document.querySelectorAll('#ciclo-corpo [data-cf][data-k=\"med\"]')].map(i => [i.value, document.querySelector('#cic-fh-' + i.dataset.cf).value]).find(x => /Ovidrel/.test(x[0]))")
    T.check(hg and hg[1] == '21:00', 'gatilho calculado 36 h antes da punção', str(hg))
    await pg.click('[data-x="livreto-previa"]')
    T.check((await dlg_titulo(pg) or '').startswith('Pré-visualização do livreto'), 'pré-visualizar livreto'); await fechar(pg)
    antes = await pg.locator('#docs-lista [data-doc]').count()
    await pg.click('[data-x="livreto-emitir"]'); await pg.wait_for_timeout(1200)
    T.check((await dlg_titulo(pg) or '') == 'Documento salvo', 'livreto salvo e gerado'); await fechar(pg)
    T.check(await pg.locator('#docs-lista [data-doc]').count() == antes + 1 and 'Livreto do ciclo' in await pg.text_content('#docs-lista'), 'livreto na lista de documentos da consulta')
    await pg.click('[data-x="ciclo-receita"]'); await pg.wait_for_timeout(500)
    T.check(await pg.locator('#doc-editor .rx-list > li').count() == 7, 'receita montada com as medicações do ciclo', str(await pg.locator('#doc-editor .rx-list > li').count()))
    await pg.click('#doc-editor [data-ed="descartar"]'); await pg.wait_for_timeout(300)
    if await pg.locator('dialog[open] [data-ok]').count(): await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(300)
    # protocolo padrão do ciclo: salvar, usar com outra data e trocar só o Dia 01
    await pg.click('#ciclo-corpo [data-cx="padrao-salvar"]'); await pg.wait_for_timeout(300)
    await pg.fill('#sp-nome', 'Meu protocolo FIV'); await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(700)
    n = await pg.evaluate("DB.modelos.list().then(l=>l.filter(m=>m.tipo==='ciclo').length)")
    T.check(n == 2, 'protocolo padrão salvo (além do exemplo sugerido)', str(n))
    await pg.click('#ciclo-corpo [data-cx="padrao-usar"]'); await pg.wait_for_timeout(400)
    await pg.click('dialog[open] #em-l [data-id] >> text=Meu protocolo FIV'); await pg.wait_for_timeout(500)
    if await pg.locator('dialog[open] [data-ok]:has-text("Substituir")').count(): await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(500)
    await pg.fill('#d01', '2026-12-01'); await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(800)
    v = await pg.input_value('#cic-cd-0')
    T.check(v == '2026-12-05', 'protocolo aplicado: controles calculados a partir do Dia 01', v)
    await pg.fill('#cic-in', '2026-12-03'); await pg.wait_for_timeout(400)
    v = await pg.input_value('#cic-cd-0'); vp = await pg.input_value('#cic-pd')
    T.check(v == '2026-12-07' and vp == '2026-12-14', 'trocar só o Dia 01 leva junto controles e punção', f'{v} {vp}')
    # punção a definir: data e horário em branco (a reta final, que depende dela, também)
    await pg.check('#cic-pa'); await pg.wait_for_timeout(1600)
    st = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>{{const ci=c.registro.ciclo_tratamento; return [ci.procedimento.a_definir===true, ci.procedimento.data, ci.final.every(f=>!f.data)]}})")
    T.check(await pg.is_disabled('#cic-pd') and st == [True, '', True], 'punção “a definir”: data em branco, reta final também', str(st))
    await pg.click('[data-x="livreto-previa"]')
    T.check((await dlg_titulo(pg) or '').startswith('Pré-visualização do livreto'), 'livreto com a punção a definir'); await fechar(pg)
    # etapas da paciente: desmarcar uma, acrescentar outra; a prévia acompanha e o prontuário guarda
    T.check([await pg.locator('#ciclo-corpo .etapa-p').nth(i).text_content() for i in (4, 8)] == ['5Checagens hormonais', '9Teste de gravidez (beta-hCG)'] and await pg.locator('#ciclo-corpo [data-epad][aria-pressed="true"]').text_content() == 'FIV com transferência a fresco', 'FIV já vem com o padrão “transferência a fresco”')
    await pg.locator('#ciclo-corpo .etapa-item:has-text("Transferência") input').uncheck()
    await pg.click('#ciclo-corpo [data-eadd="Vitrificação de embriões"]'); await pg.wait_for_timeout(1600)
    et = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>(c.registro.ciclo_tratamento.etapas||[]).filter(e=>e.ativa!==false).map(e=>e.texto))")
    nprev = await pg.locator('#ciclo-corpo .etapa-p').count()
    T.check(len(et) == 9 and 'Transferência embrionária' not in et and et[-2:] == ['Vitrificação de embriões', 'Teste de gravidez (beta-hCG)'] and nprev == 9, 'etapas escolhidas para a paciente (prévia e prontuário)', str(et))
    await pg.click('[data-x="livreto-previa"]')
    T.check((await dlg_titulo(pg) or '').startswith('Pré-visualização do livreto'), 'livreto com as etapas da paciente'); await fechar(pg)
    await pg.click('#ciclo-corpo [data-cx="etapas-modelo"]'); await pg.wait_for_timeout(1500)
    volta = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>c.registro.ciclo_tratamento.etapas == null)")
    T.check(volta and await pg.locator('#ciclo-corpo .etapa-p').count() == 9 and await pg.locator('#ciclo-corpo .etapa-item.off').count() == 0, 'voltar ao padrão do tratamento')
    # padrões de etapas: um toque troca a lista inteira (e a prévia)
    await pg.click('#ciclo-corpo [data-epad] >> text=FIV com PGT-A'); await pg.wait_for_timeout(1600)
    et = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>(c.registro.ciclo_tratamento.etapas||[]).map(e=>e.texto))")
    T.check(len(et) == 9 and et[-2:] == ['Biópsia embrionária', 'Vitrificação de embriões'] and await pg.locator('#ciclo-corpo .etapa-p').count() == 9 and await pg.locator('#ciclo-corpo [data-epad][aria-pressed="true"]').text_content() == 'FIV com PGT-A', 'padrão de etapas “FIV com PGT-A” aplicado', str(et))
    await pg.click('#ciclo-corpo [data-cx="etapas-salvar"]'); await pg.wait_for_timeout(300)
    await pg.fill('#se-nome', 'Meu padrão de etapas'); await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(700)
    n = await pg.evaluate("DB.modelos.list().then(l=>l.filter(m=>m.tipo==='etapas').length)")
    T.check(n == 5 and await pg.locator('#ciclo-corpo [data-epad]').count() == 5, 'salvar as etapas da paciente como novo padrão', str(n))
    await pg.wait_for_timeout(1500)
    # nova consulta de fertilidade traz o ciclo em andamento
    pac = await pg.evaluate(f"DB.consultas.get('{rasc}').then(c=>c.paciente_id)")
    await pg.goto(BASE + '#paciente-' + pac); await pg.wait_for_timeout(600)
    await pg.click('main .card [data-x="nova"]'); await pg.wait_for_timeout(600)
    await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(1500)
    T.check(await pg.locator('[data-ciclo-copia]').count() == 1 and await pg.locator('#ciclo-corpo [data-cm][data-k="nome"]').count() == 4, 'nova consulta de fertilidade traz o ciclo anterior')
    await pg.select_option('#c-area', 'Ginecológica'); await pg.wait_for_timeout(300)
    T.check(not await pg.locator('#s-ciclo').is_visible(), 'ciclo some em consulta que não é de fertilidade')
    # livreto pela ficha, com o ciclo mais recente
    await pg.goto(BASE + '#paciente-' + pac); await pg.wait_for_timeout(600)
    await pg.click('[data-aba="docs"]'); await pg.wait_for_timeout(200); await pg.click('[data-x="novo-doc"]'); await pg.wait_for_timeout(300); await pg.click('dialog[open] [data-nd="livreto"]'); await pg.wait_for_timeout(700)
    T.check(await pg.locator('#nd-editor [data-cm][data-k="nome"]').count() == 4, 'livreto pela ficha já vem com o ciclo')
    await fechar(pg)

    # ---- acompanhamento online: link com as iniciais, PIN do CPF, marcações da paciente e da médica
    await pg.goto(BASE + '#paciente-' + pac); await pg.wait_for_timeout(700)
    T.check(await pg.locator('#acomp-card [data-x="acomp-criar"]').count() == 1, 'ficha de fertilidade oferece o acompanhamento online')
    # ciclo conhecido: começou há 3 dias (hoje é o Dia 04), Gonal-f e Menopur às 20h, punção daqui a 8 dias
    await pg.evaluate("""rasc => DB.consultas.get(rasc).then(c => {
      const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
      const ci = { ...c.registro.ciclo_tratamento, inicio: d(-3), dias: '', controles: [{ data: d(1), hora: '08:30', us: true, sangue: true }], final: [],
        meds: [{ nome: 'Gonal-f', dose: '225 UI', via: 'Subcutânea', horario: '20:00', de: 1, ate: 10 }, { nome: 'Menopur', dose: '75 UI', via: 'Subcutânea', horario: '20:00', de: 1, ate: 10 }, { nome: 'Cetrotide', dose: '0,25 mg', via: 'Subcutânea', horario: '08:00', de: 6, ate: 9 }],
        procedimento: { data: d(8), hora: '08:00' } };
      return DB.consultas.save({ ...c, registro: { ...c.registro, ciclo_tratamento: ci } });
    })""", rasc)
    await pg.goto(BASE + '#consulta-' + rasc); await pg.reload(); await pg.wait_for_timeout(1000)
    await pg.click('[data-x="acomp-publicar"]'); await pg.wait_for_timeout(1200)
    acs = await pg.evaluate("DB.acompanhamentos.list()")
    T.check(len(acs) == 1 and acs[0]['slug'] == 'marianasl' and len(acs[0]['plano'].get('meds', [])) == 3 and len(acs[0]['info'].get('etapas', [])) == 9, 'acompanhamento criado pelo ciclo da consulta, link com o primeiro nome e as iniciais (/marianasl)', str([(a['slug'], len(a['plano'].get('meds', []))) for a in acs]))
    T.check('Atualizar' in await pg.text_content('[data-x="acomp-publicar"]'), 'consulta passa a oferecer “Atualizar o acompanhamento”')
    raiz = BASE.rsplit('/', 1)[0] + '/'
    pp = await pg.context.new_page(); pp.erros = []; pp.on('pageerror', lambda e: pp.erros.append(str(e)))
    await pp.goto(raiz + 'marianasl'); await pp.wait_for_timeout(900)
    T.check(await pp.locator('#pin').count() == 1 and await pp.locator('.ac-dose').count() == 0, 'link /marianasl abre a página da paciente pedindo o PIN')
    await pp.goto(raiz + 'marianasl/'); await pp.wait_for_timeout(900)
    T.check(pp.url.endswith('/marianasl') and await pp.locator('#pin').count() == 1, 'link com barra no fim (/marianasl/) também abre', pp.url)
    await pp.fill('#pin', '000000'); await pp.press('#pin', 'Enter'); await pp.wait_for_timeout(600)
    T.check('não conferem' in await pp.text_content('#pin-msg') and await pp.locator('.ac-dose').count() == 0, 'PIN errado é recusado')
    await pp.fill('#pin', '529982'); await pp.press('#pin', 'Enter'); await pp.wait_for_timeout(1100)
    T.check('Mariana' in await pp.text_content('h1') and await pp.locator('[data-sec="hoje"] .ac-dose').count() == 2, 'os 6 primeiros números do CPF abrem o painel com as doses de hoje')
    await pp.click('[data-sec="hoje"] .ac-dose >> nth=0'); await pp.wait_for_timeout(700)
    T.check(await pp.locator('[data-sec="hoje"] .ac-dose[aria-pressed="true"]').count() == 1 and '1 de 2' in await pp.text_content('#hoje-conta') and await pp.locator('[data-sec="cal"] .ac-dose[aria-pressed="true"]').count() == 1, 'paciente toca e marca a dose de hoje (no “Hoje” e no calendário)')
    T.check(await pp.locator('[data-sec="cal"] .ac-dia.futuro .ac-dose:disabled').count() > 0 and await pp.locator('[data-sec="cal"] .ac-dia.passado .ac-dose:not(:disabled)').count() > 0, 'dias futuros não se marcam; dias passados, sim')
    await pp.fill('#nota-hoje', 'Leve cólica à noite.'); await pp.click('#f-nota button[type=submit]'); await pp.wait_for_timeout(700)
    await pg.goto(BASE + '#acompanhamento-' + pac); await pg.wait_for_timeout(1000)
    T.check(await pg.locator('#ac-cal .ac-dose[aria-pressed="true"]').count() == 1 and 'Leve cólica à noite.' in await pg.text_content('#ac-cal'), 'médica vê a marcação e a anotação da paciente')
    await pg.fill('#ac-recado', 'A partir de hoje, Gonal-f 150 UI.'); await pg.click('#ac-plano summary'); await pg.wait_for_timeout(300); await pg.fill('#acp-md-0', '150 UI'); await pg.wait_for_timeout(1800)
    await pg.click('#ac-cal .ac-dia.hoje .ac-dose[aria-pressed="false"] >> nth=0'); await pg.wait_for_timeout(700)
    await pp.reload(); await pp.wait_for_timeout(1100)
    T.check('Gonal-f 150 UI' in await pp.text_content('.portal-recado') and '150 UI' in await pp.text_content('[data-sec="hoje"]') and '2 de 2' in await pp.text_content('#hoje-conta'), 'recado, mudança de dose e marcação da médica aparecem para a paciente')
    await pg.goto(BASE + '#inicio'); await pg.wait_for_timeout(700)
    T.check(await pg.locator('a.row[href="#acompanhamento-' + pac + '"]').count() == 1, 'Início lista o acompanhamento online')
    await pg.goto(BASE + '#acompanhamento-' + pac); await pg.wait_for_timeout(1000)
    # trocar o link: sugestão, nome reservado, troca e a paciente conectada indo para o endereço novo
    await pg.click('[data-x="ac-trocar-link"]'); await pg.wait_for_timeout(400)
    T.check(await pg.input_value('#lk-novo') == 'marianasl', '“Trocar link” sugere o primeiro nome e as iniciais')
    await pg.fill('#lk-novo', 'assets'); await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(400)
    T.check('usado pelo próprio site' in (await pg.text_content('dialog[open] .err') or ''), 'nome usado pelo site é recusado')
    await pg.fill('#lk-novo', 'Mariana Lima'); await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(1000)
    T.check(await pg.evaluate("DB.acompanhamentos.list().then(l=>l[0].slug)") == 'marianalima' and 'marianalima' in await pg.text_content('[data-ac-url]'), 'médica troca o link (/marianalima)')
    await pp.goto(raiz + 'marianasl'); await pp.wait_for_timeout(1200)
    T.check(pp.url.endswith('/marianalima') and await pp.locator('[data-sec="hoje"] .ac-dose').count() > 0, 'paciente conectada vai sozinha para o link novo', pp.url)
    await pg.click('label:has(#ac-ativo)'); await pg.wait_for_timeout(400); await pg.click('dialog[open] [data-ok]')
    await pg.wait_for_selector('.toast:has-text("Link bloqueado")', timeout=8000)
    await pp.reload(); await pp.wait_for_timeout(1000)
    T.check(await pp.locator('#pin').count() == 1 and await pp.locator('.ac-dose').count() == 0, 'bloquear o link tira a paciente da página')
    await pp.fill('#pin', '529982'); await pp.press('#pin', 'Enter'); await pp.wait_for_timeout(700)
    T.check(await pp.locator('.ac-dose').count() == 0, 'link bloqueado não abre nem com o PIN certo')
    await pg.click('label:has(#ac-ativo)'); await pg.wait_for_selector('.toast:has-text("Acesso liberado")', timeout=8000)
    for _ in range(5):
        if 'Muitas tentativas' in (await pp.text_content('#pin-msg') or ''): break
        await pp.fill('#pin', '111111'); await pp.press('#pin', 'Enter'); await pp.wait_for_timeout(500)
    await pp.fill('#pin', '529982'); await pp.press('#pin', 'Enter'); await pp.wait_for_timeout(700)
    T.check('Muitas tentativas' in await pp.text_content('#pin-msg') and await pp.locator('.ac-dose').count() == 0, 'depois de 5 erros o link espera 15 minutos')
    T.check(not pp.erros, 'página da paciente sem erros de JavaScript', '; '.join(pp.erros)[:300])
    await pp.close()
    # nome composto: Ana Paula Melo Viana → anapaulamv (ou anapmv, se “Ana” for o nome) — criado pela ficha
    clin = await pg.evaluate("DB.clinicas.list().then(l=>l[0].id)")
    ap = await pg.evaluate(f"""DB.pacientes.save({{nome:'Ana Paula Melo Viana', sexo:'F', cpf:'111.444.777-35'}}, ['{clin}']).then(p => DB.consultas.save({{paciente_id:p.id, clinica_id:'{clin}', tipo:'Primeira consulta', area:'Fertilidade', plano:'Particular', data:new Date().toISOString(), status:'rascunho', registro:{{anotacoes:''}}, prescricao:[], exames:[], orientacoes:'', adendos:[]}}).then(() => p.id))""")
    await pg.goto(BASE + '#paciente-' + ap); await pg.wait_for_timeout(800)
    await pg.click('#acomp-card [data-x="acomp-criar"]'); await pg.wait_for_timeout(1200)
    slug = await pg.evaluate(f"DB.acompanhamentos.daPaciente('{ap}').then(a=>a.slug)")
    T.check(slug == 'anapaulamv' and 'anapaulamv' in await pg.text_content('[data-ac-url]'), 'nome composto “Ana Paula” vira /anapaulamv, sem hífen', slug)
    await pg.click('[data-x="ac-trocar-link"]'); await pg.wait_for_timeout(400)
    await pg.click('dialog[open] [data-lk="anapmv"]'); await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(1000)
    slug = await pg.evaluate(f"DB.acompanhamentos.daPaciente('{ap}').then(a=>a.slug)")
    T.check(slug == 'anapmv', '“Trocar link” oferece o nome simples com um toque (/anapmv)', slug)

    # ---- acompanhamento fora da fertilidade (ginecologia): ficha, consulta, plano “geral” e página da paciente
    ju = await pg.evaluate("DB.pacientes.list().then(l => l.find(p => p.nome.startsWith('Juliana')).id)")
    await pg.goto(BASE + '#paciente-' + ju); await pg.wait_for_timeout(700)
    T.check(await pg.locator('#acomp-card [data-x="acomp-criar"]').count() == 1, 'ficha de ginecologia também oferece o acompanhamento online')
    cg = await pg.evaluate(f"""DB.pacientes.get('{ju}').then(p => DB.pacientes.save({{...p, cpf:'390.533.447-05'}}, p.clinicas)).then(() => DB.consultas.save({{paciente_id:'{ju}', clinica_id:'{clin}', tipo:'Retorno', area:'Ginecológica', plano:'Particular', data:new Date().toISOString(), status:'rascunho', registro:{{anotacoes:''}}, prescricao:[], exames:[], orientacoes:'', adendos:[]}})).then(c => c.id)""")
    await pg.goto(BASE + '#consulta-' + cg); await pg.wait_for_timeout(1000)
    T.check(await pg.locator('#acomp-consulta [data-x="acomp-criar"]').is_visible() and not await pg.locator('#s-ciclo').is_visible(), 'consulta de ginecologia oferece o acompanhamento online (sem o ciclo)')
    await pg.click('#acomp-consulta [data-x="acomp-criar"]'); await pg.wait_for_timeout(1500)
    ag = await pg.evaluate(f"DB.acompanhamentos.daPaciente('{ju}')")
    T.check(ag['plano'].get('modo') == 'geral' and not ag['info'].get('etapas') and '#acompanhamento-' + ju in pg.url and await pg.locator('#ac-plano[open]').count() == 1 and 'estimulação' not in await pg.text_content('#ac-plano') and await pg.locator('#ac-plano [data-cadd]').count() == 0,
            'acompanhamento de ginecologia: plano geral, sem etapas do livreto e sem os termos do ciclo', str(ag['plano'].get('modo')))
    hoje = await pg.evaluate("(() => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; })()")
    await pg.fill('#acp-pt', 'Tratamento da vaginose'); await pg.fill('#acp-in', hoje)
    await pg.click('#ac-plano [data-cx="med-add"]'); await pg.wait_for_timeout(300)
    await pg.fill('#acp-mn-0', 'Metronidazol 250 mg'); await pg.fill('#acp-md-0', '2 comprimidos'); await pg.fill('#acp-mh-0', '08:00'); await pg.fill('#acp-m2-0', '7'); await pg.wait_for_timeout(1600)
    T.check(await pg.locator('#ac-cal .ac-dia').count() == 7, 'calendário do tratamento vai até o último dia da medicação', str(await pg.locator('#ac-cal .ac-dia').count()))
    pp = await pg.context.new_page(); pp.erros = []; pp.on('pageerror', lambda e: pp.erros.append(str(e)))
    await pp.goto(raiz + ag['slug']); await pp.wait_for_timeout(900)
    await pp.fill('#pin', '390533'); await pp.press('#pin', 'Enter'); await pp.wait_for_timeout(1100)
    T.check('do seu tratamento' in await pp.text_content('.portal-ola') and 'Tratamento da vaginose' in await pp.text_content('.portal-ola') and 'Metronidazol' in await pp.text_content('[data-sec="hoje"]') and await pp.locator('.portal-etapas').count() == 0 and not pp.erros,
            'página da paciente fala em “tratamento”, mostra a dose de hoje e não mostra etapas do ciclo', '; '.join(pp.erros)[:200])
    await pp.close()

    # ---- modelos: “Ver PDF”
    for tm in ['prescricao', 'exames', 'atestado', 'orientacao', 'ciclo', 'etapas', 'livreto', 'orcamento']:
        await pg.goto(BASE + '#modelos'); await pg.wait_for_timeout(300); await pg.click(f'[data-tm="{tm}"]')
        await pg.click('[data-mid] >> nth=0'); await pg.wait_for_timeout(300); await pg.click('dialog[open] [data-m="prev"]')
        T.check(await pg.locator('dialog[open] iframe, dialog[open] a[download], dialog[open] [data-save]').count() > 0 or bool(await dlg_titulo(pg)), f'“Ver PDF” do modelo ({tm})')
        await fechar(pg)

    # ---- tabela de valores
    await pg.goto(BASE + '#valores'); await pg.wait_for_timeout(500)
    antes = await pg.locator('[data-vid]').count()
    await pg.click('.page-head [data-x="novo"]'); await pg.wait_for_timeout(300)
    await pg.fill('#vl-sv', 'Coleta de preventivo'); await pg.fill('#vl-pl', 'Unimed'); await pg.fill('#vl-v', '52,5')
    await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(500)
    T.check(await pg.locator('[data-vid]').count() == antes + 1, 'cadastrar valor')
    await pg.click('.page-head [data-x="novo"]'); await pg.wait_for_timeout(300)
    await pg.fill('#vl-sv', 'coleta de preventivo'); await pg.fill('#vl-pl', 'unimed'); await pg.fill('#vl-v', '60')
    await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(300)
    T.check(await pg.locator('dialog[open]').count() == 1, 'valor duplicado é recusado'); await fechar(pg)

    # ---- produção e planilha
    await pg.goto(BASE + '#producao'); await pg.wait_for_timeout(500); await pg.click('[data-pp="ano"]'); await pg.wait_for_timeout(200)
    T.check('R$' in await pg.text_content('.prod-stats'), 'produção do ano')
    async with pg.expect_download() as dl: await pg.click('[data-x="csv"]')
    d = await dl.value
    T.check(d.suggested_filename.endswith('.csv'), 'planilha da produção', d.suggested_filename)

    # ---- sair
    await pg.click('[data-acao="sair"]:visible'); await pg.wait_for_timeout(300); await pg.click('dialog[open] [data-ok]'); await pg.wait_for_timeout(800)
    T.check(await pg.locator('#a-email').count() == 1, 'sair da conta volta ao login')
    T.check(not pg.erros, 'sem erros de JavaScript', '; '.join(pg.erros)[:300])
    await pg.context.close()

async def main(larguras):
    with servidor() as BASE:
        async with async_playwright() as p:
            b = await navegador(p)
            for w in larguras: await rodar(b, BASE, w)
            await b.close()
    T.fim()

if __name__ == '__main__':
    asyncio.run(main([int(x) for x in sys.argv[1:]] or [390, 1366]))
