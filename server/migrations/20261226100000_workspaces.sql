-- Workspaces, the people in them, their groups and roles, invites, real
-- sign-in sessions and a richer audit log. Every existing user gets a
-- personal workspace, and their tasks and runs move into it.

-- A company account above several team workspaces (workspaces.html).
create table if not exists enterprises (
  id uuid primary key,
  name text not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists workspaces (
  id uuid primary key,
  kind text not null check (kind in ('personal', 'team')),
  name text not null,
  -- The address, lovecode.app/<slug>. Personal workspaces have none.
  slug text unique,
  enterprise_id uuid references enterprises(id) on delete set null,
  email_domain text,
  plan text not null default 'free',
  billing_period text check (billing_period in ('monthly', 'yearly')),
  billing_email text,
  trial_ends_at timestamptz,
  location text,
  -- Sign-in limits for everyone in the workspace (null: no limit).
  session_idle_minutes integer check (session_idle_minutes > 0),
  session_max_hours integer check (session_max_hours > 0),
  -- The rules picked when it was made (workspace-new step 5).
  rules jsonb not null default '{}'::jsonb,
  -- When the owner first opened it; invites made before that are held.
  opened_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One personal workspace per person.
create unique index if not exists workspaces_one_personal_idx on workspaces(created_by) where kind = 'personal';
create index if not exists workspaces_enterprise_idx on workspaces(enterprise_id) where enterprise_id is not null;

-- Custom roles (roles.html). The four built-in roles live in code; a custom
-- role is given to someone through role_assignments and replaces what their
-- built-in role allows until it ends.
create table if not exists roles (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  colour text not null default '#3fb27f',
  description text not null default '',
  permissions text[] not null default '{}',
  access_ends_days integer check (access_ends_days in (30, 90, 180)),
  sign_in text not null default 'sso' check (sign_in in ('sso', 'sso_or_github')),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists roles_workspace_name_idx on roles(workspace_id, lower(name));

create table if not exists workspace_members (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'viewer')),
  status text not null default 'active' check (status in ('active', 'suspended', 'removed')),
  invited_by uuid references users(id) on delete set null,
  joined_at timestamptz not null default now(),
  status_changed_at timestamptz,
  primary key (workspace_id, user_id)
);

create index if not exists workspace_members_user_idx on workspace_members(user_id);
-- Exactly one owner.
create unique index if not exists workspace_members_one_owner_idx on workspace_members(workspace_id) where role = 'owner';

create table if not exists role_assignments (
  workspace_id uuid not null,
  user_id uuid not null,
  role_id uuid not null references roles(id) on delete cascade,
  granted_by uuid references users(id) on delete set null,
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references workspace_members(workspace_id, user_id) on delete cascade
);

create index if not exists role_assignments_role_idx on role_assignments(role_id);

create table if not exists groups (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  colour text not null default '#9aa0ad',
  description text not null default '',
  lead_id uuid references users(id) on delete set null,
  -- The identity provider's group it follows, once single sign-on exists.
  idp_group text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists groups_workspace_name_idx on groups(workspace_id, lower(name));

create table if not exists group_members (
  group_id uuid not null references groups(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists group_members_user_idx on group_members(user_id);

-- Repositories (owner/name) a group's agents may open.
create table if not exists group_repos (
  group_id uuid not null references groups(id) on delete cascade,
  repo text not null,
  added_at timestamptz not null default now(),
  primary key (group_id, repo)
);

-- Repositories brought into a workspace (workspace-new step 3).
create table if not exists workspace_repos (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  repo text not null,
  connected_by uuid references users(id) on delete set null,
  connected_at timestamptz not null default now(),
  primary key (workspace_id, repo)
);

create table if not exists workspace_invites (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'member', 'viewer')),
  group_ids uuid[] not null default '{}',
  invited_by uuid references users(id) on delete set null,
  -- Only a hash finds the invite; the sealed copy lets an admin copy the link.
  token_hash text not null unique,
  token_sealed text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'bounced')),
  -- Made with a new workspace and held until its owner opens it.
  held boolean not null default false,
  sent_at timestamptz,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references users(id) on delete set null,
  revoked_at timestamptz,
  new_link_requested_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists workspace_invites_workspace_idx on workspace_invites(workspace_id, created_at desc);
-- One open invite per address per workspace.
create unique index if not exists workspace_invites_open_email_idx on workspace_invites(workspace_id, lower(email)) where status in ('pending', 'bounced');

-- An owner handing the workspace to an admin, confirmed from an email.
create table if not exists ownership_transfers (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  from_user uuid not null references users(id) on delete cascade,
  to_user uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

-- Every email the server sends, whatever backend delivers it.
create table if not exists sent_emails (
  id uuid primary key,
  kind text not null,
  to_address text not null,
  subject text not null,
  text_body text not null,
  html_body text,
  backend text not null,
  workspace_id uuid references workspaces(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists sent_emails_created_idx on sent_emails(created_at desc);

alter table users add column if not exists current_workspace_id uuid references workspaces(id) on delete set null;
alter table users add column if not exists last_active_at timestamptz;
-- Tokens issued before this moment no longer work ("sign out everywhere"
-- for tokens made before sessions existed).
alter table users add column if not exists sessions_valid_after timestamptz;

-- Sessions become real: one row per sign-in, checked on every request.
alter table auth_sessions add column if not exists last_seen_at timestamptz;
alter table auth_sessions add column if not exists method text;
alter table auth_sessions alter column refresh_token_hash drop not null;
create index if not exists auth_sessions_user_live_idx on auth_sessions(user_id, created_at desc) where revoked_at is null;

-- The audit log, written by every change.
alter table audit_logs add column if not exists workspace_id uuid references workspaces(id) on delete set null;
alter table audit_logs add column if not exists actor_kind text not null default 'person'
  check (actor_kind in ('person', 'agent', 'system', 'service_account'));
alter table audit_logs add column if not exists actor_label text;
alter table audit_logs add column if not exists target_label text;
alter table audit_logs add column if not exists before jsonb;
alter table audit_logs add column if not exists after jsonb;
alter table audit_logs add column if not exists ip_address inet;
alter table audit_logs add column if not exists device text;
alter table audit_logs add column if not exists request_id text;
create index if not exists audit_logs_workspace_created_idx on audit_logs(workspace_id, created_at desc);
create index if not exists audit_logs_workspace_actor_idx on audit_logs(workspace_id, user_id, created_at desc);

-- Tasks and runs belong to a workspace.
alter table conversations add column if not exists workspace_id uuid references workspaces(id) on delete cascade;
alter table runs add column if not exists workspace_id uuid references workspaces(id) on delete cascade;

-- A personal workspace for everyone, with them as its owner.
insert into workspaces (id, kind, name, plan, created_by, opened_at, created_at)
select gen_random_uuid(), 'personal', 'Personal', 'free', u.id, now(), u.created_at
  from users u
 where not exists (select 1 from workspaces w where w.created_by = u.id and w.kind = 'personal');

insert into workspace_members (workspace_id, user_id, role, joined_at)
select w.id, w.created_by, 'owner', w.created_at
  from workspaces w
 where w.kind = 'personal'
on conflict do nothing;

update users u
   set current_workspace_id = w.id
  from workspaces w
 where w.created_by = u.id and w.kind = 'personal' and u.current_workspace_id is null;

update conversations c
   set workspace_id = w.id
  from workspaces w
 where w.created_by = c.user_id and w.kind = 'personal' and c.workspace_id is null;

update runs r
   set workspace_id = c.workspace_id
  from conversations c
 where c.id = r.conversation_id and r.workspace_id is null;

-- Rows written by code that doesn't name a workspace (channels, older
-- paths) land in the task's workspace, or the person's current one.
create or replace function conversations_default_workspace() returns trigger as $$
begin
  if new.workspace_id is null then
    select coalesce(u.current_workspace_id,
                    (select w.id from workspaces w where w.created_by = u.id and w.kind = 'personal'))
      into new.workspace_id
      from users u where u.id = new.user_id;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists conversations_default_workspace on conversations;
create trigger conversations_default_workspace before insert on conversations
  for each row execute function conversations_default_workspace();

create or replace function runs_default_workspace() returns trigger as $$
begin
  if new.workspace_id is null then
    select c.workspace_id into new.workspace_id from conversations c where c.id = new.conversation_id;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists runs_default_workspace on runs;
create trigger runs_default_workspace before insert on runs
  for each row execute function runs_default_workspace();

create index if not exists conversations_workspace_user_updated_idx on conversations(workspace_id, user_id, updated_at desc);
create index if not exists runs_workspace_created_idx on runs(workspace_id, created_at desc);
create index if not exists runs_user_created_idx on runs(user_id, created_at desc);
create index if not exists oauth_accounts_user_idx on oauth_accounts(user_id);
