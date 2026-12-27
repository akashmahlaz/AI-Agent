-- The coding agent's benchmark: suites of tasks with hidden checks, runs of
-- a suite on one model, and each attempt's outcome, time, tokens and cost.
create table if not exists bench_suites (
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  tasks jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, name)
);

create table if not exists bench_runs (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  suite text not null,
  model text not null,
  mode text not null default 'solo',
  reasoning text,
  repeats integer not null default 1,
  concurrency integer not null default 1,
  label text,
  status text not null check (status in ('running', 'done', 'cancelled', 'interrupted', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists bench_runs_user_idx on bench_runs(user_id, created_at desc);

create table if not exists bench_results (
  id uuid primary key,
  bench_id uuid not null references bench_runs(id) on delete cascade,
  task_id text not null,
  attempt integer not null,
  status text not null check (status in ('waiting', 'running', 'passed', 'failed', 'error', 'timeout', 'cancelled')),
  run_id uuid,
  run_status text,
  duration_ms bigint,
  queue_ms bigint,
  first_event_ms bigint,
  model_ms bigint,
  tool_ms bigint,
  check_ms bigint,
  model_calls integer,
  tool_calls integer,
  prompt_tokens bigint,
  completion_tokens bigint,
  cost_micros bigint,
  cached_tokens bigint,
  ttft_ms bigint,
  tools jsonb,
  check_output text,
  answer text,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  unique (bench_id, task_id, attempt)
);
create index if not exists bench_results_bench_idx on bench_results(bench_id);

-- Each model request: prompt tokens read from the provider's cache and the
-- time its first token took.
alter table provider_requests add column if not exists cached_tokens bigint not null default 0;
alter table provider_requests add column if not exists ttft_ms integer;
