-- SCIM 2.0 provisioning: one bearer token per workspace (only its hash is
-- kept), a switch, the sync log the single sign-on page shows, and the
-- identity provider's id for each person it manages.
alter table workspaces add column if not exists scim_enabled boolean not null default false;

create table if not exists scim_tokens (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  token_hash text not null unique,
  last4 text not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create table if not exists scim_events (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  -- ok, problem or info
  kind text not null,
  text text not null,
  detail text not null default '',
  -- "POST /Users"
  request text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists scim_events_workspace_idx on scim_events(workspace_id, created_at desc);

alter table workspace_members add column if not exists scim_external_id text;
create unique index if not exists workspace_members_scim_idx on workspace_members(workspace_id, scim_external_id) where scim_external_id is not null;
