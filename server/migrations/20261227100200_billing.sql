-- Hours and budgets (org-billing.html → /admin/billing). Workspace hours
-- are metered from run time; each group can get a monthly slice of the
-- pool with a rule for what happens at it. Invoices are data built from
-- the metering: nothing here charges anyone (payments aren't chosen yet).

-- One budget per group: hours a month, which alerts, and the rule.
create table if not exists group_budgets (
  group_id uuid primary key references groups(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  hours integer not null check (hours >= 50),
  alerts integer[] not null default '{80,100}',
  at_budget text not null default 'ask' check (at_budget in ('ask', 'keep', 'pause')),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists group_budgets_ws_idx on group_budgets(workspace_id);

-- Extra hours an admin gave a group for one month.
create table if not exists budget_grants (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  group_id uuid not null references groups(id) on delete cascade,
  month date not null,
  hours integer not null check (hours > 0),
  granted_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists budget_grants_group_idx on budget_grants(group_id, month);

-- Alerts already sent, so each threshold is sent once a month.
create table if not exists budget_alerts (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  -- A group id, or 'cap' for the extra-hours cap, or 'pool'.
  subject text not null,
  month date not null,
  threshold integer not null,
  sent_at timestamptz not null default now(),
  primary key (workspace_id, subject, month, threshold)
);

-- The workspace's billing settings and details.
create table if not exists billing_settings (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  -- Monthly cap on extra hours in dollars; 0 means never pay for extra hours.
  cap_dollars integer not null default 500 check (cap_dollars >= 0),
  contacts text[] not null default '{}',
  legal_name text,
  country text,
  address text,
  tax_id text,
  po_number text,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Invoices as data: what a month's seats and extra hours came to. Built
-- when a month closes; never sent to a payment provider.
create table if not exists invoices (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  number text not null unique,
  period date not null,
  issued_on date not null,
  seats integer not null,
  seat_cents integer not null,
  extra_hours numeric(12, 2) not null default 0,
  extra_cents integer not null default 0,
  total_cents integer not null,
  legal_name text,
  tax_id text,
  po_number text,
  status text not null default 'issued' check (status in ('issued', 'paid', 'void')),
  created_at timestamptz not null default now(),
  unique (workspace_id, period)
);

-- Run time is metered from these.
create index if not exists runs_ws_started_idx on runs(workspace_id, started_at) where started_at is not null;
