-- Security settings (org-security.html): where people may sign in from,
-- device rules, two-step sign-in and security alerts.
alter table workspaces add column if not exists ip_allowlist_enabled boolean not null default false;
alter table workspaces add column if not exists two_step_required boolean not null default false;
alter table workspaces add column if not exists two_step_methods text[] not null default '{totp}';
alter table workspaces add column if not exists device_rules jsonb not null default '{}';

create table if not exists ip_allowlist (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  cidr cidr not null,
  label text not null default '',
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, cidr)
);

-- Two-step sign-in with an authenticator app. The secret is sealed; the
-- last step used stops a code being used twice.
create table if not exists user_two_step (
  user_id uuid primary key references users(id) on delete cascade,
  secret_sealed text not null,
  enabled_at timestamptz,
  last_step bigint not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists two_step_recovery (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz
);
create index if not exists two_step_recovery_user_idx on two_step_recovery(user_id);

create table if not exists security_alert_rules (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  rule text not null,
  enabled boolean not null,
  channels text[] not null default '{email}',
  primary key (workspace_id, rule)
);
create table if not exists security_alerts (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  rule text not null,
  tone text not null default 'w' check (tone in ('w', 'ok', 'r')),
  title text not null,
  detail text not null default '',
  subject text,
  created_at timestamptz not null default now()
);
create index if not exists security_alerts_ws_idx on security_alerts(workspace_id, created_at desc);
