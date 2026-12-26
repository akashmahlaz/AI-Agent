-- The Tester's attempts to break a change (the review page's "break
-- attempts" and "What we tried to break" list).
create table if not exists break_attempts (
  id uuid primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  run_id uuid references runs(id) on delete set null,
  title text not null,
  how text not null default '',
  test_name text,
  -- It broke the change (then the Coder fixed it, or not yet).
  broke boolean not null default false,
  fixed boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists break_attempts_conversation_idx on break_attempts(conversation_id, created_at);
