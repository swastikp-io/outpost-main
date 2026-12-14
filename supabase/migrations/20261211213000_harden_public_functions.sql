-- Phase 1 follow-up: harden remaining public functions flagged by Supabase Security Advisor.
--
-- 1. All RLS policies now use `private.is_workspace_role` / `private.is_company_role`.
--    Revoke EXECUTE on legacy `public.is_workspace_member` and `public.is_company_member`
--    from PUBLIC, anon, and authenticated so SECURITY DEFINER functions are not exposed
--    on PostgREST `/rest/v1/rpc/*`.
-- 2. Pin `search_path = ''` on `public.set_updated_at()`.

revoke all on function public.is_workspace_member(uuid) from public, anon, authenticated;
grant execute on function public.is_workspace_member(uuid) to service_role;

revoke all on function public.is_company_member(uuid) from public, anon, authenticated;
grant execute on function public.is_company_member(uuid) to service_role;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;
