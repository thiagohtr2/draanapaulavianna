# Consultório Dra. Ana Paula Vianna — instruções para o Claude Code

App web de atendimento da Dra. Ana Paula Vianna (Ginecologia e Reprodução, Salvador/BA): pacientes em
várias clínicas, prontuário, documentos em PDF com a logomarca (receita, exames, atestado, folhetos de
orientação, orçamento), assinatura digital ICP-Brasil, tabela de valores e produção.
Usuários: a médica (no consultório, muitas vezes pelo celular). Responder e escrever a interface em
**português do Brasil**, com acentuação correta.

## Arquitetura
- **Tudo no Netlify** (projeto `draanapaulavianna.com.br`): site estático + funções `/api/*` e `/receita/*` +
  Netlify Database (Postgres) + Netlify Identity (login) + Netlify Blobs (PDFs, store `documentos`).
- **Front-end estático, sem framework nem bundler**: `index.html` + JS puro. O build (`scripts/build.mjs`)
  só copia os arquivos do navegador para `dist/` — arquivo novo do site precisa entrar na lista de lá.
  Para testar: `npm run dev` (servidor local com banco em memória e login falso, `scripts/dev.mjs`) ou,
  em modo demonstração, servir a pasta (`python3 -m http.server`) — não abra o arquivo direto (file://).
- `config.js` com `SERVIDOR: true` (usa `/api`). **Vazio = modo demonstração** (dados no localStorage).
  Os testes de tela trocam o config.js por um vazio automaticamente.
- `data.js` → `window.DB`: dois adaptadores com a MESMA API — servidor (`apiDB`, chama `/api`) e
  demonstração. Toda mudança de dados precisa ser feita **nos dois** (e no servidor, `server/ops.mjs`).
- Servidor (`server/`): `api.mjs` (rotas; só aceita POST da própria origem), `ops.mjs` (operações de dados
  com lista de colunas graváveis por tabela; **toda consulta filtra `owner_id = app.uid()`**),
  `identidade.mjs` (Identity pela API GoTrue, cookies HttpOnly `nf_jwt`/`nf_refresh`), `assinatura.mjs`,
  `pdf-assinatura.mjs`, `receita.mjs`, `importar.mjs`. Pontos de entrada em `netlify/functions/`.
- Banco: `netlify/database/migrations/*.sql`, aplicadas em ordem a cada publicação. **Nunca edite uma
  migração já publicada** — mudança nova = arquivo novo (`AAAAMMDDNNNN_assunto.sql`). Sem RLS: a conta da
  requisição vai em `app.user_id` (`app.uid()`), e o gatilho `tg_mesmo_dono` impede citar paciente,
  clínica ou consulta de outra conta. `app.contas` liga o usuário do Identity (`identity_id`) à conta.
- `app.js` → telas, rotas por hash (`#inicio`, `#pacientes`, `#paciente-<id>`, `#consulta-<id>`,
  `#acompanhamento-<pacienteId>`, `#modelos`, `#clinicas`, `#financeiro`, `#perfil`), diálogos com
  `<dialog>` (`abrirDialogo`). **Financeiro** é uma aba própria do menu (pedido da dona: muita gente não usa o
  site para isso): `#financeiro`/`#producao` = Produção e `#valores` = Tabela de valores, abas de `cabFinanceiro`.
  O Início **não mostra valores** (o cartão em destaque é “Consultas hoje”).
- `ciclo.js` → `window.CicloCalendario`: monta os dias do ciclo (doses, controles, reta final, punção) e o HTML
  dos cartões de dia; usado pela tela da médica e pela página da paciente.
- `paciente.html` + `portal.js` → página da paciente (acompanhamento online), endereço `site/<nome+iniciais>` (ex.: `anapmv`)
  (`_redirects` do Netlify reescreve para `paciente.html`; o servidor dos testes imita a regra).
- `pdf.js` → `window.DocumentosPDF` (jsPDF): motor de blocos com paginação, fontes embutidas em `assets.js`
  (subconjuntos — evite caracteres fora do Latin-1, ex.: setas e “✓”; desenhe ícones vetoriais).
  O livreto do ciclo (`gerarLivreto`) tem layout próprio em A4, com ícones em `desenharIcone`. O calendário
  mostra **todos os dias seguidos numa folha só** (pedido da dona): `calendarioPaisagem` (página deitada,
  padrão, até 18 dias), `calendarioLinhas` (em pé, um dia por linha, até 24) e `calendarioLivro` (semanas).
  Números em Cormorant parecem letras (“o8hoo”): horários e datas numéricas vão em Jost.
- `modelos-base.js` → modelos sugeridos (receitas, exames, atestados, textos, folhetos, orçamentos).
- `vendor/` → jsPDF, qrcode, pdf-lib (este só é carregado ao juntar PDFs).
- `supabase/` → banco e funções antigos (Supabase), só como referência até o Supabase ser desligado.

## Regras do domínio (não quebrar)
- Prontuário: consulta **finalizada é imutável** (trigger no banco); correções só por adendo. Plano/serviço/
  valor podem mudar depois (faturamento não é prontuário). Documentos emitidos são imutáveis; só anulação
  com motivo. Nada é apagado (Lei 13.787/2018, guarda de 20 anos).
- Receita: nome e CPF da paciente; CID só com autorização (CFM 2.381/2024); antimicrobiano em 2 vias e
  validade de 10 dias (RDC 471/2021) — no modelo eletrônico, documento único; **controlados nunca saem no
  PDF** (Portaria 344 / RDC 1.000/2025 → plataforma do CFM).
- Assinatura digital: metadados OID do ITI gravados antes de assinar, CMS destacado SHA-256 + DocMDP P=2,
  QR Code + código de acesso (`/receita/<id>`). Ver `server/pdf-assinatura.mjs`. A integração com o VIDaaS
  aguarda as credenciais da Valid (`VIDAAS_CLIENT_ID`/`VIDAAS_CLIENT_SECRET`); os caminhos da API estão
  isolados no objeto `vidaas` de `server/assinatura.mjs` e devem ser conferidos com o manual quando chegarem.
- Registro da consulta: **um campo só**, `registro.anotacoes` (pedido da médica). Os campos antigos
  (motivo, hda, exame_fisico, conduta…) só existem em consultas antigas: o rascunho os junta nas anotações
  ao abrir (`juntarCamposAntigos`); a finalizada mostra como foi gravada. Textos padrão antigos valem nas
  anotações (`campoDoPadrao`). Ao lado do campo (acima, no celular) ficam as **anotações anteriores da mesma
  área** (`desenharAnteriores`: consultas da paciente com data anterior, mais recente primeiro, com adendos;
  “outras áreas” só se ela pedir). Só leitura; troca junto com a área/data da consulta.
- Área da consulta (Ginecológica, Obstétrica, Fertilidade, Planejamento familiar, Climatério, Outra) é
  separada do atendimento (Primeira consulta / Retorno / Procedimento); o nº do retorno é **calculado** por
  área (`rotulosConsultas`), nunca gravado.
- Nomes de arquivo: `Primeiro_Ultimo_Documento_dd-mm-aaaa.pdf` (`DocumentosPDF.nomeDoArquivo`).
- Livreto do ciclo (fertilidade): o ciclo fica em `consultas.registro.ciclo_tratamento` (**não** em
  `registro.ciclo`, que é o ciclo menstrual) e é copiado para a próxima consulta de fertilidade enquanto
  estiver em andamento (`cicloAtivo`). Os textos fixos são modelos do tipo `livreto`; o PDF emitido é um
  documento `livreto` (dados = modelo + ciclo, para regerar igual). Telefones/e-mail da equipe ficam no modelo.
  Capa oficial = `assets.img['capa-livreto']` (arte sem textos; `capaLivro` escreve título, paciente e datas
  nas posições da arte). Punção “a definir”: `procedimento.a_definir` (data/hora vazias, reta final sem data).
  Etapas da paciente: `ciclo_tratamento.etapas = [{ texto, ativa, extra }]` (ausente = o padrão de etapas do
  tratamento — modelos do tipo `etapas`, v10 — ou, sem ele, as do modelo do livreto); o PDF desenha só as ativas. Os ícones da tela vêm do mesmo desenho do PDF (`DocumentosPDF.iconeSVG`).

- Acompanhamento online (v11): tabela `acompanhamentos` (1 por paciente; `slug` = primeiro nome + iniciais dos
  outros nomes, **sem hífen** e sem conectivos (pedido da dona): Ana Paula Melo Viana → `anapmv`, ou `anapaulamv`
  se o nome for composto (`nomeLink`/`pareceComposto`: lista de compostos comuns; `opcoesLink` mostra as duas
  leituras em “Trocar link”); repetido → `anapmv2`. O banco (v12) aceita 2–40 letras/números/hífen, o app
  gera só letras e números. A médica pode trocar (`trocarLinkAcomp`; a página da paciente segue o `slug` novo); `plano` = cópia do ciclo, `info` = nome/etapas/cuidados/contatos para a página, `recado`,
  `ativo`, `marcacoes` e `notas` escritas pela paciente). A paciente **não tem login**: entra por `/api/portal/<função>`, que chama as funções do banco
  `portal_entrar(slug, pin)` (PIN = 6 primeiros dígitos do CPF; 5 erros → espera 15 min; sessão de 30 dias
  em `acompanhamento_sessoes`, só o hash do token) e depois `portal_dados/portal_marcar/portal_nota/portal_sair`.
  A médica marca por ela com `acompanhamento_marcar`. Salvar o plano **nunca** envia `marcacoes`/`notas`
  (são da paciente); chave da marcação = `AAAA-MM-DD|medicação|HH:MM` (`CicloCalendario.chaveTxt`).
  Bloquear (`ativo=false`) apaga as sessões (trigger). No modo demonstração fica em `apv-demo-acomp`
  (Mariana: CPF 529.982.247-25 → PIN 529982).
  **Qualquer área** pode ter acompanhamento (opcional, pedido da dona): a ficha sempre oferece; na consulta, fora
  da fertilidade, aparece o cartão `#acomp-consulta`. Sem ciclo de fertilidade o plano é **geral**
  (`plano.modo = 'geral'`, `planoGeral`/`ehGeral`): sem protocolo/etapas/livreto/gatilho, o nome do tratamento vai
  em `protocolo`, e o calendário vai até a última dose (`CicloCalendario.ultimoDiaMeds`); a página da paciente
  fala em “tratamento” em vez de “ciclo”.

## Interface — exigências da dona do projeto
- Responsivo de 320 a 1920 px, mobile-first, alvos de toque ≥ 44 px, acessível (rótulos, foco, contraste).
- **Nenhum elemento pode sobrepor outro** em nenhuma tela ou largura. Use os tokens de `styles.css`.
- Visual: vinho `#6D1A36`, fundo rosado, detalhes cobre; títulos Cormorant/Italiana, texto Jost.
- Botões (pedido da dona): cantos de 12 px (`--r-btn`), 46 px de altura; botão de acrescentar **sem “+”**, só o
  nome (`.btn-add`, faixa tracejada de largura toda). Grupos de botões **nunca quebram em várias linhas**:
  `.acoes-trio` (duas secundárias lado a lado + a principal embaixo no celular), `.acoes-par` (metade cada),
  atalhos (`.ciclo-chips`) numa faixa que desliza para o lado. Botões sempre com margem dos campos.
- Etapas da consulta (`.secnav`): faixa numerada no celular e coluna fixa no computador; a etapa da tela fica
  marcada (`aria-current="step"`, `etapaAtual`) e as preenchidas em cobre (`marcarSecoes`).

## Testes — rode antes de cada commit
```bash
npm install && npm test            # servidor (/api, /receita, banco, login, isolamento entre contas, assinatura)
pip install playwright pyhanko pyhanko-certvalidator pillow && python -m playwright install chromium   # uma vez
python testes/fluxos.py            # 190 verificações de ponta a ponta (modo demonstração, 390 e 1366 px)
python testes/sobreposicao.py      # sobreposição/corte/rolagem horizontal em 7 larguras — tem que dar 0
bash testes/assinatura/rodar.sh    # assinatura digital validada também pelo pyHanko (precisa de openssl)
```
Mudou o banco? Crie uma migração nova em `netlify/database/migrations/` e rode `npm test` (o banco dos testes
é montado com as migrações, no PGlite). Ela é aplicada no Deploy Preview (banco próprio) e depois na produção.

## Netlify (produção)
- Tabelas: perfis, clinicas, pacientes, paciente_clinicas, consultas, favoritos (medicamentos), modelos,
  documentos (+ PDF no Blobs, chave `<conta>/<paciente>/<id>.pdf` = `arquivo_path`; links temporários em
  `documento_links`, só o hash do token), cid10 (14.496 códigos, só leitura), envios, valores,
  assinatura_sessoes, acompanhamentos (+ acompanhamento_sessoes e acompanhamento_tentativas, só pelas
  funções `portal_*`).
- Variáveis de ambiente (escopo Functions, segredos): `RESEND_API_KEY`, `EMAIL_REMETENTE`,
  `VIDAAS_CLIENT_ID`, `VIDAAS_CLIENT_SECRET` (e, opcional, `ASSINATURA_TESTE_CHAVE`/`ASSINATURA_TESTE_CERT`).
  A conexão do banco (`NETLIFY_DB_URL`) o próprio Netlify cria.
- Identity: cadastro **só por convite**. Os e-mails do Identity voltam ao site com `#invite_token=`,
  `#recovery_token=` ou `#confirmation_token=`; o `data.js` lê o token, limpa o endereço e pede a senha.
- Migração do Supabase (dez/2026): `POST /api/importar` (logada, banco vazio) copia contas e tabelas, e
  `POST /api/importar?etapa=arquivos` copia os PDFs. Na migração real o corpo leva
  `{ "pacientesPara": "<e-mail da médica>" }` (pedido do dono): as pacientes da outra conta do Supabase
  (com clínica, consultas, documentos, envios e acompanhamentos) vão para a conta da médica, e o resto de
  cada conta fica onde estava. Nunca grave e-mails reais no repositório (é público). A rota só existe enquanto `SUPABASE_URL` e
  `SUPABASE_SECRET_KEY` estiverem nas variáveis do Netlify. A conta importada mantém o id antigo e se liga
  ao Identity pelo e-mail no primeiro login. O projeto Supabase antigo (`juftswxsdmffxznsdoyu`, MCP em
  `.mcp.json`) fica parado como cópia por algumas semanas.

## Pendências conhecidas
- Livreto do ciclo: a médica precisa preencher em Modelos → Livreto do ciclo os telefones, o WhatsApp e o
  e-mail da equipe, e revisar os textos clínicos sugeridos (tabela de suspensão antes da sedação, jejum).
- Emissão de nota fiscal da PJ (adiada).
- Credenciais do VIDaaS (Valid) e da Resend.
- Depois da migração: apagar `SUPABASE_URL`/`SUPABASE_SECRET_KEY` do Netlify, remover `server/importar.mjs`
  e a pasta `supabase/`, e desligar o projeto Supabase.

## Git
Commits em português, descrevendo o que mudou para a médica. Não commitar segredos.
