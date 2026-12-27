-- One agent works every task; the team of four is gone from the default.
alter table workspaces alter column agent_mode set default 'single';
update workspaces set agent_mode = 'single' where agent_mode <> 'single';

-- Benchmarks can wait in line (queued from the server's own command line)
-- and compare the agent as it is now with how it was ('baseline').
alter table bench_runs drop constraint if exists bench_runs_status_check;
alter table bench_runs add constraint bench_runs_status_check check (status in ('queued', 'running', 'done', 'cancelled', 'interrupted', 'failed'));
alter table bench_runs add column if not exists variant text not null default 'new' check (variant in ('new', 'baseline'));
alter table bench_runs add column if not exists tasks jsonb;
