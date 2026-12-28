-- Publishing from here: a workspace connects a host (its key is sealed in
-- workspace_integrations), and each project is published to one or more.

-- What a project is on a host: its project, site or app there, or the
-- deploy hook its host gave.
create table if not exists project_hosts (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  host text not null check (host in ('vercel', 'netlify', 'aws', 'hook')),
  remote jsonb not null default '{}'::jsonb,
  hook_ciphertext text,
  updated_at timestamptz not null default now(),
  unique (project_id, host)
);
create index if not exists project_hosts_workspace_idx on project_hosts(workspace_id);

create table if not exists deploys (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  user_id uuid references users(id) on delete set null,
  by_agent boolean not null default false,
  title text not null default '',
  host text not null check (host in ('vercel', 'netlify', 'aws', 'hook')),
  -- 'sent': a deploy hook was called; its host doesn't say how it went.
  state text not null default 'building' check (state in ('building', 'live', 'failed', 'sent')),
  step text not null default '',
  -- The deploy's ids on the host, to follow it from any server.
  remote jsonb not null default '{}'::jsonb,
  url text,
  log_url text,
  error text,
  log text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists deploys_project_idx on deploys(project_id, created_at desc);
create index if not exists deploys_conversation_idx on deploys(conversation_id, created_at desc);
-- One at a time for a project.
create unique index if not exists deploys_one_building_idx on deploys(project_id) where state = 'building';
