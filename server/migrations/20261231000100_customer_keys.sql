-- Customer-managed encryption keys: a workspace's key in AWS KMS wraps the
-- workspace's data key, which seals its secrets (company provider keys,
-- environment secrets, integration tokens).
create table if not exists workspace_kms (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  provider text not null default 'aws',
  key_arn text not null,
  region text not null,
  wrapped_dek text not null,
  test_blob text,
  connected_by uuid references users(id) on delete set null,
  connected_at timestamptz not null default now(),
  status text not null default 'ok' check (status in ('ok', 'failing')),
  failed_at timestamptz,
  last_test_at timestamptz,
  last_test_ok boolean,
  last_test_ms integer,
  last_error text,
  rotated_at timestamptz,
  rotation_enabled boolean not null default false,
  rotation_days integer,
  next_rotation timestamptz
);

-- Each key test, for "passed N times this week" (kept 30 days).
create table if not exists kms_tests (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  ok boolean not null,
  ms integer,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists kms_tests_ws_idx on kms_tests(workspace_id, created_at desc);
create index if not exists kms_tests_created_idx on kms_tests(created_at);
