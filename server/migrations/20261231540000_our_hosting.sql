-- lovecode's own hosting: a published site's files are kept here and served
-- from <address>.<OPERON_SITES_DOMAIN>, and people's own domains.

alter table project_hosts drop constraint if exists project_hosts_host_check;
alter table project_hosts add constraint project_hosts_host_check check (host in ('lovecode', 'vercel', 'netlify', 'aws', 'hook'));
alter table deploys drop constraint if exists deploys_host_check;
alter table deploys add constraint deploys_host_check check (host in ('lovecode', 'vercel', 'netlify', 'aws', 'hook'));

-- A project's site: its address, and the deploy it serves now.
create table if not exists sites (
  project_id uuid primary key references projects(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  address text not null unique,
  deploy_id uuid references deploys(id) on delete set null,
  -- Unknown pages show index.html: the page finds its own way.
  single_page boolean not null default false,
  created_at timestamptz not null default now()
);

-- A file's content once, however many deploys have it.
create table if not exists site_blobs (
  hash bytea primary key,
  data bytea not null
);
alter table site_blobs alter column data set storage external;

create table if not exists site_files (
  deploy_id uuid not null references deploys(id) on delete cascade,
  path text not null,
  hash bytea not null references site_blobs(hash),
  size bigint not null,
  primary key (deploy_id, path)
);
create index if not exists site_files_hash_idx on site_files(hash);

-- A person's own domain on a project. For lovecode's hosting the TXT record
-- with this token proves whose it is; Vercel checks its own.
create table if not exists project_domains (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  host text not null check (host in ('lovecode', 'vercel')),
  name text not null,
  token text not null,
  state text not null default 'waiting' check (state in ('waiting', 'live')),
  records jsonb not null default '[]'::jsonb,
  problem text,
  checked_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, name)
);
-- Anyone may ask for a name; only the one who proved it is served there.
create unique index if not exists project_domains_live_idx on project_domains(name) where state = 'live' and host = 'lovecode';
create index if not exists project_domains_name_idx on project_domains(name);
