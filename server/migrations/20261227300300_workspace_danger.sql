-- The settings page's danger zone: pausing every agent in a workspace, and
-- deleting a workspace with 14 days to undo.
alter table workspaces add column if not exists paused_at timestamptz;
alter table workspaces add column if not exists paused_by uuid references users(id) on delete set null;
alter table workspaces add column if not exists deletion_scheduled_at timestamptz;
create index if not exists workspaces_deletion_idx on workspaces(deletion_scheduled_at) where deletion_scheduled_at is not null;
