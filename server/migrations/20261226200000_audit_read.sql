-- Reading the audit log (audit.html): the fields the stream and the drawer
-- show, the seven types the legend filters by, indexes for every filter,
-- a guarantee that nobody can edit or delete a row, a notice for the live
-- stream, and the destinations events are streamed to.

alter table audit_logs add column if not exists repo text;
alter table audit_logs add column if not exists outcome text not null default 'success' check (outcome in ('success', 'failure'));
alter table audit_logs add column if not exists reason text;
-- The task (conversation) the event belongs to: "same task, start to finish".
alter table audit_logs add column if not exists thread_id uuid;
-- The legend's seven types, from the action's area.
alter table audit_logs add column if not exists category text generated always as (
  case
    when action like 'auth.%' or action like 'session.%' or action like 'two_step.%' then 'signin'
    when action like 'member.%' or action like 'invite.%' or action like 'group.%' or action like 'role.%' or action like 'scim.%' then 'people'
    when action like 'policy.%' or action like 'security.%' or action like 'sso.%' or action like 'domain.%' then 'policy'
    when action like 'task.%' or action like 'run.%' or action like 'file.%' then 'task'
    when action like 'pr.%' or action like 'agent.%' then 'pr'
    when action like 'token.%' or action like 'service_account.%' or action like 'provider.%' or action like 'key.%' or action like 'api.%' then 'keys'
    else 'ws'
  end) stored;

create index if not exists audit_logs_workspace_category_idx on audit_logs(workspace_id, category, created_at desc);
create index if not exists audit_logs_workspace_repo_idx on audit_logs(workspace_id, repo, created_at desc) where repo is not null;
create index if not exists audit_logs_thread_idx on audit_logs(thread_id, created_at) where thread_id is not null;
-- Sign-ins carry no workspace; they are found through the person.
create index if not exists audit_logs_user_signin_idx on audit_logs(user_id, created_at desc) where workspace_id is null;

-- Append-only, owners included. The only changes allowed are the ones the
-- database makes itself when a person or workspace is deleted (their id
-- becomes null) and the retention job removing rows past a year.
create or replace function audit_logs_append_only() returns trigger as $$
begin
  if tg_op = 'DELETE' then
    if current_setting('lovecode.audit_retention', true) = 'on' and old.created_at < now() - interval '365 days' then
      return old;
    end if;
    raise exception 'the audit log is append-only' using errcode = 'insufficient_privilege';
  end if;
  if (to_jsonb(new) - 'user_id' - 'workspace_id' - 'category') = (to_jsonb(old) - 'user_id' - 'workspace_id' - 'category')
     and (new.user_id is not distinct from old.user_id or new.user_id is null)
     and (new.workspace_id is not distinct from old.workspace_id or new.workspace_id is null) then
    return new;
  end if;
  raise exception 'the audit log is append-only' using errcode = 'insufficient_privilege';
end;
$$ language plpgsql;

drop trigger if exists audit_logs_append_only on audit_logs;
create trigger audit_logs_append_only before update or delete on audit_logs
  for each row execute function audit_logs_append_only();

create or replace function audit_logs_no_truncate() returns trigger as $$
begin
  raise exception 'the audit log is append-only' using errcode = 'insufficient_privilege';
end;
$$ language plpgsql;

drop trigger if exists audit_logs_no_truncate on audit_logs;
create trigger audit_logs_no_truncate before truncate on audit_logs
  for each statement execute function audit_logs_no_truncate();

-- The live stream: each new row is announced once its transaction commits.
create or replace function audit_logs_notify() returns trigger as $$
begin
  perform pg_notify('audit_logs', new.id::text);
  return null;
end;
$$ language plpgsql;

drop trigger if exists audit_logs_notify on audit_logs;
create trigger audit_logs_notify after insert on audit_logs
  for each row execute function audit_logs_notify();

-- Where a workspace streams its events: Datadog, Amazon S3 or an HTTPS
-- endpoint. Secrets (the Datadog key, the signing secret) are sealed.
create table if not exists audit_destinations (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('datadog', 's3', 'https')),
  -- Datadog: site and tags; S3: bucket, region and role ARN; HTTPS: url.
  config jsonb not null default '{}'::jsonb,
  secret_sealed text,
  -- Every event up to this one has been delivered (uuid v7, time ordered).
  delivered_through uuid,
  last_delivery_at timestamptz,
  last_error text,
  failing_since timestamptz,
  dropped integer not null default 0,
  -- Stopped from the page; Undo starts it again from where it was.
  stopped_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists audit_destinations_workspace_idx on audit_destinations(workspace_id);
