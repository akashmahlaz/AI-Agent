-- Hours saved: the workspace's own history of person-made pull requests
-- (how long a change of each size took by hand), and each agent pull
-- request's size, so analytics can estimate the hand-made time it saved.
create table if not exists pr_history (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  repo text not null,
  number int not null,
  -- Lines added plus lines removed.
  size int not null,
  -- Hours from opened to merged, capped at 40 (a working week).
  hours float8 not null,
  merged_at timestamptz not null,
  fetched_at timestamptz not null default now(),
  primary key (workspace_id, repo, number)
);
create index if not exists pr_history_workspace_merged_idx on pr_history(workspace_id, merged_at desc);

alter table conversations add column if not exists pr_size int;

-- When each workspace's repositories were last read for history.
alter table workspaces add column if not exists pr_history_at timestamptz;
