-- The code of a task without a repository, kept in the person's account: the
-- folder on the runner is only the working copy and can be made again.
create table if not exists task_files (
  conversation_id uuid not null references conversations(id) on delete cascade,
  path text not null,
  hash bytea not null,
  data bytea not null,
  executable boolean not null default false,
  saved_at timestamptz not null default now(),
  primary key (conversation_id, path)
);

-- The last thing this task put on GitHub, to follow its checks and deploy.
alter table conversations add column if not exists shipped_to text;
alter table conversations add column if not exists shipped_sha text;
alter table conversations add column if not exists shipped_at timestamptz;
