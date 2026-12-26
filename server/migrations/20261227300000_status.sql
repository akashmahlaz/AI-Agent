-- The public status page: what the checker saw every 30 seconds, a daily
-- roll-up per component for the 90-day bars, API response times in
-- half-hour slots, incidents and maintenance with their updates, and the
-- people who asked to hear about them (subscriptions, shared with the
-- release-notes and blog lists).

-- One row per component per check. Kept two days; the roll-up keeps the rest.
create table if not exists status_checks (
  id bigint generated always as identity primary key,
  component text not null,
  level text not null check (level in ('ok', 'deg', 'part', 'maj', 'mnt')),
  latency_ms integer,
  detail text,
  checked_at timestamptz not null default now()
);
create index if not exists status_checks_component_idx on status_checks(component, checked_at desc);
create index if not exists status_checks_time_idx on status_checks(checked_at);

-- The worst level each day, and minutes not working (0.5 per failed check).
create table if not exists status_daily (
  component text not null,
  day date not null,
  level text not null check (level in ('ok', 'deg', 'part', 'maj', 'mnt')),
  down_minutes real not null default 0,
  checks integer not null default 0,
  primary key (component, day)
);

-- API response times: a histogram per half hour (bucket bounds in status.rs).
create table if not exists status_latency (
  slot timestamptz primary key,
  counts integer[] not null,
  total integer not null default 0,
  errors integer not null default 0
);

-- Incidents and planned maintenance.
create table if not exists status_incidents (
  id uuid primary key,
  kind text not null check (kind in ('incident', 'maintenance')),
  title text not null check (length(title) between 3 and 140),
  level text not null check (level in ('deg', 'part', 'maj', 'mnt')),
  components text[] not null default '{}',
  -- For maintenance: the planned window. For incidents: when it began.
  starts_at timestamptz not null default now(),
  planned_end timestamptz,
  -- Set when resolved or completed.
  ends_at timestamptz,
  impact text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists status_incidents_starts_idx on status_incidents(starts_at desc);
create index if not exists status_incidents_open_idx on status_incidents(kind) where ends_at is null;

create table if not exists status_incident_updates (
  id uuid primary key,
  incident_id uuid not null references status_incidents(id) on delete cascade,
  label text not null check (label in ('Scheduled', 'Investigating', 'Identified', 'Monitoring', 'Resolved', 'Started', 'Completed', 'Update')),
  body text not null check (length(body) between 1 and 4000),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists status_incident_updates_idx on status_incident_updates(incident_id, created_at desc);

-- Email lists with double opt-in: status, release notes, blog.
create table if not exists subscriptions (
  id uuid primary key,
  list text not null check (list in ('status', 'release_notes', 'blog')),
  email text not null,
  topics text[] not null default '{}',
  confirm_hash text,
  unsubscribe_hash text not null,
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  ip inet,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists subscriptions_list_email_idx on subscriptions(list, lower(email));
create unique index if not exists subscriptions_confirm_idx on subscriptions(confirm_hash) where confirm_hash is not null;
create unique index if not exists subscriptions_unsubscribe_idx on subscriptions(unsubscribe_hash);
create index if not exists subscriptions_live_idx on subscriptions(list) where confirmed_at is not null and unsubscribed_at is null;

-- The email check reads recent failures without scanning the outbox.
create index if not exists sent_emails_failed_idx on sent_emails(created_at desc) where status = 'failed';
-- The heartbeat reads recent steps of running runs.
create index if not exists runs_running_idx on runs(updated_at desc) where status = 'running';
