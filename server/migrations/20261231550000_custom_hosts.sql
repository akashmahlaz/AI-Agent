-- Custom BYOH (Bring Your Own Host) deploy targets: workspace-wide or project-scoped
-- deploy webhooks with optional encrypted auth headers and live site URL.
create table if not exists custom_hosts (
    id                 uuid primary key,
    workspace_id       uuid not null references workspaces(id) on delete cascade,
    project_id         uuid references projects(id) on delete cascade,
    name               text not null,
    provider_hint      text not null default 'custom',
    method             text not null default 'POST',
    url_ciphertext     text not null,
    headers_ciphertext text,
    live_url           text,
    connected_by       uuid references users(id) on delete set null,
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now()
);

create index if not exists idx_custom_hosts_workspace on custom_hosts (workspace_id, created_at desc);
create index if not exists idx_custom_hosts_project on custom_hosts (project_id) where project_id is not null;
