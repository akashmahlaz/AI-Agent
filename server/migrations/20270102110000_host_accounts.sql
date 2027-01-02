-- A workspace connects as many accounts of a host as it likes. They had one
-- each, in workspace_integrations; they have their own table now.
create table if not exists host_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  host text not null check (host in ('vercel', 'netlify', 'aws')),
  -- The host's own id of the account, so the same one is never here twice.
  -- 'before': connected when this wasn't kept; known by its name.
  identity text not null,
  name text not null,
  -- None: disconnected. The row stays, so connecting the same account again
  -- finds what its projects are there.
  token_ciphertext text,
  status text not null default 'connected' check (status in ('connected', 'attention')),
  attention_reason text,
  connected_by uuid references users(id) on delete set null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, host, identity)
);

insert into host_accounts (workspace_id, host, identity, name, token_ciphertext, status, attention_reason, connected_by, connected_at, updated_at)
  select workspace_id, provider, 'before', coalesce(nullif(config->>'name', ''), 'Connected account'), token_ciphertext, status, attention_reason, connected_by, connected_at, updated_at
    from workspace_integrations where provider in ('vercel', 'netlify', 'aws') and token_ciphertext is not null
  on conflict do nothing;
delete from workspace_integrations where provider in ('vercel', 'netlify', 'aws');

-- Which account a project, a deploy and a domain are in.
alter table project_hosts add column if not exists account uuid references host_accounts(id) on delete set null;
alter table deploys add column if not exists account uuid references host_accounts(id) on delete set null;
alter table project_domains add column if not exists account uuid references host_accounts(id) on delete set null;
update project_hosts p set account = a.id from host_accounts a where a.workspace_id = p.workspace_id and a.host = p.host;
update deploys p set account = a.id from host_accounts a where a.workspace_id = p.workspace_id and a.host = p.host;
update project_domains p set account = a.id from host_accounts a where a.workspace_id = p.workspace_id and a.host = p.host;
alter table project_hosts drop constraint if exists project_hosts_project_id_host_key;
create unique index if not exists project_hosts_place_idx on project_hosts (project_id, host, coalesce(account, '00000000-0000-0000-0000-000000000000'::uuid));

-- A deploy to a host of their own was refused here.
alter table deploys drop constraint if exists deploys_host_check;
alter table deploys add constraint deploys_host_check check (host in ('lovecode', 'vercel', 'netlify', 'aws', 'hook') or host like 'custom:%');
