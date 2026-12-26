-- What stops a task and how it recovers (states.html): checkpoints saved
-- as the plan moves on, the state card a task shows (failed, conflict,
-- GitHub cut, provider trouble, rate-limit wait, restart) and the commit
-- the work started from.

alter table conversations add column if not exists run_state jsonb;
alter table conversations add column if not exists base_sha text;

create table if not exists run_checkpoints (
  id uuid primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  run_id uuid,
  -- 1-based: how many plan steps were done when it was saved.
  n integer not null,
  label text not null,
  -- The workspace's files at that moment (a git tree in the task's own checkout).
  tree text,
  plan jsonb,
  files integer not null default 0,
  added integer not null default 0,
  removed integer not null default 0,
  -- Minutes of work since the task started.
  minutes integer not null default 0,
  created_at timestamptz not null default now(),
  unique (conversation_id, n)
);

-- A run started again after a restart points at the one it continues.
alter table runs add column if not exists resumes_run_id uuid;
