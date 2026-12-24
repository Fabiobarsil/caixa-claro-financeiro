-- CaixaCertus — equipe do assinante + Super Admin SOMENTE metadados
-- Pedido de Fabio em 24/12/2026. NÃO APLICADO: revisar e rodar no SQL
-- Editor do projeto caixacertus-novo só com aprovação dele.
-- Pré-requisitos: schema-banco-novo.sql + SCHEMA-ADMIN.sql já aplicados.
-- Idempotente onde dá; policies antigas substituídas explicitamente.
--
-- REGRA DE SEGURANÇA (o coração deste arquivo):
--   * Dono e colaboradores ATIVOS acessam o conteúdo da PRÓPRIA conta.
--   * Colaborador de outra conta, convidado, inativo ou removido: nada.
--   * Super admin (Owner do sistema) NÃO lê conteúdo de assinante:
--     sem policy de SELECT dele em accounts/clients/entries/payments/
--     subscriptions. Ele enxerga só a função admin_assinantes_resumo(),
--     que devolve agregados (plano, status, contagens, datas).
--   * Webhook continua legível pelo super admin (operação dele, não é
--     dado financeiro do assinante).

-- ---------------------------------------------------------------------
-- 1. Equipe: account_members
-- ---------------------------------------------------------------------
create table if not exists public.account_members (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- user_id nasce null no convite e é preenchido no aceite.
  user_id uuid references auth.users(id) on delete set null,
  invited_email text not null,
  display_name text,
  role text not null default 'operador'
    check (role in ('dono','admin','operador','visualizador')),
  status text not null default 'convidado'
    check (status in ('convidado','ativo','inativo','removido')),
  invited_by uuid references auth.users(id) on delete set null,
  invited_at timestamptz not null default now(),
  accepted_at timestamptz,
  deactivated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'ativo' or user_id is not null)
);
create index if not exists account_members_account_idx
  on public.account_members (account_id, status);
create index if not exists account_members_user_idx
  on public.account_members (user_id) where user_id is not null;
-- Um vínculo vivo por pessoa em cada conta (removido pode ser reconvidado).
create unique index if not exists account_members_account_user_unique
  on public.account_members (account_id, user_id)
  where user_id is not null and status <> 'removido';
create unique index if not exists account_members_account_email_unique
  on public.account_members (account_id, lower(invited_email))
  where status in ('convidado','ativo','inativo');

alter table public.account_members enable row level security;

-- Plano com degrau (análise 24/12): tier separa Essencial/Profissional;
-- subscriptions.plan continua sendo o período (mensal/semestral/anual).
alter table public.subscriptions
  add column if not exists tier text
    check (tier is null or tier in ('essencial','profissional','trial'));
comment on column public.subscriptions.tier is
  'essencial | profissional | trial (plan = período de cobrança)';

-- ---------------------------------------------------------------------
-- 2. Funções de conferência (security definer, search_path fixo)
-- ---------------------------------------------------------------------
create or replace function public.is_account_owner(p_account_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.accounts
    where id = p_account_id and owner_id = auth.uid()
  );
$$;

create or replace function public.account_member_role(p_account_id uuid)
returns text language sql stable security definer set search_path = public
as $$
  select case
    when public.is_account_owner(p_account_id) then 'dono'
    else (
      select role from public.account_members
      where account_id = p_account_id
        and user_id = auth.uid()
        and status = 'ativo'
      limit 1
    )
  end;
$$;

-- Leitura de conteúdo: dono ou colaborador ativo (qualquer papel).
create or replace function public.can_read_account(p_account_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select public.account_member_role(p_account_id) is not null; $$;

-- Escrita de conteúdo: visualizador NÃO escreve.
create or replace function public.can_write_account(p_account_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select public.account_member_role(p_account_id)
    in ('dono','admin','operador');
$$;

-- Gestão da equipe: dono ou admin ativo.
create or replace function public.can_manage_team(p_account_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select public.account_member_role(p_account_id) in ('dono','admin');
$$;

revoke all on function public.is_account_owner(uuid) from public;
revoke all on function public.account_member_role(uuid) from public;
revoke all on function public.can_read_account(uuid) from public;
revoke all on function public.can_write_account(uuid) from public;
revoke all on function public.can_manage_team(uuid) from public;
grant execute on function public.is_account_owner(uuid) to authenticated;
grant execute on function public.account_member_role(uuid) to authenticated;
grant execute on function public.can_read_account(uuid) to authenticated;
grant execute on function public.can_write_account(uuid) to authenticated;
grant execute on function public.can_manage_team(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Dono também é membro (backfill + trigger para conta nova)
-- ---------------------------------------------------------------------
insert into public.account_members
  (account_id, user_id, invited_email, role, status, accepted_at)
select a.id, a.owner_id, coalesce(a.owner_email, u.email, ''),
       'dono', 'ativo', now()
from public.accounts a
join auth.users u on u.id = a.owner_id
where not exists (
  select 1 from public.account_members m
  where m.account_id = a.id and m.user_id = a.owner_id
    and m.status <> 'removido'
);

create or replace function public.create_owner_member()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.account_members
    (account_id, user_id, invited_email, role, status, accepted_at)
  values (new.id, new.owner_id, coalesce(new.owner_email, ''),
          'dono', 'ativo', now())
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists accounts_create_owner_member on public.accounts;
create trigger accounts_create_owner_member
  after insert on public.accounts
  for each row execute function public.create_owner_member();

-- updated_at honesto em mudança de status/papel.
create or replace function public.touch_account_member()
returns trigger language plpgsql set search_path = public
as $$
begin
  new.updated_at = now();
  if new.status in ('inativo','removido')
     and old.status not in ('inativo','removido') then
    new.deactivated_at = coalesce(new.deactivated_at, now());
  end if;
  if new.status = 'ativo' then
    new.deactivated_at = null;
  end if;
  return new;
end;
$$;
drop trigger if exists account_members_touch on public.account_members;
create trigger account_members_touch
  before update on public.account_members
  for each row execute function public.touch_account_member();

-- ---------------------------------------------------------------------
-- 4. RLS de account_members
-- ---------------------------------------------------------------------
-- Quem gere a equipe vê a equipe; cada membro vê a própria linha;
-- convidado vê o próprio convite (pelo e-mail do login) para aceitar.
-- Super admin NÃO tem policy aqui: contagens vêm só da função resumo.
drop policy if exists account_members_select on public.account_members;
create policy account_members_select on public.account_members
  for select using (
    public.can_manage_team(account_id)
    or user_id = auth.uid()
    or (
      status = 'convidado'
      and lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  );

-- Convidar: dono/admin, nunca como 'dono', nunca já ativo por outra pessoa.
drop policy if exists account_members_insert on public.account_members;
create policy account_members_insert on public.account_members
  for insert with check (
    public.can_manage_team(account_id)
    and role <> 'dono'
    and status = 'convidado'
    and user_id is null
  );

-- Alterar papel/status (ativar, inativar, remover): dono/admin.
-- A linha do dono não é alterável pelo client.
drop policy if exists account_members_update on public.account_members;
create policy account_members_update on public.account_members
  for update
  using (public.can_manage_team(account_id) and role <> 'dono')
  with check (public.can_manage_team(account_id) and role <> 'dono');

-- Excluir de verdade: só o dono, e nunca a própria linha de dono.
-- (O fluxo normal é status='removido', preservando histórico.)
drop policy if exists account_members_delete on public.account_members;
create policy account_members_delete on public.account_members
  for delete using (
    public.is_account_owner(account_id) and role <> 'dono'
  );

grant select, insert, update, delete
  on public.account_members to authenticated;

-- Aceite de convite: função, não UPDATE livre (impede auto-promoção).
create or replace function public.accept_account_invite(p_member_id uuid)
returns uuid language plpgsql security definer set search_path = public
as $$
declare v_account_id uuid;
begin
  update public.account_members
  set user_id = auth.uid(), status = 'ativo', accepted_at = now()
  where id = p_member_id
    and status = 'convidado'
    and lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  returning account_id into v_account_id;
  if v_account_id is null then
    raise exception 'Convite nao encontrado ou e-mail nao confere';
  end if;
  return v_account_id;
end;
$$;
revoke all on function public.accept_account_invite(uuid) from public;
grant execute on function public.accept_account_invite(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Conteúdo: dono + colaborador ativo da PRÓPRIA conta
-- ---------------------------------------------------------------------
-- accounts: dono manda; membro ativo só lê a conta onde trabalha.
-- (accounts_owner antiga continua valendo para o dono.)
drop policy if exists accounts_member_select on public.accounts;
create policy accounts_member_select on public.accounts
  for select using (public.can_read_account(id));

-- Filhas de conteúdo: troca a policy *_owner (só dono) por leitura/
-- escrita por papel. subscriptions fica fora: cobrança é do dono.
do $$
declare t text;
begin
  foreach t in array array[
    'clients','products_services','entries','entry_schedules','payments'
  ]
  loop
    execute format('drop policy if exists %I_owner on public.%I', t, t);
    execute format('drop policy if exists %I_member_select on public.%I', t, t);
    execute format('drop policy if exists %I_member_insert on public.%I', t, t);
    execute format('drop policy if exists %I_member_update on public.%I', t, t);
    execute format('drop policy if exists %I_member_delete on public.%I', t, t);
    execute format(
      'create policy %I_member_select on public.%I for select
       using (public.can_read_account(account_id))', t, t);
    execute format(
      'create policy %I_member_insert on public.%I for insert
       with check (public.can_write_account(account_id))', t, t);
    execute format(
      'create policy %I_member_update on public.%I for update
       using (public.can_write_account(account_id))
       with check (public.can_write_account(account_id))', t, t);
    -- Apagar: dono/admin. Operador cancela/estorna, não apaga histórico.
    execute format(
      'create policy %I_member_delete on public.%I for delete
       using (public.can_manage_team(account_id))', t, t);
  end loop;
end $$;

-- Alocações seguem o pagamento (mesma regra, via payments.account_id).
drop policy if exists payment_allocations_owner on public.payment_allocations;
drop policy if exists payment_allocations_member_select on public.payment_allocations;
drop policy if exists payment_allocations_member_write on public.payment_allocations;
create policy payment_allocations_member_select on public.payment_allocations
  for select using (exists (
    select 1 from public.payments p
    where p.id = payment_id and public.can_read_account(p.account_id)
  ));
create policy payment_allocations_member_write on public.payment_allocations
  for all
  using (exists (
    select 1 from public.payments p
    where p.id = payment_id and public.can_write_account(p.account_id)
  ))
  with check (exists (
    select 1 from public.payments p
    where p.id = payment_id and public.can_write_account(p.account_id)
  ));

-- Assinatura/cobrança: só o dono lê a própria (subscriptions_owner
-- antiga permanece). Colaborador não vê plano nem pagamento do chefe.

-- ---------------------------------------------------------------------
-- 6. Super admin: FECHA a leitura direta, abre só agregados
-- ---------------------------------------------------------------------
-- Estas duas policies do SCHEMA-ADMIN.sql davam ao super admin a linha
-- inteira de accounts (saldo inicial, meta) e subscriptions. Pela regra
-- de Fabio, saem: metadado sim, conteúdo não.
drop policy if exists accounts_admin_select on public.accounts;
drop policy if exists subscriptions_admin_select on public.subscriptions;
-- webhook_events/webhook_requests admin select PERMANECEM (operação).

create or replace function public.admin_assinantes_resumo()
returns table (
  account_id uuid,
  owner_email text,
  owner_name text,
  business_name text,
  niche text,
  is_system_admin boolean,
  tier text,               -- essencial | profissional | trial | null
  plan text,               -- período: mensal | semestral | anual | null
  tipo_plano text,         -- individual | equipe (derivado, ver abaixo)
  status text,             -- trial | ativa | cancelada | vencida | pendente | sem_assinatura
  started_at timestamptz,
  current_period_end date,
  account_created_at timestamptz,
  owner_last_sign_in_at timestamptz,
  team_last_sign_in_at timestamptz,
  qtd_clientes bigint,
  qtd_clientes_ativos bigint,
  qtd_lancamentos bigint,
  qtd_lancamentos_30d bigint,
  qtd_produtos_ativos bigint,
  qtd_colaboradores_ativos bigint,   -- sem contar o dono
  qtd_colaboradores_inativos bigint, -- inativo + removido
  qtd_convites_pendentes bigint
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_system_admin() then
    raise exception 'Acesso restrito ao super admin';
  end if;
  return query
  select
    a.id,
    a.owner_email,
    a.owner_name,
    a.business_name,
    a.niche,
    exists (select 1 from public.system_admins sa
            where sa.user_id = a.owner_id),
    s.tier,
    s.plan,
    case when coalesce(m.ativos, 0) > 0 then 'equipe'
         else 'individual' end,
    coalesce(s.status, 'sem_assinatura'),
    coalesce(s.started_at, s.created_at),
    s.current_period_end,
    a.created_at,
    u.last_sign_in_at,
    m.ultimo_acesso_equipe,
    coalesce(c.total, 0),
    coalesce(c.ativos, 0),
    coalesce(e.total, 0),
    coalesce(e.ultimos_30d, 0),
    coalesce(p.ativos, 0),
    coalesce(m.ativos, 0),
    coalesce(m.inativos, 0),
    coalesce(m.convites, 0)
  from public.accounts a
  left join auth.users u on u.id = a.owner_id
  left join lateral (
    select * from public.subscriptions sub
    where sub.account_id = a.id
    order by sub.created_at desc
    limit 1
  ) s on true
  left join lateral (
    select count(*) as total,
           count(*) filter (where status = 'ativo') as ativos
    from public.clients where account_id = a.id
  ) c on true
  left join lateral (
    select count(*) filter (where not cancelled) as total,
           count(*) filter (
             where not cancelled
               and created_at >= now() - interval '30 days'
           ) as ultimos_30d
    from public.entries where account_id = a.id
  ) e on true
  left join lateral (
    select count(*) filter (where active) as ativos
    from public.products_services where account_id = a.id
  ) p on true
  left join lateral (
    select
      count(*) filter (
        where m2.status = 'ativo' and m2.role <> 'dono') as ativos,
      count(*) filter (
        where m2.status in ('inativo','removido')
          and m2.role <> 'dono') as inativos,
      count(*) filter (where m2.status = 'convidado') as convites,
      max(mu.last_sign_in_at) filter (
        where m2.status = 'ativo' and m2.role <> 'dono'
      ) as ultimo_acesso_equipe
    from public.account_members m2
    left join auth.users mu on mu.id = m2.user_id
    where m2.account_id = a.id
  ) m on true
  order by a.created_at desc;
end;
$$;
revoke all on function public.admin_assinantes_resumo() from public;
grant execute on function public.admin_assinantes_resumo() to authenticated;

-- Grants de conteúdo (reafirmados; RLS acima é quem restringe):
grant select, insert, update, delete on public.accounts, public.clients,
  public.products_services, public.entries, public.entry_schedules,
  public.payments, public.payment_allocations to authenticated;
grant select on public.subscriptions, public.system_admins,
  public.webhook_events, public.webhook_requests to authenticated;
-- anon não recebe nada: sem login, sem metadado, sem conteúdo.
