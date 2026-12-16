-- =============================================================================
-- 20261215120900_promotion_draft_update.sql
--
-- Purpose
--   Complete the draft-update path promised by
--   docs/permissions-matrix.md (`promotion_applications` Update (draft)).
--   Drafts need an editable payload while they are `status = 'draft'`; the
--   application identity, ranks and pinned policy version stay immutable.
--
-- Contracts
--   docs/permissions-matrix.md  "promotion_applications" Update (draft) row,
--     cross-cutting rules 4 and 5
--   docs/architecture-decisions.md  ADR-003 enumerated actions
--
-- Design notes
--   1. `promotion_applications.data` is an opaque JSON object holding the
--      caller-editable draft payload. The column defaults to '{}' and rejects
--      non-object values so a draft update cannot replace the row shape with a
--      scalar or array.
--   2. `authenticated` still holds SELECT only. Draft writes go through
--      `update_promotion_draft()`, a SECURITY DEFINER function with an empty
--      search_path that re-checks role, institution, department/ownership and
--      `status = 'draft'` in the same transaction as the audit append.
--   3. Each update appends `application.draft_updated` with the stored payload,
--      so the editable draft history is evidence in the same hash chain as the
--      submission and decision events.
--   4. The existing BEFORE UPDATE identity guard already freezes institution,
--      staff, reference, ranks, policy_version_id and created_at; this
--      migration does not relax it.
--
-- Rollback (not auto-executed; destructive, back up first)
--   begin;
--   drop function if exists public.update_promotion_draft(uuid, jsonb);
--   delete from public.audit_action_types where action = 'application.draft_updated';
--   alter table public.promotion_applications
--     drop constraint if exists promotion_applications_data_object;
--   alter table public.promotion_applications drop column if exists data;
--   commit;
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Draft payload
-- ---------------------------------------------------------------------------
alter table public.promotion_applications
  add column data jsonb not null default '{}'::jsonb;

alter table public.promotion_applications
  add constraint promotion_applications_data_object
  check (jsonb_typeof(data) = 'object');

-- ---------------------------------------------------------------------------
-- Enumerated audit action (ADR-003, "Enumerated actions")
-- ---------------------------------------------------------------------------
insert into public.audit_action_types (action, description) values
  ('application.draft_updated', 'A draft application payload is updated.');

-- ---------------------------------------------------------------------------
-- update_promotion_draft
--
-- Caller: Faculty (own staff record), HoD (own department), Central Admin (own
-- institution). Only a draft application is editable. The caller cannot move
-- identity columns, ranks or the pinned policy version; only `data` changes.
-- Audited as application.draft_updated.
-- ---------------------------------------------------------------------------
create or replace function public.update_promotion_draft(
  p_app_id uuid,
  p_data jsonb
)
returns public.promotion_applications
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := public.current_role();
  v_institution_id uuid := public.current_institution_id();
  v_app public.promotion_applications%rowtype;
  v_staff public.staff_records%rowtype;
  v_row public.promotion_applications%rowtype;
begin
  if v_role is null or v_role not in ('faculty', 'hod', 'central_admin') then
    raise exception 'caller has no recognised role' using errcode = '42501';
  end if;

  if v_institution_id is null then
    raise exception 'caller has no institution claim' using errcode = '42501';
  end if;

  if public.current_user_id() is null then
    raise exception 'caller has no authenticated subject' using errcode = '42501';
  end if;

  if p_app_id is null then
    raise exception 'p_app_id is required' using errcode = '22023';
  end if;

  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'p_data must be a JSON object' using errcode = '22023';
  end if;

  select * into v_app
  from public.promotion_applications
  where id = p_app_id
    and institution_id = v_institution_id
  for update;

  if not found then
    raise exception 'application % not found in caller institution', p_app_id
      using errcode = '42501';
  end if;

  select * into v_staff
  from public.staff_records
  where id = v_app.staff_id
    and institution_id = v_institution_id;

  if not found then
    raise exception 'staff record for application % not found', p_app_id
      using errcode = '42501';
  end if;

  if v_role = 'faculty' and v_staff.user_id is distinct from public.current_user_id() then
    raise exception 'a faculty member may update only their own application'
      using errcode = '42501';
  end if;

  if v_role = 'hod'
     and v_staff.department_id is distinct from public.current_department_id() then
    raise exception 'a head of department may update only applications in their own department'
      using errcode = '42501';
  end if;

  if v_app.status <> 'draft' then
    raise exception 'application % cannot be updated from status %', p_app_id, v_app.status
      using errcode = '55000';
  end if;

  update public.promotion_applications
  set data = p_data
  where id = v_app.id
  returning * into v_row;

  perform public.append_audit_event(
    v_institution_id,
    public.current_user_id(),
    'application.draft_updated',
    'promotion_application',
    v_row.id,
    jsonb_build_object(
      'application_id', v_row.id,
      'reference', v_row.reference,
      'staff_id', v_row.staff_id,
      'policy_version_id', v_row.policy_version_id,
      'data', v_row.data
    )
  );

  return v_row;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on function public.update_promotion_draft(uuid, jsonb) from public, anon;
grant execute on function public.update_promotion_draft(uuid, jsonb) to authenticated;

commit;
