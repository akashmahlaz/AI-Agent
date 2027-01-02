-- A task works on one repository and may have more beside it.
create table if not exists task_repos (
  conversation_id uuid not null references conversations(id) on delete cascade,
  repo text not null,
  -- Its folder in the task's workspace.
  folder text not null,
  -- The branch its changes were pushed to, once they were.
  work_branch text,
  added_at timestamptz not null default now(),
  primary key (conversation_id, repo)
);
