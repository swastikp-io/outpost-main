-- Phase 10 follow-up: Enforce referential and dedupe integrity on public.suggestions.
--
-- 1. `public.marketing_projects` landed after `20261211170000_marketing_suggestions.sql`,
--    so `suggestions.related_project_id` lacked a foreign key constraint. Null out
--    any orphan values and attach `REFERENCES public.marketing_projects(id) ON DELETE SET NULL`.
-- 2. Extend `private.guard_suggestions_write()` to block cross-tenant `related_project_id`.
-- 3. Enforce DB-level protection against regenerating dismissed or completed dedupe keys
--    while still allowing historical `superseded` rows for previous context snapshots.

update public.suggestions s
set related_project_id = null
where s.related_project_id is not null
  and not exists (
    select 1
    from public.marketing_projects p
    where p.id = s.related_project_id
      and p.workspace_id = s.workspace_id
      and p.company_id = s.company_id
  );

alter table public.suggestions
  drop constraint if exists suggestions_related_project_id_fkey;

alter table public.suggestions
  add constraint suggestions_related_project_id_fkey
  foreign key (related_project_id)
  references public.marketing_projects (id)
  on delete set null;

create index if not exists suggestions_related_project_id_idx
  on public.suggestions (related_project_id)
  where related_project_id is not null;

create or replace function private.guard_suggestions_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if new.related_workflow_id is not null and not exists (
    select 1
    from public.workflow_runs r
    where r.id = new.related_workflow_id
      and r.workspace_id = new.workspace_id
      and r.company_id = new.company_id
  ) then
    raise exception 'related_workflow_id must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  if new.related_project_id is not null and not exists (
    select 1
    from public.marketing_projects p
    where p.id = new.related_project_id
      and p.workspace_id = new.workspace_id
      and p.company_id = new.company_id
  ) then
    raise exception 'related_project_id must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.guard_suggestions_write() from public, anon, authenticated;

-- Prevent a dismissed or completed dedupe key from being inserted again as active
-- (superseded rows remain untouched as historical snapshots).
create unique index if not exists suggestions_live_or_terminal_dedupe_uidx
  on public.suggestions (company_id, dedupe_key)
  where status in ('active', 'dismissed', 'completed');
