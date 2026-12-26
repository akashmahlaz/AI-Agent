-- Repositories (repos.html): asks to start tasks in a repository one's
-- groups can't, and the time-limited grants that answer them.

create table if not exists access_requests (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  repo text not null,
  user_id uuid not null references users(id) on delete cascade,
  why text not null default '',
  -- How long they asked for; 0 means until someone removes it.
  days int not null default 30 check (days between 0 and 365),
  state text not null default 'pending' check (state in ('pending', 'approved', 'declined', 'withdrawn')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists access_requests_ws_idx on access_requests(workspace_id, repo) where state = 'pending';
create unique index if not exists access_requests_one_open_idx on access_requests(workspace_id, repo, user_id) where state = 'pending';

create table if not exists repo_grants (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  repo text not null,
  granted_by uuid references users(id) on delete set null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id, repo)
);
create index if not exists repo_grants_user_idx on repo_grants(workspace_id, user_id, expires_at);
