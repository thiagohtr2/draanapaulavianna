# Consultório Dra. Ana Paula Vianna

App web de prontuário e receituário (Ginecologia e Reprodução): login, pacientes por clínica, consultas organizadas, modelos e PDFs com a logomarca.

Funciona no celular, tablet e computador. Tudo fica no **Netlify**: o site (HTML, CSS e JavaScript), o banco
(Netlify Database, Postgres), o login (Netlify Identity), os PDFs (Netlify Blobs) e as funções do servidor
(`/api` e `/receita`).

## 1. Como funciona
- O navegador só conversa com `/api` (pasta `netlify/functions` + `server/`). O servidor confere quem está
  logada e toda consulta ao banco é presa à conta dela: uma conta nunca alcança os dados de outra.
- O banco é criado pelas migrações em `netlify/database/migrations/`, aplicadas pelo Netlify a cada
  publicação, na ordem dos nomes. **Nunca edite uma migração já publicada**: crie um arquivo novo com a mudança.
- Cada *Deploy Preview* (pull request) ganha um banco separado, para testar sem mexer nos dados reais.
- Login: cookies HttpOnly do Netlify Identity (o navegador nunca vê os tokens). O token vale 1 hora e é
  renovado sozinho; a sessão dura até 60 dias sem uso.

## 2. Publicar (uma vez)
1. No Netlify, em **Project configuration → Database**, crie o banco do site.
2. Em **Project configuration → Identity**, ative o Identity e deixe **Registration: Invite only**.
   Convide a médica em **Identity → Invite users**: ela recebe o e-mail, abre o link e cria a senha.
3. Publique pelo GitHub (o `netlify.toml` já diz o que fazer: `npm run build` → pasta `dist/`).

O link curto de cada paciente (`site/anapmv`, ver *Acompanhamento online*) usa o arquivo `_redirects`.

## 3. Rodar e testar no computador
```bash
npm install
npm test          # servidor: login, prontuário, isolamento entre contas, PDFs, QR, e-mail, assinatura, importação
npm run dev       # app inteiro em http://localhost:8888 com banco em memória e login de teste
```
O `npm run dev` nunca toca os dados reais. Com o `config.js` vazio, o app abre em **modo demonstração**
(dados só no navegador) — é assim que rodam os testes de tela em `testes/*.py`.

## 4. Primeiro uso
1. Abrir o link do convite (e-mail do Netlify), criar a senha e entrar.
2. **Perfil**: conferir nome, CRM, RQE e escolher A4 ou A5. Use "Ver modelo do receituário".
3. **Clínicas**: cadastrar cada local de atendimento (nome, endereço e telefone saem no PDF).
4. **Pacientes → Nova paciente** → vincular às clínicas → **Nova consulta**.

## Modelos e textos padrão
- **A consulta tem um campo só, “Anotações”**, para escrever tudo (queixa, história, exame, exames
  trazidos, hipótese, conduta) — com ditado por voz e **Padrões**. O padrão “Roteiro da consulta” traz os
  tópicos prontos para preencher. Rascunhos antigos, com um campo para cada parte, são reunidos nas
  anotações ao abrir; consultas finalizadas continuam como foram registradas.
- **Anotações anteriores** ao lado do campo (no celular, acima dele): num retorno, aparecem as anotações
  das consultas anteriores da **mesma área** (retorno de fertilidade → consultas de fertilidade; retorno
  de ginecologia → de ginecologia), da mais recente para a mais antiga, com data, nº do retorno, clínica
  e adendos. Dá para recolher e, se precisar, “Mostrar também as outras áreas”. Só leitura.
- **Modelos** (menu): prescrições prontas, pacotes de exames, atestados e textos padrão
  das anotações da consulta, das orientações e da ficha. Os textos antigos de cada parte (exame físico,
  conduta…) continuam valendo e entram nas anotações com o rótulo (“Exame físico: …”).
- No primeiro acesso, a conta recebe **modelos sugeridos** para todos os campos e documentos
  (selo “Sugerido”). Abra, ajuste e salve: vira o seu padrão. “Restaurar sugestões” traz de volta
  as que tiverem sido apagadas.
- Na consulta: **Usar modelo** (substitui ou adiciona ao que já existe) e **Salvar como modelo**.
- Em toda área de texto há o botão **Padrões**: insere um texto salvo para só editar.
  Um padrão marcado como **automático** já vem preenchido em toda nova consulta.
- Atestados aceitam campos automáticos: {paciente} {cpf} {data} {hora} {idade} {clinica};
  {dias} e qualquer outro {campo} são perguntados na hora. O CID só sai com a autorização
  expressa da paciente (Resolução CFM 2.381/2024).

## Documentos da paciente
- **Salvar** guarda o documento na ficha sem abrir o PDF — bom para emitir vários seguidos.
  **Salvar e gerar PDF** guarda e já abre para imprimir ou enviar.
- **Ver todos em um PDF** (na consulta) e **Juntar em um PDF** (na ficha) reúnem vários documentos num
  arquivo só, na ordem de emissão, para imprimir tudo de uma vez. Para enviar, use **Enviar**: cada
  documento vai separado (os assinados digitalmente mantêm a assinatura válida).
- Na consulta, a seção **Documentos** emite quantos documentos forem precisos — receita, solicitação de
  exames, atestado e orientações — cada um com seu próprio editor.
- Ao tocar em **Salvar e gerar PDF**, o documento fica guardado na ficha da paciente (aba Documentos), com
  data e hora, e pode ser aberto, impresso, baixado ou reenviado depois. Documento emitido não é alterado
  nem apagado: só pode ser **anulado**, com motivo, e continua no histórico.
- Nome dos arquivos: `Primeiro_Ultimo_Documento_dd-mm-aaaa.pdf` (ex.: `Mariana_Lima_Receita_25-11-2026.pdf`).
- **Enviar para a paciente**: por e-mail (PDFs anexados) ou WhatsApp — no celular os PDFs vão anexados pelo
  compartilhamento; no computador abre o WhatsApp com a mensagem pronta e links seguros válidos por 7 dias.

## Medicamentos, receitas padrão e CID-10
- **Modelos → Medicamentos**: seu banco de medicamentos. Na receita, um toque adiciona o medicamento já com
  apresentação, quantidade e posologia, e tudo pode ser editado no próprio formulário.
- **Receitas padrão**: escolha medicamentos do banco, ajuste e salve com um nome; use em outras pacientes.
- **CID-10 completa (DATASUS)** no banco, com busca por código ou nome, na avaliação e no atestado.

## Envio por e-mail (configuração única)
1. Crie uma conta em https://resend.com e verifique um domínio seu (ex.: consultorio.seudominio.com.br).
2. Gere uma API key.
3. No Netlify: **Project configuration → Environment variables**, crie `RESEND_API_KEY` (a chave, marcada
   como segredo, escopo *Functions*) e `EMAIL_REMETENTE` (ex.: `Dra. Ana Paula Vianna <consultorio@seudominio.com.br>`).

## Folhetos de orientação por protocolo
Em **Modelos → Folhetos de orientação** ficam os folhetos prontos (inseminação, coito programado,
punção, transferência e aplicação de injetável) — **conteúdo sugerido, para revisar e ajustar**.
Na consulta ou na ficha da paciente: **Novo documento → Orientações / folheto → Usar folheto padrão**,
informe a data e hora do procedimento e as datas do folheto são calculadas sozinhas.

Marcação do texto (uma instrução por linha):

| Linha | Vira no PDF |
|---|---|
| `# Título` | título de seção |
| `+ texto` | o que pode / deve fazer (ícone verde) |
| `x texto` | o que evitar (ícone vinho) |
| `1. texto` | passo numerado |
| `- texto` | tópico simples |
| `> texto` | caixa de destaque |
| `@ quando \| o quê` | linha do tempo |
| `{D+3}` `{D-2}` | dia relativo à data de referência (ex.: “sex., 28/11”) |
| `{H-36}` `{H+0}` | dia e hora relativos (ex.: “qui., 26/11, 21h00”) |
| `{data_ref}` `{hora_ref}` | a própria data e hora de referência |

## Livreto do ciclo (fertilidade)
O guia da paciente para o tratamento, em PDF com a identidade visual: capa oficial (“Meu ciclo”, a
ilustração do caminho com as flores, em `assets/capa-livreto.jpg`; nome da paciente, início e punção
escritos por cima), boas-vindas, etapas do ciclo com ícones, cuidados durante o tratamento, medicações a
suspender antes da sedação, **calendário de medicações com as datas do ciclo** (cada aplicação com um
círculo para a paciente marcar), ultrassons e exames de controle, medicações compradas, próximos
controles, contatos da equipe, recado da médica, **reta final** (bloqueio, gatilho, antibiótico, com dia
e horário), data e horário do procedimento, jejum calculado e orientações para o dia.

- **Calendário numa folha só, com todos os dias seguidos**: em ciclos de até 18 dias, sai numa folha
  deitada — os dias lado a lado, uma linha por medicação (a mudança de dose fica na mesma linha) e os
  próximos controles embaixo. De 19 a 24 dias, sai em pé, um dia por linha. Acima disso, em semanas.
- **Na consulta de fertilidade** aparece a seção **Ciclo e livreto**: tratamento (FIV/ICSI, congelamento
  de óvulos, inseminação, coito programado, transferência de embrião congelado), início (Dia 01),
  medicações com dose, via, horário e dias (atalhos para Gonal-f, Menopur, Cetrotide…), controles,
  data do procedimento e medicações da reta final. **Gatilho 36 h antes** calcula o gatilho a partir da
  punção (e, se estiverem sem data, o bloqueio no mesmo dia e o antibiótico na véspera).
- **Etapas de cada paciente**: em “Etapas no livreto”, marque só as etapas que a paciente vai fazer,
  mude a ordem pelas setas e acrescente outras (sugestões como “Congelamento dos embriões” e
  “Biópsia embrionária (PGT-A)”, ou qualquer texto). A prévia mostra o desenho como sai no livreto —
  numeração, ícones e linhas (até 5 por linha, equilibradas). Protocolos padrão guardam as etapas escolhidas.
- **Padrões de etapas** (Modelos → Etapas do livreto): FIV com transferência a fresco, FIV com
  congelamento de embriões, FIV com PGT-A e Preservação da fertilidade. Na paciente, um toque no padrão
  troca a lista inteira; o padrão marcado para o tratamento já vem escolhido (FIV / ICSI → transferência a
  fresco; Congelamento de óvulos → preservação da fertilidade). “Salvar estas etapas como padrão” cria um
  novo a partir da paciente; “Voltar ao padrão do tratamento” desfaz a escolha. Sem padrão para o
  tratamento, valem as etapas escritas no modelo do livreto.
- **Data da punção a definir**: marque “Data ainda a definir” e o livreto sai com “Punção: a definir” na
  capa e um espaço para a paciente anotar o dia e o horário; as datas da reta final (que dependem da
  punção) ficam em branco. Quando marcar, desmarque a opção, informe a data e use “Gatilho 36 h antes”.
- **Salvar e gerar livreto** guarda o PDF na ficha (aba Documentos), pronto para enviar por WhatsApp ou
  e-mail. **Montar receita com estas medicações** cria a receita com as mesmas medicações e posologias.
- O ciclo fica no prontuário e **passa sozinho para a próxima consulta de fertilidade** (enquanto o ciclo
  estiver em andamento): nos controles, é só ajustar a dose e gerar o livreto de novo. “Começar um ciclo
  novo” limpa os dados trazidos.
- Também dá para gerar pela ficha: **Novo documento → Livreto do ciclo** (já vem com o ciclo mais recente).
  Sem data de início, o calendário sai em branco, para preencher à mão.
- **Modelos → Livreto do ciclo**: os textos fixos de cada tratamento (capa, etapas, cuidados, tabela de
  suspensão, contatos, preparo, jejum, orientações do dia). Vêm 4 sugeridos — **preencha os telefones,
  WhatsApp e e-mail da equipe** e revise os textos clínicos. O modelo é escolhido pelo tratamento.

## Acompanhamento online (página da paciente)
Uma página só da paciente, no celular dela, com o calendário das medicações (do ciclo de fertilidade ou de
qualquer outro tratamento) para ela **tocar em cada dose depois de usar**. A equipe acompanha e pode mudar
tudo. É opcional: só cria quem quiser.
- **Link com o nome**: o endereço é o site seguido do primeiro nome e das iniciais dos outros nomes, sem
  hífen e sem “de/da/dos” (Ana Paula Melo Viana → `site/anapmv`; Paula Teixeira → `site/paulat`). Se o
  nome for composto, ele entra inteiro (Ana Paula Melo Viana → `site/anapaulamv`): o app reconhece os
  compostos mais comuns (Ana/Maria + Paula, Clara, Beatriz, Luiza, Eduarda…). Se já existir outro igual,
  vira `anapmv2`. Na tela do acompanhamento, **Trocar link** mostra as duas opções (nome simples ou
  composto) para escolher com um toque, ou deixa escrever outro; o link antigo deixa de funcionar, mas
  quem já estava conectada vai sozinha para o novo.
- **Entrada com PIN**: a paciente digita os **6 primeiros números do CPF** (o CPF precisa estar na ficha).
  Pode continuar conectada no aparelho (30 dias). Depois de 5 erros seguidos o link espera 15 minutos.
- **Criar**: na consulta de fertilidade, em *Ciclo e livreto*, **Criar acompanhamento online**. Nas outras
  áreas (ginecológica, obstétrica, climatério…), o cartão **Acompanhamento online** fica no fim da consulta;
  também dá para criar pela ficha da paciente. Ajustou o ciclo na consulta? **Atualizar o acompanhamento com
  este ciclo**.
- **Fora da fertilidade**: o plano é mais simples — nome do tratamento (ex.: “Tratamento da vaginose”), início,
  medicações (dose, horários, do dia X ao dia Y), exames e retornos, e uma observação. O calendário vai até a
  última dose e a página da paciente fala em “meu tratamento” (sem etapas do ciclo nem livreto).
  Para mandar o link: **Copiar link** ou **Enviar por WhatsApp** (a mensagem já explica o PIN).
- **O que a paciente vê**: o dia do ciclo e a data da punção, o recado da equipe, as doses de hoje para
  marcar, uma anotação do dia (“como você está?”), os próximos ultrassons e exames, o calendário inteiro
  (dias passados podem ser marcados depois; os futuros, não), as etapas do tratamento, os cuidados e os
  contatos da equipe (os mesmos do modelo do livreto).
- **O que a médica vê e faz** (ficha → *Abrir acompanhamento*, ou pelo Início): o que já foi marcado e as
  anotações da paciente, doses sem marcação, último acesso; **marcar por ela** (quando avisa por
  telefone), **recado** que aparece em destaque, **mudar o plano** (dose, horário, dias, controles,
  punção) — a paciente vê na hora — e **bloquear o link** (ela sai da página na mesma hora).
- Nada é apagado: o acompanhamento fica guardado junto com a paciente.

## Orçamentos
**Novo documento → Orçamento → Usar orçamento padrão**: itens agrupados (honorários médicos,
procedimentos, laboratório, medicações estimadas), desconto, formas de pagamento, o que inclui e o que
não inclui, validade e campo de ciência da paciente. Os modelos sugeridos vêm sem valores: preencha uma
vez e salve como o seu padrão. (A emissão da nota fiscal da PJ fica para uma etapa futura.)

## Assinatura digital (receita, atestado e exames enviados sem imprimir)
Ao marcar **Assinar digitalmente** no documento, o PDF sai no modelo eletrônico e é assinado com o
certificado ICP-Brasil em nuvem da médica:
- data e hora de emissão, nome e CPF da paciente (obrigatório), CRM/UF e RQE;
- metadados exigidos pelo ITI para documentos de saúde (OID do tipo de documento, do CRM e da UF);
- assinatura PDF com CMS destacado (SHA-256) e DocMDP, como pede o Guia do Desenvolvedor do VALIDAR;
- **QR Code + código de acesso**: a farmácia lê o QR pelo site validar.iti.gov.br, digita o código e
  confere a receita; ou envia o PDF ao validador.

Sem marcar, continua saindo o receituário próprio, para imprimir e assinar à mão.
Medicamentos de controle especial seguem na plataforma do CFM (integração obrigatória ao SNCR/Anvisa).

**Configuração (uma vez):**
1. Pedir à Valid o acesso à API de integração do VIDaaS (formulário “Solicitar Acesso para API de
   Integração” em validcertificadora.com.br/pages/vidaas-health, pede CNPJ) e cadastrar
   `VIDAAS_CLIENT_ID` e `VIDAAS_CLIENT_SECRET` nas variáveis de ambiente do Netlify (escopo *Functions*).
2. No app: **Perfil → Assinatura digital** → certificado VIDaaS + CPF → **Autorizar agora**
   (aprovação no app VIDaaS do celular; vale pelo período escolhido, de 1 hora a 7 dias).

O QR Code dos documentos assinados aponta para `site/receita/<id>` (função `netlify/functions/receita.mjs`).

Para testar o fluxo antes das credenciais da Valid, dá para cadastrar um certificado de teste
(`ASSINATURA_TESTE_CHAVE` em PKCS#8 PEM e `ASSINATURA_TESTE_CERT` em PEM) — o PDF sai com a marca
“TESTE — SEM VALIDADE”.

## Pacientes
Cada consulta tem a **área** (ginecológica, obstétrica/pré-natal, fertilidade, planejamento familiar,
climatério ou outra — cada uma com ícone e cor) e o **atendimento** (primeira consulta, retorno ou
procedimento). O número do retorno é contado sozinho dentro de cada área (1º, 2º, 3º retorno…), e uma
nova “primeira consulta” reinicia a contagem. Na lista de pacientes aparece, ao lado do nome, o selo da
área da última consulta, qual atendimento foi e as consultas anteriores.

Busca por nome, CPF, telefone, e-mail, convênio ou área; ordenação por nome (A–Z/Z–A), última consulta,
clínica (agrupado), idade ou cadastro; filtros por clínica, período da última consulta, área da última consulta e convênio.

## Financeiro (valores e produção)
Fica numa aba só, **Financeiro**, no menu — quem não usa o site para isso não vê valores em lugar nenhum
(o Início mostra só consultas e pacientes).
- **Financeiro → Tabela de valores**: quanto você recebe em cada clínica, por **serviço** e por **plano**
  (ex.: “Coleta de preventivo · Unimed · R$ 45”, “Consulta + preventivo · Bradesco · R$ 150”).
  Dá para copiar a tabela de uma clínica para outra e ajustar o que for diferente.
- **Na consulta**: o plano vem da ficha da paciente; ao escolher o serviço, o valor da tabela entra
  sozinho (e pode ser ajustado caso a caso). O valor fica gravado na consulta: mudar a tabela depois não
  altera o que já foi atendido. Em consulta finalizada, plano/serviço/valor ainda podem ser corrigidos
  (o prontuário continua protegido).
- **Financeiro → Produção**: total a receber por período (hoje, semana, mês, mês
  passado, ano ou datas escolhidas), por clínica, por plano e por serviço, lista dos atendimentos,
  alerta de atendimentos sem valor e **planilha** (CSV, abre no Excel/Google Planilhas).

## Sobre os documentos
- **Receituário simples**: medicamentos agrupados por via de uso, orientações, assinatura e rodapé da clínica.
- **Antimicrobianos** (RDC Anvisa 471/2021): saem automaticamente em **2 vias**, com idade e sexo
  da paciente e o quadro de registro de dispensação para a farmácia (validade de 10 dias).
- **Controle especial** (Portaria 344/98, ex.: antidepressivos): ficam **fora** deste PDF — desde a
  RDC 1.000/2025 a Receita de Controle Especial segue o modelo oficial da Anvisa.
- Também gera **Solicitação de exames** e **Registro da consulta** (cópia do prontuário).
- O PDF é para imprimir e assinar à mão, ou sai **assinado digitalmente** (veja acima).
- **Orientações** (folhetos com datas calculadas) e **Orçamento** também saem com a mesma identidade visual.

## Guarda do prontuário
O prontuário deve ser guardado por no mínimo 20 anos (Lei 13.787/2018). O Netlify Database faz backup
diário (guardado por 30 dias) e outro a cada publicação; mesmo assim, use **Perfil → Baixar cópia de
segurança** periodicamente e guarde o arquivo em lugar seguro.

## E-mails do login em português
Os modelos ficam em `emails/` (publicados junto com o site). No Netlify, **Identity → Emails**, aponte
*Invitation* para `/emails/convite.html`, *Recovery* para `/emails/nova-senha.html` e *Confirmation* para
`/emails/confirmacao.html`, com assuntos em português.

## Estrutura
- `index.html`, `styles.css`, `app.js` — interface
- `pdf.js` — geração dos documentos em PDF (receituário, exames, atestado, folhetos, orçamento, registro, livreto do ciclo)
- `ciclo.js` — calendário do ciclo ou do tratamento (dias, doses, controles e punção) usado no acompanhamento online
- `paciente.html` + `portal.js` — página da paciente (PIN e painel); `_redirects` faz o link curto `site/<nome-iniciais>`
- `data.js` — acesso ao servidor (`/api`) ou modo demonstração
- `config.js` — `SERVIDOR: true` liga o servidor; vazio = demonstração
- `modelos-base.js` — modelos básicos de atestado
- `assets.js` — fontes e logomarca embutidas para o PDF (gerado a partir de `assets/`)
- `server/` — código do servidor: `api.mjs` (rotas), `ops.mjs` (operações de dados), `identidade.mjs` (login),
  `assinatura.mjs` + `pdf-assinatura.mjs` (ICP-Brasil), `receita.mjs` (QR Code), `importar.mjs` (cópia única do Supabase)
- `netlify/functions/` — `api.mjs` (`/api/*`) e `receita.mjs` (`/receita/*`)
- `netlify/database/migrations/` — banco (tabelas, gatilhos do prontuário, funções da página da paciente, CID-10)
- `scripts/build.mjs` — copia o site para `dist/`; `scripts/dev.mjs` — servidor local de teste
- `supabase/` — banco antigo (Supabase), mantido como referência até o fim da migração
- `vendor/qrcode.js` — gerador de QR Code (MIT, Kazuhiko Arase)
- `vendor/pdf-lib.min.js` — junta PDFs no navegador (MIT, Andrew Dillon), carregado só quando usado

## Créditos
Fontes Cormorant Garamond e Jost (SIL Open Font License). Bibliotecas jsPDF, pdf-lib, pkijs, asn1js e node-postgres (licenças MIT/BSD).
