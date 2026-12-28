-- A project is one app: its tasks, deploys and secrets in one place. It is a
-- repository's, or (until its code is put in one) a single task's.
create table if not exists projects (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  -- owner/name, lower-case.
  repo text,
  conversation_id uuid references conversations(id) on delete cascade,
  -- Where it is live, as last seen.
  site_url text,
  site_host text,
  created_at timestamptz not null default now(),
  check ((repo is null) <> (conversation_id is null)),
  unique (workspace_id, repo),
  unique (conversation_id)
);

-- A project's own secrets. The agents' commands get the test values; live
-- values are only ever for the host the project is published on.
create table if not exists project_secrets (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  name text not null check (name ~ '^[A-Z][A-Z0-9_]*$'),
  env text not null check (env in ('test', 'live')),
  ciphertext text not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (project_id, name, env)
);
create index if not exists project_secrets_workspace_idx on project_secrets(workspace_id);
