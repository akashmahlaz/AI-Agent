-- Each repository's setup recipe, its setup-time allowlist, refused hosts,
-- dependency cache, setup runs and the workspace's write-only secrets
-- (environments.html).

create table if not exists environments (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  -- owner/name, lower-case.
  repo text not null,
  status text not null default 'none' check (status in ('ok', 'fail', 'none', 'draft')),
  setup_commands text[] not null default '{}',
  services text[] not null default '{}',
  cache_enabled boolean not null default true,
  image text not null default 'standard' check (image in ('standard', 'slim', 'docker')),
  dockerfile_path text not null default '.lovecode/Dockerfile',
  versions jsonb not null default '{}'::jsonb,
  machine_size text not null default 'm' check (machine_size in ('s', 'm', 'l')),
  lang text,
  lockfile text,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, repo)
);

create table if not exists environment_hosts (
  workspace_id uuid not null,
  repo text not null,
  host text not null,
  reason text not null default '',
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (workspace_id, repo, host),
  foreign key (workspace_id, repo) references environments(workspace_id, repo) on delete cascade
);

create table if not exists env_blocked_hosts (
  workspace_id uuid not null,
  repo text not null,
  host text not null,
  requests integer not null default 1,
  last_run_id uuid,
  last_at timestamptz not null default now(),
  dismissed boolean not null default false,
  primary key (workspace_id, repo, host),
  foreign key (workspace_id, repo) references environments(workspace_id, repo) on delete cascade
);

create table if not exists env_caches (
  workspace_id uuid not null,
  repo text not null,
  key text not null default '',
  size_bytes bigint not null default 0,
  rebuilt_at timestamptz,
  reason text,
  cleared_at timestamptz,
  primary key (workspace_id, repo),
  foreign key (workspace_id, repo) references environments(workspace_id, repo) on delete cascade
);

create table if not exists setup_runs (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  repo text not null,
  kind text not null check (kind in ('task', 'test')),
  conversation_id uuid references conversations(id) on delete set null,
  title text not null default '',
  status text not null default 'running' check (status in ('running', 'ok', 'fail')),
  started_by uuid references users(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,
  cache text not null default 'off' check (cache in ('hit', 'miss', 'off')),
  -- [{n, d, cmd, fail, gate, lines: [[kind, text, at]]}]
  steps jsonb not null default '[]'::jsonb,
  failed_step text,
  failed_host text,
  -- {host: connections} the proxy allowed and refused.
  hosts_allowed jsonb not null default '{}'::jsonb,
  hosts_refused jsonb not null default '{}'::jsonb
);

create index if not exists setup_runs_repo_idx on setup_runs(workspace_id, repo, started_at desc);
create index if not exists setup_runs_running_idx on setup_runs(status) where status = 'running';

create table if not exists secrets (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null check (name ~ '^[A-Z][A-Z0-9_]*$'),
  ciphertext text not null,
  exposure text not null check (exposure in ('setup', 'agents')),
  scope text not null check (scope in ('all', 'repos', 'groups')),
  -- Repositories (owner/name, lower-case) or group ids, by scope.
  scope_list text[] not null default '{}',
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (workspace_id, name)
);
