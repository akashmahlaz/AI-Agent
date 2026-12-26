-- Compliance (compliance.html → /admin/compliance): deletion requests
-- against a deadline, legal holds that stop their clocks and keep data from
-- retention, exports with a single-use link, and receipts.

create table if not exists legal_holds (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('person', 'repo')),
  user_id uuid references users(id) on delete set null,
  -- The person's name and email when placed, so a hold outlives the account.
  subject text not null,
  repo text,
  matter text not null,
  review_on date,
  reminded_at timestamptz,
  placed_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid references users(id) on delete set null
);
create index if not exists legal_holds_live_idx on legal_holds(workspace_id) where lifted_at is null;

create table if not exists deletion_requests (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  who text not null,
  user_id uuid references users(id) on delete set null,
  email text,
  ask text not null,
  source text not null default '',
  received_on date not null,
  days integer not null check (days in (14, 30, 45)),
  -- Days the clock stood still under holds, added to the deadline.
  paused_days integer not null default 0,
  paused_at timestamptz,
  status text not null default 'finding' check (status in ('finding', 'ready', 'held', 'deleted')),
  -- What the search found: {profile, transcripts, comments, tokens, mentions, reviewed}.
  found jsonb not null default '{}'::jsonb,
  receipt text,
  done_at timestamptz,
  backups_clear_on date,
  logged_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists deletion_requests_ws_idx on deletion_requests(workspace_id, created_at desc);

create table if not exists compliance_exports (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  scope text not null check (scope in ('workspace', 'person')),
  user_id uuid references users(id) on delete set null,
  include text[] not null,
  format text not null check (format in ('json', 'csv')),
  status text not null default 'queued' check (status in ('queued', 'running', 'ready', 'failed', 'used', 'expired')),
  step integer not null default 0,
  file_name text,
  bytes bigint,
  -- Only a hash of the single-use link's token is kept.
  token_hash text unique,
  link_expires_at timestamptz,
  used_at timestamptz,
  error text,
  requested_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists compliance_exports_ws_idx on compliance_exports(workspace_id, created_at desc);
