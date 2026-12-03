-- =====================================================================
--  Consultório Dra. Ana Paula Vianna — esquema do banco (Supabase)
--  Como usar: Supabase > SQL Editor > New query > cole tudo > Run.
--  Cada médica(o) cadastrada(o) só enxerga os próprios dados (RLS).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Perfil profissional (1 linha por usuário) ----------
create table if not exists public.perfis (
  id            uuid primary key references auth.users(id) on delete cascade,
  nome          text not null default '',
  tratamento    text not null default 'Dra.',
  especialidade text not null default 'Ginecologia e Fertilidade',
  crm           text not null default '',
  crm_uf        text not null default 'BA',
  rqe           text not null default '',
  telefone      text not null default '',
  email         text not null default '',
  cidade        text not null default '',
  pdf_tamanho   text not null default 'A4' check (pdf_tamanho in ('A4','A5')),
  pdf_marca_dagua boolean not null default true,
  modelos_iniciados boolean not null default false,  -- modelos sugeridos já carregados?
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- ---------- Clínicas onde ela atende ----------
create table if not exists public.clinicas (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome       text not null check (length(trim(nome)) > 0),
  endereco   text not null default '',
  bairro     text not null default '',
  cidade     text not null default '',
  uf         text not null default '',
  cep        text not null default '',
  telefone   text not null default '',
  email      text not null default '',
  ativa      boolean not null default true,
  criado_em  timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- ---------- Pacientes ----------
create table if not exists public.pacientes (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome             text not null check (length(trim(nome)) > 0),
  nome_social      text not null default '',
  data_nascimento  date,
  sexo             text not null default 'F' check (sexo in ('F','M','O')),
  cpf              text not null default '',
  telefone         text not null default '',
  email            text not null default '',
  endereco         text not null default '',
  cidade           text not null default '',
  uf               text not null default '',
  convenio         text not null default '',
  carteirinha      text not null default '',
  profissao        text not null default '',
  alergias         text not null default '',
  antecedentes     text not null default '',
  medicacoes_uso   text not null default '',
  observacoes      text not null default '',
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now()
);

-- ---------- Vínculo paciente x clínica (uma paciente, várias clínicas) ----------
create table if not exists public.paciente_clinicas (
  paciente_id uuid not null references public.pacientes(id) on delete cascade,
  clinica_id  uuid not null references public.clinicas(id) on delete restrict,
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  prontuario_local text not null default '',
  criado_em   timestamptz not null default now(),
  primary key (paciente_id, clinica_id)
);

-- ---------- Consultas (prontuário) ----------
create table if not exists public.consultas (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  paciente_id   uuid not null references public.pacientes(id) on delete restrict,
  clinica_id    uuid not null references public.clinicas(id) on delete restrict,
  data          timestamptz not null default now(),
  tipo          text not null default 'Consulta',
  status        text not null default 'rascunho' check (status in ('rascunho','finalizada')),
  registro      jsonb not null default '{}'::jsonb,   -- anamnese, exame físico, diagnóstico, conduta…
  prescricao    jsonb not null default '[]'::jsonb,   -- itens do receituário
  exames        jsonb not null default '[]'::jsonb,   -- exames solicitados
  orientacoes   text not null default '',
  adendos       jsonb not null default '[]'::jsonb,   -- acréscimos após finalizar
  finalizada_em timestamptz,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- ---------- Medicamentos favoritos ----------
create table if not exists public.favoritos (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nome          text not null,
  apresentacao  text not null default '',
  via           text not null default 'Oral',
  quantidade    text not null default '',
  posologia     text not null default '',
  antimicrobiano boolean not null default false,
  controlado    boolean not null default false,
  criado_em     timestamptz not null default now()
);

-- ---------- Índices ----------
create index if not exists clinicas_owner_idx   on public.clinicas(owner_id);
create index if not exists pacientes_owner_idx  on public.pacientes(owner_id, nome);
create index if not exists pc_owner_idx         on public.paciente_clinicas(owner_id);
create index if not exists pc_clinica_idx       on public.paciente_clinicas(clinica_id);
create index if not exists consultas_owner_idx  on public.consultas(owner_id, data desc);
create index if not exists consultas_pac_idx    on public.consultas(paciente_id, data desc);
create index if not exists consultas_cli_idx    on public.consultas(clinica_id);
create index if not exists favoritos_owner_idx  on public.favoritos(owner_id, nome);

-- ---------- atualizado_em automático ----------
create or replace function public.tg_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.atualizado_em := now(); return new; end $$;

drop trigger if exists touch_perfis on public.perfis;
create trigger touch_perfis before update on public.perfis for each row execute function public.tg_touch();
drop trigger if exists touch_clinicas on public.clinicas;
create trigger touch_clinicas before update on public.clinicas for each row execute function public.tg_touch();
drop trigger if exists touch_pacientes on public.pacientes;
create trigger touch_pacientes before update on public.pacientes for each row execute function public.tg_touch();

-- ---------- Integridade do prontuário ----------
-- Depois de finalizada, a consulta não muda: só aceita adendos (com data) e
-- a reimpressão. Também não pode ser apagada.
create or replace function public.tg_consulta_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'finalizada' then
      raise exception 'Consulta finalizada não pode ser excluída (prontuário).';
    end if;
    return old;
  end if;
  if old.status = 'finalizada' then
    if new.registro is distinct from old.registro
       or new.prescricao is distinct from old.prescricao
       or new.exames is distinct from old.exames
       or new.orientacoes is distinct from old.orientacoes
       or new.data is distinct from old.data
       or new.paciente_id is distinct from old.paciente_id
       or new.clinica_id is distinct from old.clinica_id
       or new.status <> 'finalizada'
       or jsonb_array_length(new.adendos) < jsonb_array_length(old.adendos) then
      raise exception 'Consulta finalizada: use um adendo para acrescentar informações.';
    end if;
  end if;
  if new.status = 'finalizada' and old.status = 'rascunho' then
    new.finalizada_em := now();
  end if;
  new.atualizado_em := now();
  return new;
end $$;

drop trigger if exists consulta_guard_upd on public.consultas;
create trigger consulta_guard_upd before update on public.consultas for each row execute function public.tg_consulta_guard();
drop trigger if exists consulta_guard_del on public.consultas;
create trigger consulta_guard_del before delete on public.consultas for each row execute function public.tg_consulta_guard();

-- ---------- Perfil criado no cadastro ----------
create or replace function public.tg_novo_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.perfis (id, nome, crm, crm_uf, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nome', ''),
    coalesce(new.raw_user_meta_data->>'crm', ''),
    coalesce(nullif(new.raw_user_meta_data->>'crm_uf', ''), 'BA'),
    coalesce(new.email, '')
  ) on conflict (id) do nothing;
  return new;
end $$;

revoke execute on function public.tg_novo_usuario() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.tg_novo_usuario();

-- ---------- Segurança: cada usuário só vê o que é seu ----------
alter table public.perfis            enable row level security;
alter table public.clinicas          enable row level security;
alter table public.pacientes         enable row level security;
alter table public.paciente_clinicas enable row level security;
alter table public.consultas         enable row level security;
alter table public.favoritos         enable row level security;

drop policy if exists perfis_dono on public.perfis;
create policy perfis_dono on public.perfis for all to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists clinicas_dono on public.clinicas;
create policy clinicas_dono on public.clinicas for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

drop policy if exists pacientes_dono on public.pacientes;
create policy pacientes_dono on public.pacientes for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

drop policy if exists pc_dono on public.paciente_clinicas;
create policy pc_dono on public.paciente_clinicas for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.pacientes p where p.id = paciente_id and p.owner_id = (select auth.uid()))
    and exists (select 1 from public.clinicas c where c.id = clinica_id and c.owner_id = (select auth.uid()))
  );

drop policy if exists consultas_dono on public.consultas;
create policy consultas_dono on public.consultas for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.pacientes p where p.id = paciente_id and p.owner_id = (select auth.uid()))
    and exists (select 1 from public.clinicas c where c.id = clinica_id and c.owner_id = (select auth.uid()))
  );

drop policy if exists favoritos_dono on public.favoritos;
create policy favoritos_dono on public.favoritos for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- Sem acesso anônimo a nada.
revoke all on all tables in schema public from anon;

-- =====================================================================
--  Modelos prontos (prescrição, solicitação de exames, atestado)
--  conteudo:
--    prescricao → { itens:[{nome,apresentacao,via,quantidade,posologia,antimicrobiano,controlado}], orientacoes }
--    exames     → { exames:[{nome}], indicacao }
--    atestado   → { titulo, texto }   (texto aceita {paciente} {cpf} {data} {hora} {dias} …)
--    texto      → { campo, texto, auto }  (texto padrão de um campo da consulta; auto = já vem preenchido)
-- =====================================================================
create table if not exists public.modelos (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tipo          text not null check (tipo in ('prescricao','exames','atestado','texto','orientacao','orcamento')),
  nome          text not null check (length(trim(nome)) > 0),
  conteudo      jsonb not null default '{}'::jsonb,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists modelos_owner_idx on public.modelos(owner_id, tipo, nome);
drop trigger if exists touch_modelos on public.modelos;
create trigger touch_modelos before update on public.modelos for each row execute function public.tg_touch();
alter table public.modelos enable row level security;
drop policy if exists modelos_dono on public.modelos;
create policy modelos_dono on public.modelos for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.modelos from anon;

-- Bancos criados antes desta coluna existir
alter table public.perfis add column if not exists modelos_iniciados boolean not null default false;

-- =====================================================================
--  CID-10 (DATASUS) — referência compartilhada, somente leitura
--  Dados: rode supabase/cid10_importar.sql depois deste arquivo.
-- =====================================================================
create table if not exists public.cid10 (
  codigo     text primary key,
  descricao  text not null,
  nivel      text not null check (nivel in ('categoria','subcategoria')),
  capitulo   smallint,
  restr_sexo text check (restr_sexo in ('F','M')),
  busca      text not null
);
create index if not exists cid10_busca_idx on public.cid10 (busca text_pattern_ops);
alter table public.cid10 enable row level security;
drop policy if exists cid10_leitura on public.cid10;
create policy cid10_leitura on public.cid10 for select to authenticated using (true);
revoke all on public.cid10 from anon;
revoke insert, update, delete, truncate on public.cid10 from authenticated;

-- =====================================================================
--  Documentos emitidos (receitas, atestados, exames, orientações, registros)
--  Imutáveis: só podem ser anulados (com motivo). PDFs no bucket privado.
-- =====================================================================
create table if not exists public.documentos (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  paciente_id      uuid not null references public.pacientes(id) on delete restrict,
  consulta_id      uuid references public.consultas(id) on delete set null,
  clinica_id       uuid references public.clinicas(id) on delete restrict,
  tipo             text not null check (tipo in ('receita','exames','atestado','orientacoes','registro','orcamento')),
  titulo           text not null,
  nome_arquivo     text not null,
  emitido_em       timestamptz not null default now(),
  dados            jsonb not null default '{}'::jsonb,
  resumo           text not null default '',
  arquivo_path     text,
  paginas          smallint,
  anulado_em       timestamptz,
  motivo_anulacao  text not null default ''
);
create index if not exists documentos_pac_idx on public.documentos(paciente_id, emitido_em desc);
create index if not exists documentos_owner_idx on public.documentos(owner_id, emitido_em desc);
create index if not exists documentos_consulta_idx on public.documentos(consulta_id);
create index if not exists documentos_clinica_idx on public.documentos(clinica_id);

create or replace function public.tg_documento_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Documento emitido não pode ser excluído; use "Anular".';
  end if;
  if new.paciente_id is distinct from old.paciente_id or new.tipo is distinct from old.tipo
     or new.titulo is distinct from old.titulo or new.dados is distinct from old.dados
     or new.emitido_em is distinct from old.emitido_em or new.nome_arquivo is distinct from old.nome_arquivo
     or new.clinica_id is distinct from old.clinica_id or new.owner_id is distinct from old.owner_id
     or (old.arquivo_path is not null and new.arquivo_path is distinct from old.arquivo_path)
     or (old.anulado_em is not null and new.anulado_em is distinct from old.anulado_em) then
    raise exception 'Documento emitido não pode ser alterado.';
  end if;
  if new.consulta_id is distinct from old.consulta_id and new.consulta_id is not null then
    raise exception 'Documento emitido não pode ser alterado.';
  end if;
  return new;
end $$;
drop trigger if exists documento_guard_upd on public.documentos;
create trigger documento_guard_upd before update on public.documentos for each row execute function public.tg_documento_guard();
drop trigger if exists documento_guard_del on public.documentos;
create trigger documento_guard_del before delete on public.documentos for each row execute function public.tg_documento_guard();

alter table public.documentos enable row level security;
drop policy if exists documentos_ler on public.documentos;
create policy documentos_ler on public.documentos for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists documentos_criar on public.documentos;
create policy documentos_criar on public.documentos for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.pacientes p where p.id = paciente_id and p.owner_id = (select auth.uid()))
    and (clinica_id is null or exists (select 1 from public.clinicas c where c.id = clinica_id and c.owner_id = (select auth.uid())))
    and (consulta_id is null or exists (select 1 from public.consultas c where c.id = consulta_id and c.owner_id = (select auth.uid())))
  );
drop policy if exists documentos_anular on public.documentos;
create policy documentos_anular on public.documentos for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.documentos from anon;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documentos', 'documentos', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf'];
drop policy if exists documentos_pdf_ler on storage.objects;
create policy documentos_pdf_ler on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists documentos_pdf_enviar on storage.objects;
create policy documentos_pdf_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- =====================================================================
--  Histórico de envios à paciente (e-mail / WhatsApp)
-- =====================================================================
create table if not exists public.envios (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  paciente_id uuid not null references public.pacientes(id) on delete restrict,
  canal       text not null check (canal in ('email','whatsapp')),
  destino     text not null default '',
  documentos  uuid[] not null default '{}',
  criado_em   timestamptz not null default now()
);
create index if not exists envios_pac_idx on public.envios(paciente_id, criado_em desc);
create index if not exists envios_owner_idx on public.envios(owner_id);
alter table public.envios enable row level security;
drop policy if exists envios_ler on public.envios;
create policy envios_ler on public.envios for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists envios_criar on public.envios;
create policy envios_criar on public.envios for insert to authenticated
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.pacientes p where p.id = paciente_id and p.owner_id = (select auth.uid())));
revoke all on public.envios from anon;

-- =====================================================================
--  v4 — folhetos de orientação, orçamentos e assinatura digital
--  (as listas de tipos já incluem os do v7 e v8, para o arquivo rodar de novo
--   sem erro num banco que já tenha livretos)
-- =====================================================================
alter table public.modelos drop constraint if exists modelos_tipo_check;
alter table public.modelos add constraint modelos_tipo_check
  check (tipo in ('prescricao','exames','atestado','texto','orientacao','orcamento','livreto','ciclo','etapas'));
alter table public.documentos drop constraint if exists documentos_tipo_check;
alter table public.documentos add constraint documentos_tipo_check
  check (tipo in ('receita','exames','atestado','orientacoes','registro','orcamento','livreto'));

alter table public.perfis add column if not exists assinatura_provedor text not null default '';
alter table public.perfis add column if not exists assinatura_cpf      text not null default '';
alter table public.perfis add column if not exists assinatura_duracao  integer not null default 43200;
alter table public.perfis add column if not exists sugestoes_versao    integer not null default 1;

-- Autorizações do certificado em nuvem (tokens). Só a função assinar-documento (service role) acessa.
create table if not exists public.assinatura_sessoes (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  provedor      text not null check (provedor in ('vidaas','teste')),
  estado        text not null check (estado in ('pendente','ativa')),
  code          text,
  code_verifier text,
  access_token  text,
  duracao       integer,
  expira_em     timestamptz not null,
  criado_em     timestamptz not null default now()
);
create index if not exists assinatura_sessoes_owner_idx on public.assinatura_sessoes(owner_id, estado, expira_em desc);
alter table public.assinatura_sessoes enable row level security;
revoke all on public.assinatura_sessoes from anon, authenticated;

-- =====================================================================
--  v5 — área da consulta (ginecológica, obstétrica, fertilidade...).
--  "tipo" passa a ser o atendimento: Primeira consulta, Retorno ou Procedimento;
--  o número do retorno é calculado por área no aplicativo.
-- =====================================================================
alter table public.consultas add column if not exists area text not null default '';
-- =====================================================================
--  v6 — valores recebidos por clínica, serviço e plano; produção
-- =====================================================================
create table if not exists public.valores (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  clinica_id  uuid not null references public.clinicas(id) on delete cascade,
  servico     text not null check (length(trim(servico)) > 0),
  plano       text not null default 'Particular' check (length(trim(plano)) > 0),
  valor       numeric(10,2) not null check (valor >= 0),
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (clinica_id, servico, plano)
);
create index if not exists valores_owner_idx on public.valores(owner_id, clinica_id);
drop trigger if exists touch_valores on public.valores;
create trigger touch_valores before update on public.valores for each row execute function public.tg_touch();
alter table public.valores enable row level security;
drop policy if exists valores_dono on public.valores;
create policy valores_dono on public.valores for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.clinicas c where c.id = clinica_id and c.owner_id = (select auth.uid())));
revoke all on public.valores from anon;

-- o que foi feito em cada consulta e quanto ela recebe (o valor fica gravado na consulta)
alter table public.consultas add column if not exists plano   text not null default '';
alter table public.consultas add column if not exists servico text not null default '';
alter table public.consultas add column if not exists valor   numeric(10,2) check (valor is null or valor >= 0);
-- =====================================================================
--  v7 — livreto do ciclo de tratamento (fertilidade).
--  O ciclo (medicações, controles, procedimento) fica no prontuário, em
--  consultas.registro->'ciclo_tratamento' (jsonb, sem coluna nova); os textos
--  do livreto são modelos do tipo 'livreto'; o PDF emitido é um documento 'livreto'.
-- =====================================================================
alter table public.modelos drop constraint if exists modelos_tipo_check;
alter table public.modelos add constraint modelos_tipo_check
  check (tipo in ('prescricao','exames','atestado','texto','orientacao','orcamento','livreto','ciclo','etapas'));
alter table public.documentos drop constraint if exists documentos_tipo_check;
alter table public.documentos add constraint documentos_tipo_check
  check (tipo in ('receita','exames','atestado','orientacoes','registro','orcamento','livreto'));
-- =====================================================================
--  v8 — protocolos padrão do ciclo (fertilidade): modelos do tipo 'ciclo',
--  com medicações, controles, reta final e procedimento contados em dias a
--  partir do Dia 01. (As listas do v4 e do v7 acima já incluem 'ciclo'.)
-- =====================================================================
alter table public.modelos drop constraint if exists modelos_tipo_check;
alter table public.modelos add constraint modelos_tipo_check
  check (tipo in ('prescricao','exames','atestado','texto','orientacao','orcamento','livreto','ciclo','etapas'));
-- =====================================================================
--  v9 — a especialidade da marca passa a ser "Ginecologia e Reprodução".
--  (O perfil que já existia foi atualizado uma vez, na migração aplicada;
--   aqui fica só o novo padrão, para não sobrescrever o que a médica escolher no Perfil.)
-- =====================================================================
alter table public.perfis alter column especialidade set default 'Ginecologia e Reprodução';
-- =====================================================================
--  v10 — padrões de etapas do livreto: modelos do tipo 'etapas'
--  (conteudo = { etapas: texto, uma por linha; protocolos: tratamentos em que
--  já vêm escolhidos }). As listas do v4, v7 e v8 acima já incluem 'etapas',
--  para o arquivo continuar rodando de novo sem erro.
-- =====================================================================
alter table public.modelos drop constraint if exists modelos_tipo_check;
alter table public.modelos add constraint modelos_tipo_check
  check (tipo in ('prescricao','exames','atestado','texto','orientacao','orcamento','livreto','ciclo','etapas'));
-- =====================================================================
--  v11 — acompanhamento online da paciente.
--  Cada paciente tem uma página própria, num endereço curto com as iniciais
--  (ex.: site/msl). Ela entra com os 6 primeiros números do CPF, vê o plano do
--  tratamento e marca as medicações que já usou; a médica acompanha e muda o
--  plano pelo app.
--    plano     = o ciclo (mesmo formato de registro.ciclo_tratamento);
--    info      = textos da página (primeiro nome, contatos, etapas, cuidados), montados pelo app;
--    marcacoes = { "AAAA-MM-DD|medicacao|HH:MM": { em, por: 'paciente' | 'medica' } };
--    notas     = { "AAAA-MM-DD": { texto, em } } (o que a paciente escreve no dia).
--  A paciente não tem login: só as funções portal_* (security definer) leem e
--  gravam, com sessão por token (guardado só o hash) e limite de tentativas do PIN.
--  Nada é apagado: a médica só bloqueia o acesso (ativo = false).
-- =====================================================================
create table if not exists public.acompanhamentos (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  paciente_id       uuid not null unique references public.pacientes(id) on delete restrict,
  consulta_id       uuid references public.consultas(id) on delete set null,
  slug              text not null unique check (slug ~ '^[a-z]{2,10}[0-9]{0,3}$'),
  ativo             boolean not null default true,
  plano             jsonb not null default '{}'::jsonb,
  info              jsonb not null default '{}'::jsonb,
  recado            text not null default '' check (length(recado) <= 2000),
  marcacoes         jsonb not null default '{}'::jsonb,
  notas             jsonb not null default '{}'::jsonb,
  paciente_viu_em   timestamptz,
  paciente_mudou_em timestamptz,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now()
);
create index if not exists acompanhamentos_owner_idx on public.acompanhamentos(owner_id);

-- "atualizado_em" = quando a médica mudou o plano (não quando a paciente marca)
create or replace function public.tg_acomp_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.plano, new.info, new.recado, new.ativo) is distinct from (old.plano, old.info, old.recado, old.ativo) then
    new.atualizado_em := now();
  end if;
  return new;
end $$;
drop trigger if exists touch_acompanhamentos on public.acompanhamentos;
create trigger touch_acompanhamentos before update on public.acompanhamentos for each row execute function public.tg_acomp_touch();

alter table public.acompanhamentos enable row level security;
drop policy if exists acompanhamentos_ler on public.acompanhamentos;
create policy acompanhamentos_ler on public.acompanhamentos for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists acompanhamentos_criar on public.acompanhamentos;
create policy acompanhamentos_criar on public.acompanhamentos for insert to authenticated
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.pacientes p where p.id = paciente_id and p.owner_id = (select auth.uid())));
drop policy if exists acompanhamentos_mudar on public.acompanhamentos;
create policy acompanhamentos_mudar on public.acompanhamentos for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.pacientes p where p.id = paciente_id and p.owner_id = (select auth.uid())));
revoke all on public.acompanhamentos from anon;

-- Sessões da paciente (hash do token) e tentativas erradas do PIN: só as funções acessam
create table if not exists public.acompanhamento_sessoes (
  token_hash        text primary key,
  acompanhamento_id uuid not null references public.acompanhamentos(id) on delete cascade,
  criado_em         timestamptz not null default now(),
  expira_em         timestamptz not null
);
create index if not exists acomp_sessoes_idx on public.acompanhamento_sessoes(acompanhamento_id);
alter table public.acompanhamento_sessoes enable row level security;
revoke all on public.acompanhamento_sessoes from anon, authenticated;

create table if not exists public.acompanhamento_tentativas (
  id   bigint generated always as identity primary key,
  slug text not null,
  em   timestamptz not null default now()
);
create index if not exists acomp_tentativas_idx on public.acompanhamento_tentativas(slug, em desc);
alter table public.acompanhamento_tentativas enable row level security;
revoke all on public.acompanhamento_tentativas from anon, authenticated;

-- link bloqueado pela médica: quem estava conectada sai (ao liberar de novo, entra com o PIN)
create or replace function public.tg_acomp_bloqueio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.ativo and not new.ativo then delete from public.acompanhamento_sessoes where acompanhamento_id = new.id; end if;
  return null;
end $$;
revoke all on function public.tg_acomp_bloqueio() from public, anon, authenticated;
drop trigger if exists bloqueio_acompanhamentos on public.acompanhamentos;
create trigger bloqueio_acompanhamentos after update of ativo on public.acompanhamentos for each row execute function public.tg_acomp_bloqueio();

-- acompanhamento da sessão (token válido, não vencido, acesso liberado) — uso interno
create or replace function public.portal_sessao(p_token text) returns public.acompanhamentos
language sql stable security definer set search_path = '' as $$
  select a.* from public.acompanhamento_sessoes s
  join public.acompanhamentos a on a.id = s.acompanhamento_id
  where s.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    and s.expira_em > now() and a.ativo
$$;

-- o que a página da paciente recebe (nada da ficha além do primeiro nome, que vem em info)
create or replace function public.portal_payload(a public.acompanhamentos) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('slug', a.slug, 'plano', a.plano, 'info', a.info, 'recado', a.recado,
    'marcacoes', a.marcacoes, 'notas', a.notas, 'atualizado_em', a.atualizado_em)
$$;

-- entrada: link (iniciais) + 6 primeiros números do CPF; 5 erros seguidos bloqueiam por 15 minutos
create or replace function public.portal_entrar(p_slug text, p_pin text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_slug   text := lower(left(regexp_replace(coalesce(p_slug, ''), '[^a-zA-Z0-9]', '', 'g'), 20));
  v_pin    text := left(regexp_replace(coalesce(p_pin, ''), '\D', '', 'g'), 11);
  v_falhas integer;
  v_a      public.acompanhamentos;
  v_cpf    text;
  v_token  text;
begin
  if v_slug = '' then return jsonb_build_object('erro', 'link'); end if;
  delete from public.acompanhamento_tentativas where em < now() - interval '1 day';
  select count(*) into v_falhas from public.acompanhamento_tentativas where slug = v_slug and em > now() - interval '15 minutes';
  if v_falhas >= 5 then return jsonb_build_object('erro', 'bloqueado'); end if;
  select a.* into v_a from public.acompanhamentos a where a.slug = v_slug and a.ativo;
  if v_a.id is not null then
    select regexp_replace(p.cpf, '\D', '', 'g') into v_cpf from public.pacientes p where p.id = v_a.paciente_id;
  end if;
  if v_a.id is null or length(coalesce(v_cpf, '')) < 6 or length(v_pin) <> 6 or v_pin <> left(v_cpf, 6) then
    insert into public.acompanhamento_tentativas (slug) values (v_slug);
    return jsonb_build_object('erro', case when v_falhas + 1 >= 5 then 'bloqueado' else 'pin' end, 'restam', greatest(0, 4 - v_falhas));
  end if;
  delete from public.acompanhamento_tentativas where slug = v_slug;
  delete from public.acompanhamento_sessoes where expira_em < now();
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.acompanhamento_sessoes (token_hash, acompanhamento_id, expira_em)
    values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_a.id, now() + interval '30 days');
  update public.acompanhamentos set paciente_viu_em = now() where id = v_a.id;
  return jsonb_build_object('token', v_token, 'dados', public.portal_payload(v_a));
end $$;

create or replace function public.portal_dados(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_a public.acompanhamentos;
begin
  select * into v_a from public.portal_sessao(p_token);
  if v_a.id is null then return jsonb_build_object('erro', 'sessao'); end if;
  update public.acompanhamentos set paciente_viu_em = now() where id = v_a.id;
  return jsonb_build_object('dados', public.portal_payload(v_a));
end $$;

-- a paciente marca (ou desmarca) uma dose
create or replace function public.portal_marcar(p_token text, p_chave text, p_feito boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_a public.acompanhamentos; v_m jsonb;
begin
  select * into v_a from public.portal_sessao(p_token);
  if v_a.id is null then return jsonb_build_object('erro', 'sessao'); end if;
  if p_chave is null or p_chave !~ '^[0-9a-z|:._-]{3,90}$' then return jsonb_build_object('erro', 'chave'); end if;
  if coalesce(p_feito, false) and not (v_a.marcacoes ? p_chave) and (select count(*) from jsonb_object_keys(v_a.marcacoes)) >= 1500 then
    return jsonb_build_object('erro', 'limite');
  end if;
  update public.acompanhamentos
     set marcacoes = case when coalesce(p_feito, false)
                          then marcacoes || jsonb_build_object(p_chave, jsonb_build_object('em', now(), 'por', 'paciente'))
                          else marcacoes - p_chave end,
         paciente_mudou_em = now(), paciente_viu_em = now()
   where id = v_a.id
   returning marcacoes into v_m;
  return jsonb_build_object('marcacoes', v_m);
end $$;

-- a paciente escreve como está no dia (vazio apaga a anotação daquele dia)
create or replace function public.portal_nota(p_token text, p_dia text, p_texto text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_a public.acompanhamentos; v_n jsonb; v_t text := left(trim(coalesce(p_texto, '')), 600);
begin
  select * into v_a from public.portal_sessao(p_token);
  if v_a.id is null then return jsonb_build_object('erro', 'sessao'); end if;
  if p_dia is null or p_dia !~ '^(\d{4}-\d{2}-\d{2}|d\d{1,2})$' then return jsonb_build_object('erro', 'dia'); end if;
  if v_t <> '' and not (v_a.notas ? p_dia) and (select count(*) from jsonb_object_keys(v_a.notas)) >= 120 then
    return jsonb_build_object('erro', 'limite');
  end if;
  update public.acompanhamentos
     set notas = case when v_t = '' then notas - p_dia else notas || jsonb_build_object(p_dia, jsonb_build_object('texto', v_t, 'em', now())) end,
         paciente_mudou_em = now(), paciente_viu_em = now()
   where id = v_a.id
   returning notas into v_n;
  return jsonb_build_object('notas', v_n);
end $$;

create or replace function public.portal_sair(p_token text) returns jsonb
language sql volatile security definer set search_path = '' as $$
  delete from public.acompanhamento_sessoes where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  select jsonb_build_object('ok', true)
$$;

-- a médica marca por ela (ex.: a paciente avisou por telefone); RLS: só o que é dela
create or replace function public.acompanhamento_marcar(p_id uuid, p_chave text, p_feito boolean) returns jsonb
language sql volatile set search_path = '' as $$
  update public.acompanhamentos
     set marcacoes = case when coalesce(p_feito, false)
                          then marcacoes || jsonb_build_object(p_chave, jsonb_build_object('em', now(), 'por', 'medica'))
                          else marcacoes - p_chave end
   where id = p_id and p_chave ~ '^[0-9a-z|:._-]{3,90}$'
  returning marcacoes
$$;

revoke all on function public.portal_sessao(text) from public, anon, authenticated;
revoke all on function public.portal_payload(public.acompanhamentos) from public, anon, authenticated;
revoke all on function public.portal_entrar(text, text) from public;
revoke all on function public.portal_dados(text) from public;
revoke all on function public.portal_marcar(text, text, boolean) from public;
revoke all on function public.portal_nota(text, text, text) from public;
revoke all on function public.portal_sair(text) from public;
revoke all on function public.acompanhamento_marcar(uuid, text, boolean) from public, anon;
grant execute on function public.portal_entrar(text, text) to anon, authenticated;
grant execute on function public.portal_dados(text) to anon, authenticated;
grant execute on function public.portal_marcar(text, text, boolean) to anon, authenticated;
grant execute on function public.portal_nota(text, text, text) to anon, authenticated;
grant execute on function public.portal_sair(text) to anon, authenticated;
grant execute on function public.acompanhamento_marcar(uuid, text, boolean) to authenticated;

-- =====================================================================
--  v12 — link da paciente com o primeiro nome e as iniciais do sobrenome
--  (mariana-sl, mariana-sl2…); a médica também pode trocar o link
--  (letras, números e hífen, de 2 a 40 caracteres).
-- =====================================================================
alter table public.acompanhamentos drop constraint if exists acompanhamentos_slug_check;
alter table public.acompanhamentos add constraint acompanhamentos_slug_check
  check (length(slug) between 2 and 40 and slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$');

create or replace function public.portal_entrar(p_slug text, p_pin text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_slug   text := lower(left(regexp_replace(coalesce(p_slug, ''), '[^a-zA-Z0-9-]', '', 'g'), 40));
  v_pin    text := left(regexp_replace(coalesce(p_pin, ''), '\D', '', 'g'), 11);
  v_falhas integer;
  v_a      public.acompanhamentos;
  v_cpf    text;
  v_token  text;
begin
  if v_slug = '' then return jsonb_build_object('erro', 'link'); end if;
  delete from public.acompanhamento_tentativas where em < now() - interval '1 day';
  select count(*) into v_falhas from public.acompanhamento_tentativas where slug = v_slug and em > now() - interval '15 minutes';
  if v_falhas >= 5 then return jsonb_build_object('erro', 'bloqueado'); end if;
  select a.* into v_a from public.acompanhamentos a where a.slug = v_slug and a.ativo;
  if v_a.id is not null then
    select regexp_replace(p.cpf, '\D', '', 'g') into v_cpf from public.pacientes p where p.id = v_a.paciente_id;
  end if;
  if v_a.id is null or length(coalesce(v_cpf, '')) < 6 or length(v_pin) <> 6 or v_pin <> left(v_cpf, 6) then
    insert into public.acompanhamento_tentativas (slug) values (v_slug);
    return jsonb_build_object('erro', case when v_falhas + 1 >= 5 then 'bloqueado' else 'pin' end, 'restam', greatest(0, 4 - v_falhas));
  end if;
  delete from public.acompanhamento_tentativas where slug = v_slug;
  delete from public.acompanhamento_sessoes where expira_em < now();
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.acompanhamento_sessoes (token_hash, acompanhamento_id, expira_em)
    values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_a.id, now() + interval '30 days');
  update public.acompanhamentos set paciente_viu_em = now() where id = v_a.id;
  return jsonb_build_object('token', v_token, 'dados', public.portal_payload(v_a));
end $$;
