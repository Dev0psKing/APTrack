-- =============================================================================
-- supabase/tests/audit_concurrency.test.sql
--
-- Purpose
--   Guards the concurrency design of the audit chain and exercises the
--   serialised append path. It proves, structurally and by catalog checks:
--     * append_audit_event() is SECURITY DEFINER with empty search_path;
--     * it takes SELECT ... FOR UPDATE on the institution's audit_chain_heads
--       row before computing seq/hash and inserting the event;
--     * it updates that same head row with the new seq/hash in the same call;
--     * audit_chain_heads has one row per institution (PK institution_id) and
--       audit_events has UNIQUE (institution_id, seq) as a second guard;
--     * two sequential appends produce contiguous seq 1,2 and a valid chain.
--
-- Contracts
--   docs/architecture-decisions.md  ADR-003 guarantee 5 ("The chain head is
--     locked ... concurrent writes serialise instead of forking the chain")
--   docs/mvp-acceptance-criteria.md  audit tamper/chain evidence
--
-- Why the real two-session proof lives outside this file
--   A pgTAP test runs inside a single database session/transaction. True
--   concurrency requires two sessions that both hold open transactions against
--   the same tenant. That proof is a reproducible two-connection procedure:
--
--     Prepared migrated database with a synthetic tenant I and actor U:
--     -- session 1 (holds the head lock while sleeping):
--     BEGIN;
--     SELECT public.append_audit_event(
--       'I'::uuid, 'U'::uuid, 'application.created',
--       'promotion_application', gen_random_uuid(),
--       '{"session":"one"}'::jsonb);
--     SELECT pg_sleep(3);
--     COMMIT;
--
--     -- session 2 (started ~0.5s later, same tenant I):
--     BEGIN;
--     SELECT clock_timestamp() AS before_append;
--     SELECT public.append_audit_event(
--       'I'::uuid, 'U'::uuid, 'application.submitted',
--       'promotion_application', gen_random_uuid(),
--       '{"session":"two"}'::jsonb);
--     SELECT clock_timestamp() AS after_append;
--     COMMIT;
--
--     Expected: session 2 blocks at FOR UPDATE until session 1 commits, then
--     returns seq 2 with prev_hash = session 1's hash; events are seq 1,2 with
--     no fork, chain head last_seq = 2, and verify_audit_chain() is valid.
--     For a stronger check, launch N parallel one-shot transactions; the
--     result is always contiguous seq 1..N and a valid chain. The local run of
--     this procedure is recorded in the delivery report (single-session pgTAP
--     cannot itself open the second connection).
--
-- Notes
--   * Uses dedicated fixture tenant 5555... so it stays independent of seed,
--     RLS, permissions and audit.test.sql fixtures.
--   * Run under real pgTAP:  supabase test db. Locally this repository runs
--     against the documented pgTAP-compatible shim.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Dedicated fixture tenant and actor
-- ---------------------------------------------------------------------------
insert into public.institutions (id, slug, name, brand, theme_default) values
  ('55555555-5555-4555-8555-555555555555', 'audit-conc-univ', 'AUDIT_CONC_UNIV',
   '{"primary":"#1F4E79","preset":null}'::jsonb, 'light');

insert into auth.users (id, email) values
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'admin@audit-conc.test');

-- ---------------------------------------------------------------------------
-- Plan (10 assertions)
-- ---------------------------------------------------------------------------
select plan(10);

-- ---------------------------------------------------------------------------
-- 1. Function configuration and head lock structure
-- ---------------------------------------------------------------------------
select ok(
  exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'append_audit_event'
      and p.prosecdef
      and 'search_path=""' = any(coalesce(p.proconfig, array[]::text[]))
  ),
  'append_audit_event is SECURITY DEFINER with empty search_path'
);

select ok(
  (
    select strpos(
      lower(regexp_replace(p.prosrc, '\s+', ' ', 'g')),
      'select * into v_head from public.audit_chain_heads where institution_id = p_institution_id for update;'
    ) > 0
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'append_audit_event'
  ),
  'append_audit_event locks the tenant audit_chain_heads row with SELECT ... FOR UPDATE'
);

select ok(
  (
    with src as (
      select lower(regexp_replace(p.prosrc, '\s+', ' ', 'g')) as body
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = 'append_audit_event'
    )
    select
      strpos(body, 'for update;') > 0
      and strpos(body, 'for update;') < strpos(body, 'v_seq := v_head.last_seq + 1;')
      and strpos(body, 'for update;') < strpos(body, 'public.audit_hash(')
      and strpos(body, 'for update;') < strpos(body, 'insert into public.audit_events')
    from src
  ),
  'the head lock is taken before seq assignment, hash computation and event insert'
);

select ok(
  (
    select strpos(
      lower(regexp_replace(p.prosrc, '\s+', ' ', 'g')),
      'update public.audit_chain_heads set last_seq = v_event.seq, last_hash = v_event.hash where institution_id = p_institution_id;'
    ) > 0
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'append_audit_event'
  ),
  'append_audit_event updates the locked chain head with the new seq and hash'
);

-- ---------------------------------------------------------------------------
-- 2. Catalog invariants that back the lock
-- ---------------------------------------------------------------------------
select ok(
  exists (
    select 1
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'audit_chain_heads'
      and c.contype = 'p'
      and (
        select array_agg(a.attname::text order by k.ord)
        from unnest(c.conkey) with ordinality as k(attnum, ord)
        join pg_attribute a
          on a.attrelid = c.conrelid
         and a.attnum = k.attnum
      ) = array['institution_id']
  ),
  'audit_chain_heads has a primary key on institution_id (one head per tenant)'
);

select ok(
  exists (
    select 1
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'audit_events'
      and c.contype = 'u'
      and (
        select array_agg(a.attname::text order by k.ord)
        from unnest(c.conkey) with ordinality as k(attnum, ord)
        join pg_attribute a
          on a.attrelid = c.conrelid
         and a.attnum = k.attnum
      ) = array['institution_id', 'seq']
  ),
  'audit_events has UNIQUE (institution_id, seq) as a second duplicate guard'
);

-- ---------------------------------------------------------------------------
-- 3. Sequential append path on the fixture tenant
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int
   from public.audit_chain_heads h
   where h.institution_id = '55555555-5555-4555-8555-555555555555'::uuid
     and h.last_seq = 0
     and h.last_hash = repeat('0', 64)),
  1,
  'inserting a fixture institution creates its audit_chain_heads row at seq 0'
);

select public.append_audit_event(
  '55555555-5555-4555-8555-555555555555'::uuid,
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'::uuid,
  'application.created',
  'promotion_application',
  'e6000000-0000-4000-8000-000000000001'::uuid,
  '{"session":"sequential","order":1}'::jsonb
);

select public.append_audit_event(
  '55555555-5555-4555-8555-555555555555'::uuid,
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'::uuid,
  'application.submitted',
  'promotion_application',
  'e6000000-0000-4000-8000-000000000001'::uuid,
  '{"session":"sequential","order":2}'::jsonb
);

select is(
  (select string_agg(e.seq::text, ',' order by e.seq)
   from public.audit_events e
   where e.institution_id = '55555555-5555-4555-8555-555555555555'::uuid),
  '1,2',
  'two sequential appends produce contiguous sequence numbers 1,2'
);

select is(
  (select format(
     '%s:%s',
     h.last_seq,
     (
       h.last_hash = (
         select e.hash
         from public.audit_events e
         where e.institution_id = h.institution_id
         order by e.seq desc
         limit 1
       )
     )::text
   )
   from public.audit_chain_heads h
   where h.institution_id = '55555555-5555-4555-8555-555555555555'::uuid),
  '2:true',
  'chain head last_seq and last_hash match the latest appended event'
);

select is(
  (select format(
     '%s:%s',
     count(*),
     count(*) filter (where not (v.hash_ok and v.link_ok and v.seq_ok))
   )
   from public.audit_chain_validity v
   where v.institution_id = '55555555-5555-4555-8555-555555555555'::uuid),
  '2:0',
  'audit_chain_validity reports both events valid with matching link and hash'
);

select * from finish();
rollback;
