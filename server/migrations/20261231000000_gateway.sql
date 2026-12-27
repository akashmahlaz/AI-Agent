-- The model-call gateway records what model each request asked for, whose
-- task it was and, for a refused or failed call, why (redacted).
alter table provider_requests add column if not exists model text;
alter table provider_requests add column if not exists user_id uuid references users(id) on delete set null;
alter table provider_requests add column if not exists error text;
create index if not exists provider_requests_run_idx on provider_requests(run_id) where run_id is not null;
