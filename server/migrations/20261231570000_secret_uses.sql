-- Where the values of secrets went: one row for each task, setup or publish
-- and each name, never a value.
create table if not exists secret_uses (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  name text not null,
  -- Whose value it was: the project's own or the workspace's shared one.
  source text not null check (source in ('project', 'workspace')),
  env text not null check (env in ('test', 'live')),
  kind text not null check (kind in ('task', 'setup', 'preview', 'publish')),
  conversation_id uuid references conversations(id) on delete set null,
  deploy_id uuid references deploys(id) on delete set null,
  user_id uuid references users(id) on delete set null,
  times integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);
create unique index if not exists secret_uses_once on secret_uses (coalesce(deploy_id, conversation_id), kind, source, name);
create index if not exists secret_uses_project on secret_uses (project_id, name, last_at desc);
create index if not exists secret_uses_workspace on secret_uses (workspace_id, name, last_at desc);

-- Changing what live sites get is a permission of its own. Whoever could do
-- it until now still can; it can be taken out of a role after this.
update roles set permissions = array_append(permissions, 'r.live') where 'r.secrets' = any(permissions) and not 'r.live' = any(permissions);
