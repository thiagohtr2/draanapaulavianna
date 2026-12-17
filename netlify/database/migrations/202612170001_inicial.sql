-- =====================================================================
--  Consultório Dra. Ana Paula Vianna — banco no Netlify Database (Postgres)
--  Mesmo esquema que existia no Supabase (supabase/schema.sql, até a v12),
--  com duas trocas:
--    * auth.users (Supabase Auth)  → app.contas (ligada ao Netlify Identity)
--    * auth.uid()                  → app.uid() (a conta da requisição, que a
--                                    função /api grava em app.user_id em
--                                    cada transação)
--  Não há RLS: o navegador não fala com o banco. Toda leitura e escrita passa
--  pela função /api, que filtra por owner_id = app.uid(); os gatilhos
--  tg_mesmo_dono conferem, no próprio banco, que paciente, clínica e consulta
--  citadas numa linha são da mesma conta.
--  Este arquivo é aplicado uma vez pelo Netlify. Mudanças futuras entram em
--  arquivos novos nesta pasta — nunca edite um arquivo já aplicado.
-- =====================================================================

create schema if not exists app;

-- ---------- Contas (uma por pessoa que entra no app) ----------
create table app.contas (
  id          uuid primary key default gen_random_uuid(),
  email       text not null unique check (email = lower(email)),
  identity_id uuid unique,                -- usuário do Netlify Identity (preenchido no primeiro login)
  meta        jsonb not null default '{}'::jsonb,  -- nome/crm/crm_uf informados no cadastro
  criado_em   timestamptz not null default now()
);

-- conta da requisição (equivalente ao auth.uid() do Supabase)
create function app.uid() returns uuid
language sql stable set search_path = '' as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- ---------- Perfil profissional (1 linha por conta) ----------
create table public.perfis (
  id            uuid primary key references app.contas(id) on delete cascade,
  nome          text not null default '',
  tratamento    text not null default 'Dra.',
  especialidade text not null default 'Ginecologia e Reprodução',
  crm           text not null default '',
  crm_uf        text not null default 'BA',
  rqe           text not null default '',
  telefone      text not null default '',
  email         text not null default '',
  cidade        text not null default '',
  pdf_tamanho   text not null default 'A4' check (pdf_tamanho in ('A4','A5')),
  pdf_marca_dagua boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  modelos_iniciados boolean not null default false,
  assinatura_provedor text not null default '',
  assinatura_cpf      text not null default '',
  assinatura_duracao  integer not null default 43200,
  sugestoes_versao    integer not null default 1
);

-- ---------- Clínicas ----------
create table public.clinicas (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default app.uid() references app.contas(id) on delete cascade,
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
create table public.pacientes (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null default app.uid() references app.contas(id) on delete cascade,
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

-- ---------- Vínculo paciente x clínica ----------
create table public.paciente_clinicas (
  paciente_id uuid not null references public.pacientes(id) on delete cascade,
  clinica_id  uuid not null references public.clinicas(id) on delete restrict,
  owner_id    uuid not null default app.uid() references app.contas(id) on delete cascade,
  prontuario_local text not null default '',
  criado_em   timestamptz not null default now(),
  primary key (paciente_id, clinica_id)
);

-- ---------- Consultas (prontuário) ----------
create table public.consultas (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default app.uid() references app.contas(id) on delete cascade,
  paciente_id   uuid not null references public.pacientes(id) on delete restrict,
  clinica_id    uuid not null references public.clinicas(id) on delete restrict,
  data          timestamptz not null default now(),
  tipo          text not null default 'Consulta',
  status        text not null default 'rascunho' check (status in ('rascunho','finalizada')),
  registro      jsonb not null default '{}'::jsonb,
  prescricao    jsonb not null default '[]'::jsonb,
  exames        jsonb not null default '[]'::jsonb,
  orientacoes   text not null default '',
  adendos       jsonb not null default '[]'::jsonb,
  finalizada_em timestamptz,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  area          text not null default '',
  plano         text not null default '',
  servico       text not null default '',
  valor         numeric(10,2) check (valor is null or valor >= 0)
);

-- ---------- Medicamentos favoritos ----------
create table public.favoritos (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default app.uid() references app.contas(id) on delete cascade,
  nome          text not null,
  apresentacao  text not null default '',
  via           text not null default 'Oral',
  quantidade    text not null default '',
  posologia     text not null default '',
  antimicrobiano boolean not null default false,
  controlado    boolean not null default false,
  criado_em     timestamptz not null default now()
);

-- ---------- Modelos prontos ----------
create table public.modelos (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default app.uid() references app.contas(id) on delete cascade,
  tipo          text not null check (tipo in ('prescricao','exames','atestado','texto','orientacao','orcamento','livreto','ciclo','etapas')),
  nome          text not null check (length(trim(nome)) > 0),
  conteudo      jsonb not null default '{}'::jsonb,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- ---------- CID-10 (referência compartilhada; dados na migração seguinte) ----------
create table public.cid10 (
  codigo     text primary key,
  descricao  text not null,
  nivel      text not null check (nivel in ('categoria','subcategoria')),
  capitulo   smallint,
  restr_sexo text check (restr_sexo in ('F','M')),
  busca      text not null
);
create index cid10_busca_idx on public.cid10 (busca text_pattern_ops);

-- ---------- Documentos emitidos (imutáveis; PDFs no Netlify Blobs) ----------
create table public.documentos (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null default app.uid() references app.contas(id) on delete cascade,
  paciente_id      uuid not null references public.pacientes(id) on delete restrict,
  consulta_id      uuid references public.consultas(id) on delete set null,
  clinica_id       uuid references public.clinicas(id) on delete restrict,
  tipo             text not null check (tipo in ('receita','exames','atestado','orientacoes','registro','orcamento','livreto')),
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

-- links temporários de um PDF (o que era o "signed URL" do Supabase Storage):
-- guardamos só o hash do token
create table public.documento_links (
  token_hash   text primary key,
  documento_id uuid not null references public.documentos(id) on delete cascade,
  owner_id     uuid not null default app.uid() references app.contas(id) on delete cascade,
  download     boolean not null default true,
  expira_em    timestamptz not null,
  criado_em    timestamptz not null default now()
);

-- ---------- Envios à paciente ----------
create table public.envios (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default app.uid() references app.contas(id) on delete cascade,
  paciente_id uuid not null references public.pacientes(id) on delete restrict,
  canal       text not null check (canal in ('email','whatsapp')),
  destino     text not null default '',
  documentos  uuid[] not null default '{}',
  criado_em   timestamptz not null default now()
);

-- ---------- Autorizações do certificado em nuvem (só a função de assinatura usa) ----------
create table public.assinatura_sessoes (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references app.contas(id) on delete cascade,
  provedor      text not null check (provedor in ('vidaas','teste')),
  estado        text not null check (estado in ('pendente','ativa')),
  code          text,
  code_verifier text,
  access_token  text,
  duracao       integer,
  expira_em     timestamptz not null,
  criado_em     timestamptz not null default now()
);

-- ---------- Valores por clínica, serviço e plano ----------
create table public.valores (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default app.uid() references app.contas(id) on delete cascade,
  clinica_id  uuid not null references public.clinicas(id) on delete cascade,
  servico     text not null check (length(trim(servico)) > 0),
  plano       text not null default 'Particular' check (length(trim(plano)) > 0),
  valor       numeric(10,2) not null check (valor >= 0),
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (clinica_id, servico, plano)
);

-- ---------- Acompanhamento online da paciente ----------
create table public.acompanhamentos (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null default app.uid() references app.contas(id) on delete cascade,
  paciente_id       uuid not null unique references public.pacientes(id) on delete restrict,
  consulta_id       uuid references public.consultas(id) on delete set null,
  slug              text not null unique,
  ativo             boolean not null default true,
  plano             jsonb not null default '{}'::jsonb,
  info              jsonb not null default '{}'::jsonb,
  recado            text not null default '' check (length(recado) <= 2000),
  marcacoes         jsonb not null default '{}'::jsonb,
  notas             jsonb not null default '{}'::jsonb,
  paciente_viu_em   timestamptz,
  paciente_mudou_em timestamptz,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  constraint acompanhamentos_slug_check
    check (length(slug) between 2 and 40 and slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$')
);

create table public.acompanhamento_sessoes (
  token_hash        text primary key,
  acompanhamento_id uuid not null references public.acompanhamentos(id) on delete cascade,
  criado_em         timestamptz not null default now(),
  expira_em         timestamptz not null
);

create table public.acompanhamento_tentativas (
  id   bigint generated always as identity primary key,
  slug text not null,
  em   timestamptz not null default now()
);

-- ---------- Índices ----------
create index clinicas_owner_idx   on public.clinicas(owner_id);
create index pacientes_owner_idx  on public.pacientes(owner_id, nome);
create index pc_owner_idx         on public.paciente_clinicas(owner_id);
create index pc_clinica_idx       on public.paciente_clinicas(clinica_id);
create index consultas_owner_idx  on public.consultas(owner_id, data desc);
create index consultas_pac_idx    on public.consultas(paciente_id, data desc);
create index consultas_cli_idx    on public.consultas(clinica_id);
create index favoritos_owner_idx  on public.favoritos(owner_id, nome);
create index modelos_owner_idx    on public.modelos(owner_id, tipo, nome);
create index documentos_pac_idx   on public.documentos(paciente_id, emitido_em desc);
create index documentos_owner_idx on public.documentos(owner_id, emitido_em desc);
create index documentos_consulta_idx on public.documentos(consulta_id);
create index documentos_clinica_idx  on public.documentos(clinica_id);
create index documento_links_doc_idx on public.documento_links(documento_id);
create index envios_pac_idx       on public.envios(paciente_id, criado_em desc);
create index envios_owner_idx     on public.envios(owner_id);
create index assinatura_sessoes_owner_idx on public.assinatura_sessoes(owner_id, estado, expira_em desc);
create index valores_owner_idx    on public.valores(owner_id, clinica_id);
create index acompanhamentos_owner_idx on public.acompanhamentos(owner_id);
create index acomp_sessoes_idx    on public.acompanhamento_sessoes(acompanhamento_id);
create index acomp_tentativas_idx on public.acompanhamento_tentativas(slug, em desc);

-- ---------- atualizado_em automático ----------
create function public.tg_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.atualizado_em := now(); return new; end $$;

create trigger touch_perfis    before update on public.perfis    for each row execute function public.tg_touch();
create trigger touch_clinicas  before update on public.clinicas  for each row execute function public.tg_touch();
create trigger touch_pacientes before update on public.pacientes for each row execute function public.tg_touch();
create trigger touch_modelos   before update on public.modelos   for each row execute function public.tg_touch();
create trigger touch_valores   before update on public.valores   for each row execute function public.tg_touch();

-- ---------- Perfil criado junto com a conta ----------
create function public.tg_novo_usuario() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.perfis (id, nome, crm, crm_uf, email)
  values (
    new.id,
    coalesce(new.meta->>'nome', ''),
    coalesce(new.meta->>'crm', ''),
    coalesce(nullif(new.meta->>'crm_uf', ''), 'BA'),
    coalesce(new.email, '')
  ) on conflict (id) do nothing;
  return new;
end $$;
create trigger on_conta_criada after insert on app.contas
  for each row execute function public.tg_novo_usuario();

-- ---------- Mesma conta: paciente, clínica e consulta citadas são do dono da linha ----------
-- (no Supabase isso era o "with check" das políticas RLS)
create function public.tg_mesmo_dono() returns trigger
language plpgsql set search_path = '' as $$
declare
  j jsonb := to_jsonb(new);
begin
  if j ? 'paciente_id' and (j->>'paciente_id') is not null
     and not exists (select 1 from public.pacientes p where p.id = (j->>'paciente_id')::uuid and p.owner_id = new.owner_id) then
    raise exception 'Paciente não encontrada.';
  end if;
  if j ? 'clinica_id' and (j->>'clinica_id') is not null
     and not exists (select 1 from public.clinicas c where c.id = (j->>'clinica_id')::uuid and c.owner_id = new.owner_id) then
    raise exception 'Clínica não encontrada.';
  end if;
  if j ? 'consulta_id' and (j->>'consulta_id') is not null
     and not exists (select 1 from public.consultas c where c.id = (j->>'consulta_id')::uuid and c.owner_id = new.owner_id) then
    raise exception 'Consulta não encontrada.';
  end if;
  return new;
end $$;
create trigger mesmo_dono before insert or update on public.paciente_clinicas for each row execute function public.tg_mesmo_dono();
create trigger mesmo_dono before insert or update on public.consultas         for each row execute function public.tg_mesmo_dono();
create trigger mesmo_dono before insert or update on public.documentos        for each row execute function public.tg_mesmo_dono();
create trigger mesmo_dono before insert or update on public.envios            for each row execute function public.tg_mesmo_dono();
create trigger mesmo_dono before insert or update on public.valores           for each row execute function public.tg_mesmo_dono();
create trigger mesmo_dono before insert or update on public.acompanhamentos   for each row execute function public.tg_mesmo_dono();

-- ---------- Integridade do prontuário ----------
-- Depois de finalizada, a consulta não muda: só aceita adendos. Também não pode ser apagada.
create function public.tg_consulta_guard() returns trigger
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
create trigger consulta_guard_upd before update on public.consultas for each row execute function public.tg_consulta_guard();
create trigger consulta_guard_del before delete on public.consultas for each row execute function public.tg_consulta_guard();

-- Documento emitido não muda nem é apagado: só pode ser anulado (com motivo).
create function public.tg_documento_guard() returns trigger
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
create trigger documento_guard_upd before update on public.documentos for each row execute function public.tg_documento_guard();
create trigger documento_guard_del before delete on public.documentos for each row execute function public.tg_documento_guard();

-- ---------- Acompanhamento: atualizado_em = quando a médica mudou o plano ----------
create function public.tg_acomp_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.plano, new.info, new.recado, new.ativo) is distinct from (old.plano, old.info, old.recado, old.ativo) then
    new.atualizado_em := now();
  end if;
  return new;
end $$;
create trigger touch_acompanhamentos before update on public.acompanhamentos for each row execute function public.tg_acomp_touch();

-- link bloqueado pela médica: quem estava conectada sai
create function public.tg_acomp_bloqueio() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.ativo and not new.ativo then delete from public.acompanhamento_sessoes where acompanhamento_id = new.id; end if;
  return null;
end $$;
create trigger bloqueio_acompanhamentos after update of ativo on public.acompanhamentos for each row execute function public.tg_acomp_bloqueio();

-- ---------- Página da paciente (sem login: link + 6 primeiros números do CPF) ----------
create function public.portal_sessao(p_token text) returns public.acompanhamentos
language sql stable set search_path = '' as $$
  select a.* from public.acompanhamento_sessoes s
  join public.acompanhamentos a on a.id = s.acompanhamento_id
  where s.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    and s.expira_em > now() and a.ativo
$$;

create function public.portal_payload(a public.acompanhamentos) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('slug', a.slug, 'plano', a.plano, 'info', a.info, 'recado', a.recado,
    'marcacoes', a.marcacoes, 'notas', a.notas, 'atualizado_em', a.atualizado_em)
$$;

-- entrada: 5 erros seguidos bloqueiam por 15 minutos; sessão de 30 dias (só o hash do token fica guardado)
create function public.portal_entrar(p_slug text, p_pin text) returns jsonb
language plpgsql volatile set search_path = '' as $$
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

create function public.portal_dados(p_token text) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare v_a public.acompanhamentos;
begin
  select * into v_a from public.portal_sessao(p_token);
  if v_a.id is null then return jsonb_build_object('erro', 'sessao'); end if;
  update public.acompanhamentos set paciente_viu_em = now() where id = v_a.id;
  return jsonb_build_object('dados', public.portal_payload(v_a));
end $$;

create function public.portal_marcar(p_token text, p_chave text, p_feito boolean) returns jsonb
language plpgsql volatile set search_path = '' as $$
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

create function public.portal_nota(p_token text, p_dia text, p_texto text) returns jsonb
language plpgsql volatile set search_path = '' as $$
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

create function public.portal_sair(p_token text) returns jsonb
language sql volatile set search_path = '' as $$
  delete from public.acompanhamento_sessoes where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  select jsonb_build_object('ok', true)
$$;

-- a médica marca por ela (só nos acompanhamentos da própria conta)
create function public.acompanhamento_marcar(p_id uuid, p_chave text, p_feito boolean) returns jsonb
language sql volatile set search_path = '' as $$
  update public.acompanhamentos
     set marcacoes = case when coalesce(p_feito, false)
                          then marcacoes || jsonb_build_object(p_chave, jsonb_build_object('em', now(), 'por', 'medica'))
                          else marcacoes - p_chave end
   where id = p_id and owner_id = app.uid() and p_chave ~ '^[0-9a-z|:._-]{3,90}$'
  returning marcacoes
$$;
