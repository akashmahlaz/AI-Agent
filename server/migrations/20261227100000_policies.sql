-- Policies (policies.html → /admin/policies): the workspace ceiling, each
-- group's narrowed rules and the review each repository asks for, with one
-- version number per workspace so two admins saving at once see a clash.
-- Repositories are not stored here: the workspace's list is workspace_repos
-- and a group's is group_repos, the same rows access checks already read.

alter table workspaces add column if not exists policy_version integer not null default 0;

-- scope: 'ws' (the workspace), 'g:<group id>' or 'r:<owner/name>' (a
-- repository's review). value: the rule's value as the page holds it.
create table if not exists policies (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  scope text not null,
  rule text not null,
  value jsonb not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, scope, rule)
);

-- One rule loosened for one person until a date.
create table if not exists policy_exceptions (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  rule text not null check (rule in ('personTasks', 'taskTime')),
  value integer not null check (value > 0),
  until date not null,
  reason text not null,
  granted_by uuid references users(id) on delete set null,
  ended_at timestamptz,
  ended_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists policy_exceptions_live_idx on policy_exceptions(workspace_id, user_id, rule) where ended_at is null;
create index if not exists policy_exceptions_due_idx on policy_exceptions(until) where ended_at is null;

-- Someone asking for something a rule doesn't give them: a network host, a
-- repository, a provider, or a person's sign-off before a pull request.
-- An approved request is a grant the checks read until it ends.
create table if not exists approvals (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('network', 'repo', 'provider', 'pr', 'budget')),
  requested_by uuid not null references users(id) on delete cascade,
  subject text not null,
  repo text,
  conversation_id uuid references conversations(id) on delete cascade,
  group_id uuid references groups(id) on delete set null,
  reason text not null default '',
  -- Sign-offs a pull request needs: 'one', 'lead' or 'two'.
  needs text,
  state text not null default 'open' check (state in ('open', 'approved', 'declined', 'cancelled')),
  -- Who said yes so far: [{id, lead, at}].
  votes jsonb not null default '[]'::jsonb,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  until timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists approvals_open_idx on approvals(workspace_id, state, created_at desc);
create index if not exists approvals_grant_idx on approvals(workspace_id, requested_by, kind) where state = 'approved';
create index if not exists approvals_conversation_idx on approvals(conversation_id) where conversation_id is not null;
alter table inbox_items add column if not exists approval_id uuid references approvals(id) on delete cascade;
create index if not exists inbox_items_approval_idx on inbox_items(approval_id) where approval_id is not null;

-- Each run keeps the policy version it started under; a run waiting for a
-- free slot says why, and what to start it with.
alter table runs add column if not exists policy_version integer;
alter table runs add column if not exists wait_reason text;
alter table runs add column if not exists queued_request jsonb;
create index if not exists runs_waiting_idx on runs(created_at) where wait_reason is not null;
create index if not exists runs_live_user_idx on runs(workspace_id, user_id) where status in ('running', 'paused') and parent_run_id is null;

-- The retention job deletes by age; its index.
create index if not exists conversations_retention_idx on conversations(workspace_id, updated_at);
