-- Skills belong to a workspace (the agents page's Skills table): who may
-- load them, and whether they're on.
alter table agent_skills add column if not exists workspace_id uuid references workspaces(id) on delete cascade;
alter table agent_skills add column if not exists enabled boolean not null default true;
alter table agent_skills add column if not exists agents text[] not null default '{}';
create index if not exists agent_skills_workspace_idx on agent_skills(workspace_id, updated_at desc) where workspace_id is not null;
