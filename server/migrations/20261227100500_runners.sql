-- Company runners (runners.html → /admin/runners): pools in the company's
-- own cloud, the runners in them reporting every 15 seconds, single-use
-- join tokens and where each repository's tasks may run. The runner
-- program itself is a separate product, not built yet.
create table if not exists runner_pools (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  cloud text not null check (cloud in ('aws', 'gcp', 'azure', 'own')),
  region text not null,
  min_runners integer not null default 1,
  max_runners integer not null default 8,
  standby boolean not null default false,
  state text not null default 'active' check (state in ('active', 'draining')),
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  removed_at timestamptz
);
create unique index if not exists runner_pools_name_idx on runner_pools(workspace_id, name) where removed_at is null;

create table if not exists runner_tokens (
  id uuid primary key,
  pool_id uuid not null references runner_pools(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists runners (
  id uuid primary key,
  pool_id uuid not null references runner_pools(id) on delete cascade,
  name text not null,
  -- The runner's own secret for its heartbeats (hash only).
  secret_hash text not null unique,
  address text,
  version text,
  cpus integer,
  memory_gb integer,
  slots integer not null default 2,
  tasks integer not null default 0,
  cpu_pct integer,
  mem_pct integer,
  self_test jsonb,
  state text not null default 'healthy' check (state in ('healthy', 'updating', 'draining')),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  removed_at timestamptz
);
create index if not exists runners_pool_idx on runners(pool_id) where removed_at is null;

create table if not exists runner_placement (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  repo text not null,
  mode text not null check (mode in ('only', 'first', 'cloud')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, repo)
);

create table if not exists runner_settings (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  show_file_names boolean not null default false,
  updated_at timestamptz not null default now()
);
