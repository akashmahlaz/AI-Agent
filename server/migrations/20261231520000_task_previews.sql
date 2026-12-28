-- How a task's app is started for its preview, once an agent has said so.
-- Without a row the server works it out from the files.
create table task_previews (
  conversation_id uuid primary key references conversations(id) on delete cascade,
  command text not null check (length(command) between 1 and 1000),
  -- The folder to run it in, inside the workspace ('' is its root).
  dir text not null default '',
  updated_at timestamptz not null default now()
);
