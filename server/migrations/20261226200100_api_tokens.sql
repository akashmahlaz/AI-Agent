-- API tokens (tokens.html): service accounts, keys that aren't people, and
-- the personal tokens people make for their own scripts. Only a token's
-- SHA-256 is kept; the token itself is shown once and never again.

-- A service account acts through a user row of its own (so tasks, runs
-- and audit rows can name it) that can't sign in and isn't a member.
alter table users add column if not exists is_service boolean not null default false;

create table if not exists service_accounts (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null unique references users(id) on delete cascade,
  name text not null check (name ~ '^[a-z0-9][a-z0-9-]{2,30}$'),
  description text not null default '',
  group_id uuid references groups(id) on delete set null,
  -- A built-in role (member, viewer) or a custom one.
  role text not null default 'member' check (role in ('member', 'viewer')),
  role_id uuid references roles(id) on delete set null,
  repos text[] not null default '{}',
  scopes text[] not null default '{}',
  expires_at timestamptz not null,
  reminded_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references users(id) on delete set null
);

create unique index if not exists service_accounts_name_idx on service_accounts(workspace_id, name) where revoked_at is null;
create index if not exists service_accounts_workspace_idx on service_accounts(workspace_id, created_at desc);

create table if not exists api_tokens (
  id uuid primary key,
  kind text not null check (kind in ('service', 'personal')),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  -- The service account's own user, or the person.
  user_id uuid not null references users(id) on delete cascade,
  service_account_id uuid references service_accounts(id) on delete cascade,
  name text not null,
  last4 text not null,
  hash text not null unique,
  fingerprint text not null,
  -- Personal tokens carry their own scopes; a service account's tokens use the account's.
  scopes text[] not null default '{}',
  -- live; grace: the old token in a rotation overlap; revoked.
  status text not null default 'live' check (status in ('live', 'grace', 'revoked')),
  grace_until timestamptz,
  expires_at timestamptz not null,
  reminded_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_ip inet,
  last_source text,
  revoked_at timestamptz,
  revoked_by uuid references users(id) on delete set null,
  check ((kind = 'service') = (service_account_id is not null))
);

create index if not exists api_tokens_account_idx on api_tokens(service_account_id) where service_account_id is not null;
create index if not exists api_tokens_workspace_personal_idx on api_tokens(workspace_id, created_at desc) where kind = 'personal';
create index if not exists api_tokens_user_idx on api_tokens(user_id);

-- Calls per token per day per place it was called from (the 14-day
-- heartbeat and "where it's used").
create table if not exists api_token_calls (
  token_id uuid not null references api_tokens(id) on delete cascade,
  day date not null,
  source text not null,
  calls integer not null default 0,
  last_at timestamptz not null default now(),
  last_ip inet,
  primary key (token_id, day, source)
);
