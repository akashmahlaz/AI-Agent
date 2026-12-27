-- Task workspaces are cleaned up once the task is merged or closed, or 14
-- days after its last change; a new run clears the mark.
alter table conversations add column if not exists workspace_cleaned_at timestamptz;
create index if not exists conversations_workspace_quiet_idx on conversations(updated_at) where workspace_cleaned_at is null;
create index if not exists conversations_workspace_done_idx on conversations(state_changed_at)
  where workspace_cleaned_at is null and task_state in ('merged', 'closed');

-- Hours are metered by machine size: 2 CPU · 4 GB counts half, 8 CPU · 16 GB
-- counts double.
alter table runs add column if not exists hours_factor float8 not null default 1;
