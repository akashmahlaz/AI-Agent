-- Single sign-on (sso.html): verified email domains and each workspace's
-- OpenID Connect connection.
create table if not exists workspace_domains (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  domain text not null,
  token text not null,
  verified_at timestamptz,
  last_checked_at timestamptz,
  last_result jsonb,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, domain)
);
-- A domain is verified for one workspace at most.
create unique index if not exists workspace_domains_verified_idx on workspace_domains(domain) where verified_at is not null;
create index if not exists workspace_domains_pending_idx on workspace_domains(created_at) where verified_at is null;

create table if not exists sso_connections (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  provider text not null default 'other',
  protocol text not null default 'oidc' check (protocol in ('oidc')),
  issuer text not null,
  client_id text not null,
  secret_sealed text,
  auth_url text not null,
  token_url text not null,
  userinfo_url text not null,
  mapping jsonb not null default '{"email": "email", "name": "name", "groups": "groups"}',
  enabled boolean not null default false,
  tested_at timestamptz,
  test_claims jsonb,
  test_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A sign-in in flight: the state value's hash, its PKCE verifier and nonce.
create table if not exists sso_states (
  state_hash text primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  verifier text not null,
  test_by uuid references users(id) on delete cascade,
  expires_at timestamptz not null
);
