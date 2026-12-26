-- Enforcing company sign-in (sso.html → Enforce): the rollout and when it
-- took effect.
create table if not exists sso_enforcement (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  grace_days integer not null default 0 check (grace_days between 0 and 90),
  saved_at timestamptz,
  enforce_at timestamptz,
  enforced_at timestamptz,
  allow_external boolean not null default true,
  reminded_at timestamptz,
  second_reminder_at timestamptz,
  saved_by uuid references users(id) on delete set null
);
create index if not exists sso_enforcement_due_idx on sso_enforcement(enforce_at) where enforced_at is null;
