-- Company provider keys (org-providers.html → /admin/providers): pasted
-- once and sealed, shared with groups, each with a monthly budget and what
-- happens at it, standing in relay order. A rotated key drains: running
-- tasks finish on it while new ones take the new key.
create table if not exists company_provider_keys (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  provider text not null check (provider in ('anthropic', 'openai', 'google', 'endpoint')),
  label text not null,
  secret_sealed text not null,
  tail text not null,
  base_url text,
  -- Groups that may use it; empty means every group.
  groups uuid[] not null default '{}',
  budget_cents bigint check (budget_cents is null or budget_cents >= 0),
  at_budget text not null default 'next' check (at_budget in ('next', 'pause', 'warn')),
  position integer not null default 0,
  -- What the provider listed when the key was checked, and the model a
  -- task handed over to this key thinks with.
  models text[] not null default '{}',
  default_model text,
  -- Prices per million tokens, in millionths of a dollar, to turn tokens
  -- into spend; without them spend shows as unknown.
  price_in_micros bigint,
  price_out_micros bigint,
  state text not null default 'active' check (state in ('active', 'draining', 'retired')),
  replaced_by uuid references company_provider_keys(id) on delete set null,
  -- Health as the relay last saw it.
  failed_at timestamptz,
  fail_status integer,
  fail_reason text,
  checked_at timestamptz,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists company_provider_keys_ws_idx on company_provider_keys(workspace_id, position) where deleted_at is null;

-- The page's rules: repositories pinned to the company endpoint, whether
-- people may use their own keys, what happens when every provider fails,
-- and when admins hear about a budget.
create table if not exists company_provider_rules (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  pins text[] not null default '{}',
  personal_keys boolean not null default true,
  all_fail text not null default 'pause' check (all_fail in ('pause', 'hours')),
  warn_at integer not null default 80 check (warn_at in (70, 80, 90)),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- One row per model request a run makes: health, spend and request counts.
create table if not exists provider_requests (
  id uuid primary key,
  workspace_id uuid references workspaces(id) on delete cascade,
  key_id uuid references company_provider_keys(id) on delete set null,
  run_id uuid references runs(id) on delete set null,
  provider text not null,
  status integer not null,
  latency_ms integer not null,
  prompt_tokens bigint not null default 0,
  completion_tokens bigint not null default 0,
  cost_micros bigint,
  created_at timestamptz not null default now()
);
create index if not exists provider_requests_key_idx on provider_requests(key_id, created_at desc) where key_id is not null;
create index if not exists provider_requests_ws_idx on provider_requests(workspace_id, created_at desc);

-- A running task moving from one key to the next at its next step.
create table if not exists provider_handovers (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  run_id uuid references runs(id) on delete set null,
  from_key uuid references company_provider_keys(id) on delete set null,
  to_key uuid references company_provider_keys(id) on delete set null,
  reason text not null,
  pause_ms integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists provider_handovers_ws_idx on provider_handovers(workspace_id, created_at desc);

-- Which company key a run is on.
alter table runs add column if not exists company_key_id uuid references company_provider_keys(id) on delete set null;
create index if not exists runs_company_key_idx on runs(company_key_id) where company_key_id is not null and status in ('running', 'paused');
