-- Cross-phase remediation: MVP workspace invitations, secure token handling,
-- atomic acceptance (joining existing workspace cleanly), and role protection.

-- ---------------------------------------------------------------------------
-- 1. Workspace invitations table (service_role only; token_hash never exposed)
-- ---------------------------------------------------------------------------

create table public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null check (char_length(btrim(email)) between 3 and 320),
  role text not null check (role in ('admin', 'member', 'viewer')),
  token_hash text not null unique check (char_length(token_hash) = 64),
  invited_by_user_id uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by_user_id uuid references auth.users (id) on delete set null,
  revoked_at timestamptz,
  revoked_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_invitations_terminal_exclusivity check (
    not (accepted_at is not null and revoked_at is not null)
  )
);

-- At most one active unaccepted/unrevoked invitation per email per workspace.
create unique index workspace_invitations_pending_email_uidx
  on public.workspace_invitations (workspace_id, lower(email))
  where accepted_at is null and revoked_at is null;

create index workspace_invitations_workspace_created_idx
  on public.workspace_invitations (workspace_id, created_at desc);

create trigger workspace_invitations_set_updated_at
  before update on public.workspace_invitations
  for each row execute function public.set_updated_at();

alter table public.workspace_invitations enable row level security;

revoke all on table public.workspace_invitations from public, anon, authenticated;
grant all privileges on table public.workspace_invitations to service_role;

-- ---------------------------------------------------------------------------
-- 2. Atomic invitation RPCs (service_role only)
-- ---------------------------------------------------------------------------

create or replace function public.create_workspace_invitation(
  p_actor_user_id uuid,
  p_email text,
  p_role text,
  p_token_hash text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_membership jsonb;
  v_workspace_id uuid;
  v_actor_role text;
  v_email text;
  v_company_id uuid;
  v_invitation public.workspace_invitations%rowtype;
begin
  if p_actor_user_id is null or p_email is null or p_token_hash is null or p_expires_at is null then
    raise exception 'VALIDATION_FAILED: Required invitation parameters are missing.'
      using errcode = 'P0001';
  end if;

  if p_role is null or p_role not in ('admin', 'member', 'viewer') then
    raise exception 'FORBIDDEN: Only admin, member, or viewer roles can be assigned by invitation.'
      using errcode = '42501';
  end if;

  v_email := lower(pg_catalog.btrim(p_email));
  if v_email = '' or pg_catalog.strpos(v_email, '@') <= 1 then
    raise exception 'VALIDATION_FAILED: A valid email address is required.'
      using errcode = 'P0001';
  end if;

  v_membership := public.ensure_user_workspace(p_actor_user_id);
  v_workspace_id := (v_membership ->> 'workspaceId')::uuid;
  v_actor_role := v_membership ->> 'role';

  if v_actor_role not in ('owner', 'admin') then
    raise exception 'FORBIDDEN: Only workspace owners or admins can create invitations.'
      using errcode = '42501';
  end if;

  if p_role = 'admin' and v_actor_role <> 'owner' then
    raise exception 'FORBIDDEN: Only a workspace owner can invite another admin.'
      using errcode = '42501';
  end if;

  perform 1
  from public.workspaces w
  where w.id = v_workspace_id
  for update;

  -- Expire stale unaccepted pending invitations for this email before checking duplicates.
  update public.workspace_invitations
  set revoked_at = pg_catalog.now(),
      revoked_by_user_id = p_actor_user_id
  where workspace_id = v_workspace_id
    and lower(email) = v_email
    and accepted_at is null
    and revoked_at is null
    and expires_at <= pg_catalog.now();

  if exists (
    select 1
    from public.workspace_invitations wi
    where wi.workspace_id = v_workspace_id
      and lower(wi.email) = v_email
      and wi.accepted_at is null
      and wi.revoked_at is null
      and wi.expires_at > pg_catalog.now()
  ) then
    raise exception 'CONFLICT: A pending invitation already exists for this email address.'
      using errcode = 'P0001';
  end if;

  insert into public.workspace_invitations (
    workspace_id,
    email,
    role,
    token_hash,
    invited_by_user_id,
    expires_at
  )
  values (
    v_workspace_id,
    v_email,
    p_role,
    p_token_hash,
    p_actor_user_id,
    p_expires_at
  )
  returning * into v_invitation;

  select c.id
  into v_company_id
  from public.companies c
  where c.workspace_id = v_workspace_id
  order by c.created_at asc, c.id asc
  limit 1;

  insert into public.audit_logs (
    workspace_id,
    company_id,
    actor_user_id,
    action,
    metadata
  )
  values (
    v_workspace_id,
    v_company_id,
    p_actor_user_id,
    'workspace.invitation_created',
    pg_catalog.jsonb_build_object(
      'resourceType', 'workspace_invitation',
      'resourceId', v_invitation.id,
      'role', v_invitation.role,
      'expiresAt', v_invitation.expires_at
    )
  );

  return pg_catalog.to_jsonb(v_invitation);
end;
$$;

revoke all on function public.create_workspace_invitation(uuid, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.create_workspace_invitation(uuid, text, text, text, timestamptz)
  to service_role;

create or replace function public.revoke_workspace_invitation(
  p_actor_user_id uuid,
  p_invitation_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_membership jsonb;
  v_workspace_id uuid;
  v_actor_role text;
  v_company_id uuid;
  v_invitation public.workspace_invitations%rowtype;
begin
  v_membership := public.ensure_user_workspace(p_actor_user_id);
  v_workspace_id := (v_membership ->> 'workspaceId')::uuid;
  v_actor_role := v_membership ->> 'role';

  if v_actor_role not in ('owner', 'admin') then
    raise exception 'FORBIDDEN: Only workspace owners or admins can revoke invitations.'
      using errcode = '42501';
  end if;

  select *
  into v_invitation
  from public.workspace_invitations wi
  where wi.id = p_invitation_id
    and wi.workspace_id = v_workspace_id
  for update;

  if not found then
    raise exception 'INVITATION_NOT_FOUND: Invitation not found.'
      using errcode = 'P0002';
  end if;

  if v_invitation.accepted_at is not null then
    raise exception 'INVALID_TRANSITION: Accepted invitations cannot be revoked.'
      using errcode = 'P0001';
  end if;

  if v_invitation.revoked_at is not null then
    return pg_catalog.to_jsonb(v_invitation);
  end if;

  update public.workspace_invitations
  set revoked_at = pg_catalog.now(),
      revoked_by_user_id = p_actor_user_id
  where id = v_invitation.id
  returning * into v_invitation;

  select c.id
  into v_company_id
  from public.companies c
  where c.workspace_id = v_workspace_id
  order by c.created_at asc, c.id asc
  limit 1;

  insert into public.audit_logs (
    workspace_id,
    company_id,
    actor_user_id,
    action,
    metadata
  )
  values (
    v_workspace_id,
    v_company_id,
    p_actor_user_id,
    'workspace.invitation_revoked',
    pg_catalog.jsonb_build_object(
      'resourceType', 'workspace_invitation',
      'resourceId', v_invitation.id,
      'role', v_invitation.role
    )
  );

  return pg_catalog.to_jsonb(v_invitation);
end;
$$;

revoke all on function public.revoke_workspace_invitation(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.revoke_workspace_invitation(uuid, uuid)
  to service_role;

create or replace function public.accept_workspace_invitation(
  p_user_id uuid,
  p_user_email text,
  p_token_hash text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_invitation public.workspace_invitations%rowtype;
  v_workspace_name text;
  v_company_id uuid;
  v_clean_email text;
  v_empty_ws_id uuid;
begin
  if p_user_id is null or p_token_hash is null or pg_catalog.btrim(p_token_hash) = '' then
    raise exception 'VALIDATION_FAILED: Invitation token is required.'
      using errcode = 'P0001';
  end if;

  v_clean_email := lower(pg_catalog.btrim(coalesce(p_user_email, '')));
  if v_clean_email = '' then
    raise exception 'FORBIDDEN: A verified account email address is required to accept an invitation.'
      using errcode = '42501';
  end if;

  -- Serialize concurrent acceptances and user workspace provisioning cleanly.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 1001));

  select *
  into v_invitation
  from public.workspace_invitations wi
  where wi.token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'INVITATION_NOT_FOUND: Invitation was not found.'
      using errcode = 'P0002';
  end if;

  if v_invitation.revoked_at is not null then
    raise exception 'INVITATION_REVOKED: This invitation has been revoked.'
      using errcode = 'P0001';
  end if;

  if v_invitation.accepted_at is not null then
    raise exception 'CONFLICT: This invitation has already been accepted.'
      using errcode = 'P0001';
  end if;

  if v_invitation.expires_at <= pg_catalog.now() then
    raise exception 'INVITATION_EXPIRED: This invitation has expired.'
      using errcode = 'P0001';
  end if;

  if lower(v_invitation.email) <> v_clean_email then
    raise exception 'FORBIDDEN: This invitation was issued for a different email address.'
      using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = v_invitation.workspace_id
      and wm.user_id = p_user_id
  ) then
    raise exception 'CONFLICT: You are already a member of this workspace.'
      using errcode = 'P0001';
  end if;

  -- Remove any unused empty auto-provisioned personal workspace so the invited
  -- user resolves solely into the existing invited workspace instead of an
  -- unrelated empty workspace.
  for v_empty_ws_id in
    select w.id
    from public.workspaces w
    join public.workspace_members wm on wm.workspace_id = w.id
    where wm.user_id = p_user_id
      and w.is_personal
      and w.created_by = p_user_id
      and w.id <> v_invitation.workspace_id
      and not exists (
        select 1 from public.companies c where c.workspace_id = w.id
      )
      and (
        select pg_catalog.count(*) from public.workspace_members m where m.workspace_id = w.id
      ) = 1
  loop
    delete from public.workspaces where id = v_empty_ws_id;
  end loop;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_invitation.workspace_id, p_user_id, v_invitation.role);

  update public.workspace_invitations
  set accepted_at = pg_catalog.now(),
      accepted_by_user_id = p_user_id
  where id = v_invitation.id
  returning * into v_invitation;

  select coalesce(w.name, 'Workspace')
  into v_workspace_name
  from public.workspaces w
  where w.id = v_invitation.workspace_id;

  select c.id
  into v_company_id
  from public.companies c
  where c.workspace_id = v_invitation.workspace_id
  order by c.created_at asc, c.id asc
  limit 1;

  insert into public.audit_logs (
    workspace_id,
    company_id,
    actor_user_id,
    action,
    metadata
  )
  values (
    v_invitation.workspace_id,
    v_company_id,
    p_user_id,
    'workspace.invitation_accepted',
    pg_catalog.jsonb_build_object(
      'resourceType', 'workspace_invitation',
      'resourceId', v_invitation.id,
      'role', v_invitation.role
    )
  );

  return pg_catalog.jsonb_build_object(
    'workspaceId', v_invitation.workspace_id,
    'workspaceName', coalesce(v_workspace_name, 'Workspace'),
    'role', v_invitation.role,
    'invitation', pg_catalog.to_jsonb(v_invitation)
  );
end;
$$;

revoke all on function public.accept_workspace_invitation(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.accept_workspace_invitation(uuid, text, text)
  to service_role;
