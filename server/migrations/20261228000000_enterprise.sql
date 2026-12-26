-- The company layer above the workspaces (workspaces.html → /admin/workspaces):
-- who may run the company account, the ten company rules every workspace
-- inherits (with what workspaces may do with each), moves of people and
-- repositories between workspaces, and the combined bill's settings.

create table if not exists enterprise_admins (
  enterprise_id uuid not null references enterprises(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (enterprise_id, user_id)
);
create index if not exists enterprise_admins_user_idx on enterprise_admins(user_id);

-- Whoever made a company account runs it.
insert into enterprise_admins (enterprise_id, user_id)
select id, created_by from enterprises where created_by is not null
on conflict do nothing;

-- A company rule: its value and what workspaces may do with it. A rule
-- without a row has the built-in value and mode.
create table if not exists enterprise_policies (
  enterprise_id uuid not null references enterprises(id) on delete cascade,
  rule text not null check (rule in ('signin', 'protected', 'review', 'network', 'time', 'parallel', 'keys', 'audit', 'secrets', 'share')),
  value jsonb,
  mode text not null check (mode in ('locked', 'tighten', 'free')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (enterprise_id, rule)
);

-- A person or a repository moving from one workspace to another. A move
-- waits ('waiting') until its time comes and nothing it touches is running.
create table if not exists enterprise_moves (
  id uuid primary key,
  enterprise_id uuid not null references enterprises(id) on delete cascade,
  kind text not null check (kind in ('person', 'repo')),
  user_id uuid references users(id) on delete cascade,
  repo text,
  -- Shown in the list: the person's name or the repository.
  label text not null,
  from_ws uuid not null references workspaces(id) on delete cascade,
  to_ws uuid not null references workspaces(id) on delete cascade,
  -- The groups to join there (every group with all_groups).
  to_groups uuid[] not null default '{}',
  all_groups boolean not null default false,
  -- The groups it left, so Undo can put it back.
  from_groups uuid[] not null default '{}',
  -- The role the person had where they left.
  from_role text,
  run_at timestamptz not null default now(),
  state text not null default 'waiting' check (state in ('waiting', 'done', 'undone', 'failed')),
  error text,
  undo_of uuid references enterprise_moves(id) on delete set null,
  moved_by uuid references users(id) on delete set null,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'person' and user_id is not null) or (kind = 'repo' and repo is not null))
);
create index if not exists enterprise_moves_list_idx on enterprise_moves(enterprise_id, created_at desc);
create index if not exists enterprise_moves_due_idx on enterprise_moves(run_at) where state = 'waiting';

-- The combined bill.
alter table enterprises add column if not exists share_hours boolean not null default false;
alter table enterprises add column if not exists po_number text;
alter table enterprises add column if not exists billing_name text;
alter table enterprises add column if not exists billing_email text;
alter table workspaces add column if not exists cost_center text;

-- Runs of one repository (the moves check what's still running there).
create index if not exists conversations_repo_idx on conversations(workspace_id, lower(repo)) where repo is not null;

-- People who asked to hear when a maintenance window is done (states.html).
create table if not exists maintenance_watchers (
  incident_id uuid not null references status_incidents(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  email text not null,
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (incident_id, user_id)
);
create index if not exists maintenance_watchers_due_idx on maintenance_watchers(incident_id) where notified_at is null;
