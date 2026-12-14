-- Phase 5: MCP OAuth 2.1 authorization server storage + company memory.
--
-- Tokens and codes are stored only as SHA-256 hashes. These tables are
-- written exclusively by apps/api with the service-role key; RLS is enabled
-- with no authenticated policies, so direct client access is denied.

create table public.oauth_clients (
  client_id text primary key,
  client_secret_hash text,
  client_name text not null check (char_length(btrim(client_name)) between 1 and 200),
  redirect_uris text[] not null check (array_length(redirect_uris, 1) >= 1),
  scope text not null default '',
  grant_types text[] not null default array['authorization_code', 'refresh_token']::text[],
  token_endpoint_auth_method text not null default 'none'
    check (token_endpoint_auth_method in ('none', 'client_secret_post', 'client_secret_basic')),
  created_at timestamptz not null default now()
);

create table public.oauth_authorization_codes (
  code_hash text primary key,
  client_id text not null references public.oauth_clients (client_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  scope text not null default '',
  redirect_uri text not null,
  code_challenge text not null,
  code_challenge_method text not null default 'S256'
    check (code_challenge_method = 'S256'),
  resource text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index oauth_codes_client_idx on public.oauth_authorization_codes (client_id);
create index oauth_codes_expires_idx on public.oauth_authorization_codes (expires_at);

create table public.oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  client_id text not null references public.oauth_clients (client_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  scope text not null default '',
  resource text,
  access_token_hash text not null unique,
  refresh_token_hash text unique,
  access_expires_at timestamptz not null,
  refresh_expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index oauth_tokens_user_idx on public.oauth_tokens (user_id);
create index oauth_tokens_family_idx on public.oauth_tokens (family_id);
create index oauth_tokens_client_idx on public.oauth_tokens (client_id);

-- ---------------------------------------------------------------------------
-- Company memory (read via MCP get_company_memory; dashboard editing later)
-- ---------------------------------------------------------------------------

create table public.company_memory (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  category text not null default 'general'
    check (char_length(btrim(category)) between 1 and 80),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  body text not null check (char_length(body) between 1 and 10000),
  source text check (source is null or char_length(source) <= 200),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index company_memory_company_idx
  on public.company_memory (company_id, created_at desc);

create trigger company_memory_set_updated_at
  before update on public.company_memory
  for each row execute function public.set_updated_at();

alter table public.oauth_clients enable row level security;
alter table public.oauth_authorization_codes enable row level security;
alter table public.oauth_tokens enable row level security;
alter table public.company_memory enable row level security;

-- No authenticated policies on OAuth tables: apps/api (service role) only.
-- Company memory mirrors Phase 2 membership policies.
create policy company_memory_select_member on public.company_memory
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy company_memory_insert_member on public.company_memory
  for insert to authenticated
  with check (public.is_workspace_member(workspace_id));

create policy company_memory_update_member on public.company_memory
  for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy company_memory_delete_member on public.company_memory
  for delete to authenticated
  using (public.is_workspace_member(workspace_id));

grant select, insert, update, delete on public.company_memory to authenticated;

comment on table public.oauth_clients is
  'Dynamically registered MCP OAuth clients (RFC 7591). Secrets stored hashed only.';
comment on table public.oauth_authorization_codes is
  'PKCE authorization codes stored as SHA-256 hashes, single-use, 10-minute expiry.';
comment on table public.oauth_tokens is
  'Opaque MCP access/refresh tokens stored as SHA-256 hashes; refresh rotation by family.';
comment on table public.company_memory is
  'Persistent company memory entries, readable via MCP get_company_memory.';
