-- Phone notifications held during someone's quiet hours, sent as one
-- summary when they end (settings.html → Notifications).
create table if not exists held_pushes (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  event text not null,
  title text not null,
  created_at timestamptz not null default now()
);
create index if not exists held_pushes_user_idx on held_pushes(user_id, created_at);

-- Devices a person confirmed from the new-sign-in email ("Yes, it was me"):
-- no more emails for them.
create table if not exists trusted_devices (
  user_id uuid not null references users(id) on delete cascade,
  device text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, device)
);
alter table auth_sessions add column if not exists trusted boolean not null default false;

-- An admin overview item snoozed for the workspace's admins (org.html).
create table if not exists overview_snoozes (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  key text not null,
  until timestamptz not null,
  snoozed_by uuid references users(id) on delete set null,
  primary key (workspace_id, key)
);
