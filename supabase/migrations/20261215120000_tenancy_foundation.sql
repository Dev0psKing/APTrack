-- =============================================================================
-- 20261215120000_tenancy_foundation.sql
--
-- Purpose
--   Tenancy foundation: the claim helpers every policy calls, the tenant
--   registry (`institutions`), `departments`, `user_roles`, the access-token
--   hook that writes the claims, and the role-assignment RPC.
--
-- Contracts
--   docs/permissions-matrix.md  "Roles", "Helper functions", "Cross-cutting rules"
--   docs/architecture-decisions.md  ADR-001 items 5 to 7, ADR-002 item 2
--   AGENTS.md invariant 4: one schema, institution_id on every tenant-owned row,
--   RLS as the only tenant boundary.
--
-- Design notes
--   1. Claims are read from auth.jwt() -> 'app_metadata'. No client can write
--      them: the only writer is public.custom_access_token_hook(), which is
--      executable by supabase_auth_admin alone.
--   2. The helpers return null for an absent OR malformed claim, so a bad claim
--      matches no row instead of raising a cast error inside a policy.
--   3. No table in this migration accepts a write from `authenticated`. Role
--      assignment goes through public.assign_user_role(), which re-checks the
--      caller's role, institution and the self-escalation ban.
--   4. `institutions` and `departments` are read-only for every user role.
--      Configuration writes arrive in 20261215120700_institution_config.sql.
--
-- Rollback (not auto-executed; destructive, back up first)
--   begin;
--   drop function if exists public.custom_access_token_hook(jsonb);
--   drop function if exists public.assign_user_role(uuid, text, uuid);
--   drop table if exists public.user_roles;
--   drop table if exists public.departments;
--   drop table if exists public.institutions;
--   drop function if exists public.set_updated_at();
--   drop function if exists public.current_department_id();
--   drop function if exists public.current_role();
--   drop function if exists public.current_institution_id();
--   drop function if exists public.try_uuid(text);
--   commit;
--   The pgcrypto extension and the `extensions` schema are left in place: they
--   are shared infrastructure and the audit migration also depends on them.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Claim helpers (docs/permissions-matrix.md, "Helper functions")
--
-- security invoker, read only the JWT, never query a table, so they cannot leak
-- data or recurse into RLS. search_path is pinned to the empty string so a
-- caller cannot shadow auth.jwt or public.try_uuid.
-- ---------------------------------------------------------------------------
create or replace function public.try_uuid(p_value text)
returns uuid
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_value ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then p_value::uuid
  end;
$function$;

create or replace function public.current_institution_id()
returns uuid
language sql
stable
set search_path = ''
as $function$
  select public.try_uuid(auth.jwt() -> 'app_metadata' ->> 'institution_id');
$function$;

create or replace function public.current_role()
returns text
language sql
stable
set search_path = ''
as $function$
  select nullif(auth.jwt() -> 'app_metadata' ->> 'role', '');
$function$;

create or replace function public.current_department_id()
returns uuid
language sql
stable
set search_path = ''
as $function$
  select public.try_uuid(auth.jwt() -> 'app_metadata' ->> 'department_id');
$function$;

-- The user id is the one claim Supabase's auth.uid() casts without a guard:
-- `request.jwt.claim.sub::uuid` raises 22P02 on a malformed token. ADR and
-- permissions-matrix require a bad claim to match no row, never to raise, so
-- policies read the subject through try_uuid like every other claim. Precedence
-- mirrors auth.uid(): the per-claim GUC first, then the claims document.
create or replace function public.current_user_id()
returns uuid
language sql
stable
set search_path = ''
as $function$
  select public.try_uuid(
    coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      auth.jwt() ->> 'sub'
    )
  );
$function$;

-- The helpers call auth.jwt(), and a policy predicate is evaluated with the
-- querying role's privileges, so `authenticated` must be able to resolve the
-- auth schema. Supabase grants this by default; restating it here keeps the
-- migration self-sufficient and makes a missing grant fail at deploy, not at
-- the first policy evaluation.
grant usage on schema auth to authenticated;

revoke all on function public.try_uuid(text) from public, anon;
revoke all on function public.current_institution_id() from public, anon;
revoke all on function public.current_role() from public, anon;
revoke all on function public.current_department_id() from public, anon;
revoke all on function public.current_user_id() from public, anon;

grant execute on function public.try_uuid(text) to authenticated;
grant execute on function public.current_institution_id() to authenticated;
grant execute on function public.current_role() to authenticated;
grant execute on function public.current_department_id() to authenticated;
grant execute on function public.current_user_id() to authenticated;

-- ---------------------------------------------------------------------------
-- updated_at maintenance
--
-- Append-only tables never get this trigger: audit_events and
-- document_extractions carry no updated_at at all.
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;

revoke all on function public.set_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- institutions
--
-- Global tenant registry. One row per institution. A user reads exactly the
-- institution named in their claim.
--
-- `brand` follows ADR-002: { "primary": "#RRGGBB", "preset": string | null }.
-- No colour literal is written here; the seeded rows supply it.
-- ---------------------------------------------------------------------------
create table public.institutions (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  brand jsonb not null default '{}'::jsonb,
  theme_default text not null default 'light',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint institutions_slug_unique unique (slug),
  constraint institutions_slug_format check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  constraint institutions_name_not_blank check (length(btrim(name)) > 0),
  constraint institutions_theme_default_check check (theme_default in ('light', 'dark')),
  constraint institutions_brand_shape check (
    jsonb_typeof(brand) = 'object'
    and (not (brand ? 'primary') or brand ->> 'primary' ~ '^#[0-9A-Fa-f]{6}$')
    and (
      not (brand ? 'preset')
      or brand -> 'preset' = 'null'::jsonb
      or jsonb_typeof(brand -> 'preset') = 'string'
    )
  )
);

comment on column public.institutions.brand is
  'ADR-002: { "primary": "#RRGGBB", "preset": string | null }. Resolved by src/lib/theme.ts, never by a component.';

create trigger institutions_set_updated_at
  before update on public.institutions
  for each row
  execute function public.set_updated_at();

alter table public.institutions enable row level security;
alter table public.institutions force row level security;

revoke all on public.institutions from anon, authenticated;
grant select on public.institutions to authenticated;

create policy institutions_read_own
  on public.institutions
  for select
  to authenticated
  using (id = public.current_institution_id());

-- ---------------------------------------------------------------------------
-- departments
--
-- Tenant-owned. `(id, institution_id)` is unique so that child tables can use a
-- composite foreign key and cannot reference a department in another tenant.
-- ---------------------------------------------------------------------------
create table public.departments (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  code text not null,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint departments_id_institution_unique unique (id, institution_id),
  constraint departments_code_unique unique (institution_id, code),
  constraint departments_code_format check (code ~ '^[A-Z0-9][A-Z0-9-]{1,15}$'),
  constraint departments_name_not_blank check (length(btrim(name)) > 0)
);

create index departments_institution_idx on public.departments (institution_id);

create trigger departments_set_updated_at
  before update on public.departments
  for each row
  execute function public.set_updated_at();

alter table public.departments enable row level security;
alter table public.departments force row level security;

revoke all on public.departments from anon, authenticated;
grant select on public.departments to authenticated;

create policy departments_read_own_institution
  on public.departments
  for select
  to authenticated
  using (institution_id = public.current_institution_id());

-- ---------------------------------------------------------------------------
-- user_roles
--
-- The admin-facing source of authorisation. The access-token hook copies
-- role, institution_id and department_id from here into app_metadata.
--
-- One row per user: a user holds exactly one role, which is what the matrix
-- defines (Faculty, HoD, Central Admin are exclusive).
-- ---------------------------------------------------------------------------
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  user_id uuid not null references auth.users (id) on delete cascade,
  department_id uuid,
  role text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_roles_user_unique unique (user_id),
  constraint user_roles_role_check check (role in ('faculty', 'hod', 'central_admin')),
  constraint user_roles_hod_requires_department check (role <> 'hod' or department_id is not null),
  constraint user_roles_department_fk foreign key (department_id, institution_id)
    references public.departments (id, institution_id)
);

create index user_roles_institution_idx on public.user_roles (institution_id, role);
create index user_roles_department_idx on public.user_roles (department_id);

create trigger user_roles_set_updated_at
  before update on public.user_roles
  for each row
  execute function public.set_updated_at();

alter table public.user_roles enable row level security;
alter table public.user_roles force row level security;

revoke all on public.user_roles from anon, authenticated;
grant select on public.user_roles to authenticated;

-- Matrix: Read Yes (own) for HoD and Faculty, Yes (inst) for Central Admin.
create policy user_roles_read
  on public.user_roles
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and (user_id = public.current_user_id() or public.current_role() = 'central_admin')
  );

-- ---------------------------------------------------------------------------
-- assign_user_role
--
-- The only write path into user_roles. Rules enforced here, because the
-- function is SECURITY DEFINER and therefore bypasses RLS:
--   * caller is a Central Admin with an institution claim;
--   * the target user is not the caller (matrix cross-cutting rule 7: no role
--     can grant itself another role);
--   * the target user does not already belong to another institution;
--   * the department belongs to the caller's institution.
-- ---------------------------------------------------------------------------
create or replace function public.assign_user_role(
  p_user_id uuid,
  p_role text,
  p_department_id uuid default null
)
returns public.user_roles
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_institution_id uuid := public.current_institution_id();
  v_existing public.user_roles%rowtype;
  v_row public.user_roles%rowtype;
begin
  if public.current_role() is distinct from 'central_admin' then
    raise exception 'only a central admin may assign roles'
      using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim'
      using errcode = '42501';
  end if;

  if p_user_id is null then
    raise exception 'p_user_id is required'
      using errcode = '22023';
  end if;

  if p_user_id = public.current_user_id() then
    raise exception 'a user may not change their own role assignment'
      using errcode = '42501';
  end if;

  if p_role is null or p_role not in ('faculty', 'hod', 'central_admin') then
    raise exception 'unknown role %', coalesce(p_role, '(null)')
      using errcode = '22023';
  end if;

  if p_role = 'hod' and p_department_id is null then
    raise exception 'the hod role requires a department'
      using errcode = '22023';
  end if;

  select * into v_existing
  from public.user_roles
  where user_id = p_user_id;

  if found and v_existing.institution_id <> v_institution_id then
    raise exception 'user % belongs to another institution', p_user_id
      using errcode = '42501';
  end if;

  if p_department_id is not null then
    perform 1
    from public.departments
    where id = p_department_id
      and institution_id = v_institution_id;

    if not found then
      raise exception 'department % does not belong to the caller institution', p_department_id
        using errcode = '42501';
    end if;
  end if;

  insert into public.user_roles (institution_id, user_id, department_id, role)
  values (v_institution_id, p_user_id, p_department_id, p_role)
  on conflict (user_id) do update
    set role = excluded.role,
        department_id = excluded.department_id,
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$function$;

revoke all on function public.assign_user_role(uuid, text, uuid) from public, anon;
grant execute on function public.assign_user_role(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- custom_access_token_hook
--
-- Writes the three claims the policies read. Called by GoTrue as
-- supabase_auth_admin; no user role may execute it.
--
-- A user with no user_roles row receives no claims at all, so every policy
-- matches zero rows. That is the deny-by-default behaviour the matrix requires.
-- ---------------------------------------------------------------------------
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_claims jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  v_role public.user_roles%rowtype;
begin
  select * into v_role
  from public.user_roles
  where user_id = public.try_uuid(event ->> 'user_id');

  if not found then
    -- Remove any stale claim so a deleted role cannot survive in a reissued token.
    v_claims := v_claims #- '{app_metadata,institution_id}';
    v_claims := v_claims #- '{app_metadata,role}';
    v_claims := v_claims #- '{app_metadata,department_id}';
    return jsonb_set(event, '{claims}', v_claims, true);
  end if;

  v_claims := jsonb_set(
    v_claims, '{app_metadata,institution_id}',
    to_jsonb(v_role.institution_id::text), true
  );
  v_claims := jsonb_set(
    v_claims, '{app_metadata,role}',
    to_jsonb(v_role.role), true
  );

  if v_role.department_id is null then
    v_claims := v_claims #- '{app_metadata,department_id}';
  else
    v_claims := jsonb_set(
      v_claims, '{app_metadata,department_id}',
      to_jsonb(v_role.department_id::text), true
    );
  end if;

  return jsonb_set(event, '{claims}', v_claims, true);
end;
$function$;

revoke all on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;

commit;
