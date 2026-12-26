-- Automations (automations.html) and the integrations gate
-- (integrations.html): what starts tasks on its own, the tools the team
-- connects, every request the agents make to them, and signed outbound
-- webhooks with retries.

create table if not exists workspace_integrations (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  provider text not null,
  status text not null default 'connected' check (status in ('connected', 'attention')),
  -- Switchable permissions by key ({"ci": true, "comment": false}).
  permissions jsonb not null default '{}'::jsonb,
  -- Repositories, channels, teams or projects it may reach.
  scope text[] not null default '{}',
  -- What identifies the account on the other side (team id, site, cloud id).
  config jsonb not null default '{}'::jsonb,
  token_ciphertext text,
  attention_reason text,
  connected_by uuid references users(id) on delete set null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, provider)
);
create index if not exists workspace_integrations_slack_team_idx on workspace_integrations((config->>'team')) where provider in ('slack', 'linear', 'jira');

-- Every request an agent made to a tool, and the gate's answer.
create table if not exists gate_requests (
  id uuid primary key,
  workspace_id uuid references workspaces(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  run_id uuid,
  agent_key text,
  provider text not null,
  action text not null,
  -- read (in from the tool) or act (out to it).
  direction text not null check (direction in ('in', 'out')),
  target text,
  verdict text not null check (verdict in ('allowed', 'refused')),
  reason text not null,
  at timestamptz not null default now()
);
create index if not exists gate_requests_ws_idx on gate_requests(workspace_id, at desc);
create index if not exists gate_requests_provider_idx on gate_requests(workspace_id, provider, at desc);

create table if not exists webhooks (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  url text not null,
  events text[] not null,
  secret_ciphertext text not null,
  enabled boolean not null default true,
  last_status integer,
  last_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists webhooks_ws_idx on webhooks(workspace_id) where enabled;

create table if not exists webhook_deliveries (
  id uuid primary key,
  webhook_id uuid not null references webhooks(id) on delete cascade,
  event text not null,
  payload jsonb not null,
  attempts integer not null default 0,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'gave_up')),
  next_at timestamptz not null default now(),
  response_code integer,
  last_error text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index if not exists webhook_deliveries_due_idx on webhook_deliveries(next_at) where status = 'pending';
create index if not exists webhook_deliveries_hook_idx on webhook_deliveries(webhook_id, created_at desc);

create table if not exists integration_requests (
  id uuid primary key,
  workspace_id uuid references workspaces(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  tool text not null,
  what text not null,
  created_at timestamptz not null default now()
);

create table if not exists integration_waitlist (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  provider text not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id, provider)
);

create table if not exists automations (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  trig text not null check (trig in ('label', 'comment', 'ci', 'slack', 'linear', 'jira', 'cron', 'hook')),
  param text not null default '',
  -- owner/name, or '*' for any repository the workspace has.
  repo text not null,
  branch text not null default 'main',
  agents text not null default 'PCTR' check (agents in ('PCTR', 'PCT', 'CTR', 'CT', 'P')),
  -- A member's id, or one of: trig, oncall, lead.
  approver text not null default 'trig',
  instructions text not null,
  max_per_day integer not null default 10 check (max_per_day between 1 and 50),
  max_hours integer not null default 2 check (max_hours between 1 and 8),
  skip_duplicates boolean not null default true,
  enabled boolean not null default true,
  paused_at timestamptz,
  attention text,
  -- Schedules: the next time it runs (UTC) and its time zone.
  next_run_at timestamptz,
  time_zone text not null default 'Asia/Kolkata',
  -- The generic signed webhook trigger's secret.
  hook_secret_ciphertext text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists automations_ws_idx on automations(workspace_id, created_at desc);
create index if not exists automations_due_idx on automations(next_run_at) where enabled and trig = 'cron';

create table if not exists automation_runs (
  id uuid primary key,
  automation_id uuid not null references automations(id) on delete cascade,
  -- The item it is about (repo#issue, a check run, a Slack message), for duplicates.
  item_key text not null,
  title text not null,
  actor text not null default '',
  result text not null check (result in ('run', 'ok', 'wait', 'fail', 'skip')),
  skip_reason text,
  conversation_id uuid references conversations(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists automation_runs_auto_idx on automation_runs(automation_id, started_at desc);
create index if not exists automation_runs_conv_idx on automation_runs(conversation_id) where conversation_id is not null;

-- Events the receivers heard, kept two weeks for dry runs.
create table if not exists automation_events (
  id uuid primary key,
  source text not null,
  kind text not null,
  repo text,
  -- Slack team, Linear organization or Jira site the event came from.
  account text,
  item_key text not null,
  title text not null,
  actor text not null default '',
  detail jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);
create index if not exists automation_events_idx on automation_events(source, kind, received_at desc);
create index if not exists automation_events_repo_idx on automation_events(lower(repo), received_at desc);
create index if not exists automations_trig_idx on automations(trig) where enabled;
