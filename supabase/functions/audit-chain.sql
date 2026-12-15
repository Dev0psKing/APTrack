-- =============================================================================
-- supabase/functions/audit-chain.sql
--
-- Purpose
--   Standalone, idempotent review artifact for the tamper-evident audit core:
--   the enumerated action vocabulary, the per-institution chain head, the
--   append and hash functions, the mutation guards and the read-only
--   recomputation views.
--
-- Source of truth
--   supabase/migrations/20261215_120100_audit_chain.sql is the applied source
--   of truth. This file mirrors that migration's objects, function signatures,
--   hash input tuple, privileges and policies so a reviewer can inspect the
--   audit core as one self-contained unit. If the two ever disagree, the
--   migration wins and this file is the defect.
--
-- Idempotency
--   Every statement is safe to run against a database where the migration has
--   already been applied, and safe to run again afterwards. Tables use
--   IF NOT EXISTS, indexes use IF NOT EXISTS, action descriptions are upserted,
--   triggers and policies are dropped before recreation, and functions and
--   views use CREATE OR REPLACE.
--
-- Contracts
--   docs/architecture-decisions.md  ADR-003, reproduced verbatim where it fixes
--   DDL, function signatures, the hash input tuple and the revokes.
--   AGENTS.md invariant 3, docs/permissions-matrix.md "audit_events" rows.
--
-- Guarantees, and their limits
--   1. A browser cannot append: append_audit_event is revoked from PUBLIC, anon
--      and authenticated, and takes the actor from the caller's definer context.
--   2. A user role cannot rewrite history: UPDATE, DELETE and TRUNCATE are
--      revoked, and a trigger raises even for a role that somehow keeps a grant.
--   3. Concurrent appends serialise on audit_chain_heads FOR UPDATE, so seq is
--      contiguous and the chain cannot fork.
--   4. Alteration is detectable, not impossible. A superuser can disable a
--      trigger or write directly; audit_chain_validity then reports the first
--      broken row. The module is never described as immutable.
--
-- Rollback (not auto-executed; destroys the audit trail, export it first)
--   begin;
--   drop function if exists public.verify_audit_chain(uuid);
--   drop view if exists public.audit_chain_validity;
--   drop view if exists public.audit_chain_verification;
--   drop trigger if exists institutions_create_audit_chain_head on public.institutions;
--   drop function if exists public.create_audit_chain_head();
--   drop trigger if exists audit_events_no_truncate on public.audit_events;
--   drop trigger if exists audit_events_no_delete on public.audit_events;
--   drop trigger if exists audit_events_no_update on public.audit_events;
--   drop function if exists public.audit_events_block_mutation();
--   drop function if exists public.append_audit_event(uuid, uuid, text, text, uuid, jsonb);
--   drop function if exists public.audit_hash(uuid, bigint, uuid, text, uuid, timestamptz, jsonb);
--   drop table if exists public.audit_events;
--   drop table if exists public.audit_chain_heads;
--   drop table if exists public.audit_action_types;
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Enumerated actions (ADR-003, "Enumerated actions")
--
-- The FK target for audit_events.action. Adding an action is a migration and a
-- contract change, never a free-text insert at runtime.
-- ---------------------------------------------------------------------------
create table if not exists public.audit_action_types (
  action text primary key,
  description text not null
);

insert into public.audit_action_types (action, description) values
  ('staff_record.created',            'A staff record is created.'),
  ('staff_record.updated',            'A canonical staff field changes.'),
  ('document.uploaded',               'A document is attached to an application.'),
  ('document.soft_deleted',           'A document is soft-deleted by its owner.'),
  ('extraction.verified',             'An extraction is accepted with no overrides.'),
  ('extraction.overridden',           'One or more extracted fields are corrected or rejected.'),
  ('extraction.unreadable_confirmed', 'A human confirms the document cannot be read.'),
  ('application.created',             'A draft application is created.'),
  ('application.submitted',           'An application leaves draft.'),
  ('application.hod_reviewed',        'The Head of Department records a review.'),
  ('application.returned',            'An application is returned to the applicant.'),
  ('application.approved',            'The Central Admin records the terminal decision.'),
  ('policy_version.activated',        'A policy version becomes the active version.'),
  ('institution_config.updated',      'Institution configuration or branding changes.')
on conflict (action) do update
  set description = excluded.description;

-- ---------------------------------------------------------------------------
-- Chain head
--
-- One row per institution. last_hash starts as 64 zeros, which is also what
-- seq = 1 must carry as prev_hash.
-- ---------------------------------------------------------------------------
create table if not exists public.audit_chain_heads (
  institution_id uuid primary key references public.institutions (id) on delete restrict,
  last_seq bigint not null default 0,
  last_hash text not null default repeat('0', 64)
);

-- ---------------------------------------------------------------------------
-- audit_events
--
-- Append-only: no updated_at column, no UPDATE or DELETE grant, and a trigger
-- that raises if either is attempted.
-- ---------------------------------------------------------------------------
create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions (id) on delete restrict,
  seq bigint not null,
  prev_hash text not null,
  hash text not null,
  actor_id uuid not null references auth.users (id) on delete restrict,
  action text not null references public.audit_action_types (action),
  entity_type text not null,
  entity_id uuid not null,
  content jsonb not null,
  occurred_at timestamptz not null,
  constraint audit_events_seq_unique unique (institution_id, seq),
  constraint audit_events_prev_hash_len check (length(prev_hash) = 64),
  constraint audit_events_hash_len check (length(hash) = 64),
  constraint audit_events_prev_hash_hex check (prev_hash ~ '^[0-9a-f]{64}$'),
  constraint audit_events_hash_hex check (hash ~ '^[0-9a-f]{64}$'),
  constraint audit_events_seq_positive check (seq >= 1),
  constraint audit_events_entity_type_not_blank check (length(btrim(entity_type)) > 0)
);

create index if not exists audit_events_entity_idx
  on public.audit_events (institution_id, entity_type, entity_id);
create index if not exists audit_events_occurred_idx
  on public.audit_events (institution_id, occurred_at desc);

-- Every institution gets a head the moment it exists, so the first append can
-- take the lock instead of failing with "no audit chain head".
create or replace function public.create_audit_chain_head()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.audit_chain_heads (institution_id)
  values (new.id)
  on conflict (institution_id) do nothing;

  return new;
end;
$function$;

drop trigger if exists institutions_create_audit_chain_head on public.institutions;
create trigger institutions_create_audit_chain_head
  after insert on public.institutions
  for each row
  execute function public.create_audit_chain_head();

-- ---------------------------------------------------------------------------
-- Mutation guards
--
-- Grant-level revokes are the primary control; these triggers are defence in
-- depth and fire for the table owner too.
-- ---------------------------------------------------------------------------
create or replace function public.audit_events_block_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'audit_events is append-only'
    using errcode = '55000',
          hint = 'Append a compensating event instead of rewriting history.';
end;
$function$;

drop trigger if exists audit_events_no_update on public.audit_events;
create trigger audit_events_no_update
  before update on public.audit_events
  for each row
  execute function public.audit_events_block_mutation();

drop trigger if exists audit_events_no_delete on public.audit_events;
create trigger audit_events_no_delete
  before delete on public.audit_events
  for each row
  execute function public.audit_events_block_mutation();

drop trigger if exists audit_events_no_truncate on public.audit_events;
create trigger audit_events_no_truncate
  before truncate on public.audit_events
  for each statement
  execute function public.audit_events_block_mutation();

-- ---------------------------------------------------------------------------
-- audit_hash (ADR-003, "Function signature (fixed)")
--
-- Hash input tuple: (institution_id, seq, event_id, prev_hash, actor,
-- timestamp, canonical_content), joined with U+001F, SHA-256, hex.
--
-- The timestamp is epoch seconds rendered as numeric(20,6), so the encoding is
-- independent of session time zone and locale. to_char and timestamptz::text
-- would both depend on session settings.
-- ---------------------------------------------------------------------------
create or replace function public.audit_hash(
  p_institution_id uuid,
  p_seq bigint,
  p_event_id uuid,
  p_prev_hash text,
  p_actor_id uuid,
  p_occurred_at timestamptz,
  p_content jsonb
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select encode(
    extensions.digest(
      concat_ws(
        E'\x1f',
        p_institution_id::text,
        p_seq::text,
        p_event_id::text,
        p_prev_hash,
        p_actor_id::text,
        (extract(epoch from p_occurred_at)::numeric(20,6))::text,
        p_content::text
      ),
      'sha256'
    ),
    'hex'
  );
$function$;

-- ---------------------------------------------------------------------------
-- append_audit_event
--
-- Atomic with the business operation: the caller is already inside the same
-- transaction. There is no queue and no second connection.
--
-- The SELECT ... FOR UPDATE on the institution's head row is what stops two
-- concurrent approvals from both reading last_seq = 7 and writing seq = 8.
-- ---------------------------------------------------------------------------
create or replace function public.append_audit_event(
  p_institution_id uuid,
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_content jsonb
)
returns public.audit_events
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_head public.audit_chain_heads%rowtype;
  v_event public.audit_events%rowtype;
  v_event_id uuid := gen_random_uuid();
  v_occurred_at timestamptz := clock_timestamp();
  v_seq bigint;
begin
  if p_institution_id is null then
    raise exception 'p_institution_id is required' using errcode = '22023';
  end if;

  if p_actor_id is null then
    raise exception 'p_actor_id is required' using errcode = '22023';
  end if;

  select * into v_head
  from public.audit_chain_heads
  where institution_id = p_institution_id
  for update;

  if not found then
    raise exception 'no audit chain head for institution %', p_institution_id
      using errcode = '23503';
  end if;

  v_seq := v_head.last_seq + 1;

  insert into public.audit_events (
    id, institution_id, seq, prev_hash, hash,
    actor_id, action, entity_type, entity_id, content, occurred_at
  ) values (
    v_event_id, p_institution_id, v_seq, v_head.last_hash,
    public.audit_hash(
      p_institution_id, v_seq, v_event_id, v_head.last_hash,
      p_actor_id, v_occurred_at, p_content
    ),
    p_actor_id, p_action, p_entity_type, p_entity_id, p_content, v_occurred_at
  )
  returning * into v_event;

  update public.audit_chain_heads
  set last_seq = v_event.seq, last_hash = v_event.hash
  where institution_id = p_institution_id;

  return v_event;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Verification views (read-only recomputation)
--
-- security_invoker = true: the caller's RLS applies, so a Central Admin
-- recomputes only their own institution's chain. The views call audit_hash with
-- the caller's privileges, which is why authenticated holds EXECUTE on it.
-- ---------------------------------------------------------------------------
create or replace view public.audit_chain_verification
with (security_invoker = true)
as
select
  e.institution_id,
  e.seq,
  e.id,
  e.prev_hash,
  lag(e.hash) over (partition by e.institution_id order by e.seq) as expected_prev_hash,
  row_number() over (partition by e.institution_id order by e.seq) as expected_seq,
  e.hash as stored_hash,
  public.audit_hash(
    e.institution_id, e.seq, e.id, e.prev_hash, e.actor_id, e.occurred_at, e.content
  ) as recomputed_hash
from public.audit_events e;

create or replace view public.audit_chain_validity
with (security_invoker = true)
as
select
  v.institution_id,
  v.seq,
  (v.stored_hash = v.recomputed_hash) as hash_ok,
  (
    (v.seq = 1 and v.prev_hash = repeat('0', 64))
    or (v.expected_prev_hash is not null and v.prev_hash = v.expected_prev_hash)
  ) as link_ok,
  (v.seq = v.expected_seq) as seq_ok
from public.audit_chain_verification v;

-- ---------------------------------------------------------------------------
-- verify_audit_chain
--
-- Invoker rights, so the RLS policies on audit_events bound what is recomputed.
-- is distinct from is used on both guards, so a missing or malformed claim is
-- rejected instead of matching a null comparison.
-- ---------------------------------------------------------------------------
create or replace function public.verify_audit_chain(p_institution_id uuid)
returns table (valid boolean, first_invalid_seq bigint, checked bigint)
language plpgsql
stable
set search_path = ''
as $function$
begin
  if public.current_role() is distinct from 'central_admin'
     or p_institution_id is distinct from public.current_institution_id() then
    raise exception 'not authorised to verify this audit chain' using errcode = '42501';
  end if;

  return query
  with ordered as (
    select v.seq, (v.hash_ok and v.link_ok and v.seq_ok) as ok
    from public.audit_chain_validity v
    where v.institution_id = p_institution_id
  )
  select
    coalesce(bool_and(ok), true),
    min(seq) filter (where not ok),
    count(*)
  from ordered;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
alter table public.audit_chain_heads enable row level security;
alter table public.audit_events enable row level security;
alter table public.audit_events force row level security;

revoke all on public.audit_action_types from anon, authenticated;
grant select on public.audit_action_types to authenticated;

-- Reachable only by append_audit_event (SECURITY DEFINER) and service_role.
-- ENABLE plus a full revoke, per docs/permissions-matrix.md rule 3. FORCE is
-- deliberately not used here: the definer writer is the table owner.
revoke all on public.audit_chain_heads from public, anon, authenticated;

revoke all on public.audit_events from public, anon, authenticated;
grant select on public.audit_events to authenticated;

drop policy if exists audit_events_central_admin_read on public.audit_events;
create policy audit_events_central_admin_read
  on public.audit_events
  for select
  to authenticated
  using (
    institution_id = public.current_institution_id()
    and public.current_role() = 'central_admin'
  );

-- The chain writer is SECURITY DEFINER, owned by the migration role. With FORCE
-- RLS enabled, the owner needs an explicit append-only INSERT policy. No user
-- role receives INSERT, so this policy only ever admits the definer.
drop policy if exists audit_events_owner_append on public.audit_events;
create policy audit_events_owner_append
  on public.audit_events
  for insert
  to postgres
  with check (true);

revoke all on public.audit_chain_verification from anon, authenticated;
revoke all on public.audit_chain_validity from anon, authenticated;
grant select on public.audit_chain_verification to authenticated;
grant select on public.audit_chain_validity to authenticated;

revoke all on function public.create_audit_chain_head() from public, anon, authenticated;
revoke all on function public.audit_events_block_mutation() from public, anon, authenticated;

revoke all on function public.audit_hash(uuid, bigint, uuid, text, uuid, timestamptz, jsonb)
  from public, anon;
grant execute on function public.audit_hash(uuid, bigint, uuid, text, uuid, timestamptz, jsonb)
  to authenticated;

revoke all on function public.append_audit_event(uuid, uuid, text, text, uuid, jsonb)
  from public, anon, authenticated;

revoke all on function public.verify_audit_chain(uuid) from public, anon;
grant execute on function public.verify_audit_chain(uuid) to authenticated;

commit;
