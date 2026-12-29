-- What a project still needs to go live.

-- The values its code reads from its environment, as last seen:
-- [{"name", "file", "line"}]. Null until its code was looked at.
alter table projects add column if not exists needs jsonb;
-- Those a person said it can go live without.
alter table projects add column if not exists needs_skipped text[] not null default '{}';

-- Shared secrets of the workspace that a project's live site gets too. Only a
-- person decides that: a shared secret never goes to a host by itself. The
-- value stays where it is, so replacing it there is enough.
create table if not exists project_shared_secrets (
  project_id uuid not null references projects(id) on delete cascade,
  name text not null check (name ~ '^[A-Z][A-Z0-9_]*$'),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (project_id, name)
);

-- Whether a workspace's secret may be used by a project. A project without a
-- repository gets those shared with everything.
create or replace function secret_reaches(s secrets, repo text) returns boolean language sql stable as $$
  select s.scope = 'all'
      or (s.scope = 'repos' and repo is not null and repo = any(s.scope_list))
      or (s.scope = 'groups' and exists (select 1 from group_repos gr where gr.group_id::text = any(s.scope_list) and lower(gr.repo) = repo))
$$;
