-- Account: finishing setup, accepting the terms, sign-in lockout, profile
-- fields, email changes, and deleting an account with 30 days to undo.

alter table users add column if not exists onboarded_at timestamptz;
alter table users add column if not exists terms_version text;
alter table users add column if not exists terms_accepted_at timestamptz;
alter table users add column if not exists failed_logins integer not null default 0;
alter table users add column if not exists last_failed_login_at timestamptz;
alter table users add column if not exists locked_until timestamptz;
alter table users add column if not exists avatar_color text;
alter table users add column if not exists username text;
alter table users add column if not exists deletion_scheduled_at timestamptz;

-- People who had accounts before setup existed don't need to see it.
update users set onboarded_at = created_at where onboarded_at is null and created_at < now();

create unique index if not exists users_username_idx on users(lower(username)) where username is not null;
create index if not exists users_deletion_idx on users(deletion_scheduled_at) where deletion_scheduled_at is not null;

-- A new address waits here until its owner confirms it.
create table if not exists email_changes (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  new_email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists email_changes_user_idx on email_changes(user_id, created_at desc);
