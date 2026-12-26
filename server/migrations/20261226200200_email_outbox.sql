-- Email that actually leaves (Resend). Every email is written here first;
-- a background sender delivers it with retries, and Resend's webhooks
-- report bounces and complaints back onto the same row.
alter table sent_emails add column if not exists status text not null default 'sent'
  check (status in ('queued', 'sending', 'sent', 'failed', 'bounced', 'complained'));
alter table sent_emails add column if not exists attempts integer not null default 0;
alter table sent_emails add column if not exists next_attempt_at timestamptz not null default now();
alter table sent_emails add column if not exists last_error text;
alter table sent_emails add column if not exists provider_id text;
alter table sent_emails add column if not exists sent_at timestamptz;
alter table sent_emails add column if not exists delivered_at timestamptz;
alter table sent_emails add column if not exists bounced_at timestamptz;

create index if not exists sent_emails_queue_idx on sent_emails(next_attempt_at) where status in ('queued', 'sending');
create unique index if not exists sent_emails_provider_idx on sent_emails(provider_id) where provider_id is not null;
create index if not exists sent_emails_to_idx on sent_emails(lower(to_address), created_at desc);

-- Six-digit codes that verify a new account's email. Only a hash is kept.
create table if not exists email_codes (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  purpose text not null check (purpose in ('verify')),
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists email_codes_user_idx on email_codes(user_id, purpose, created_at desc);

-- Password reset links: single use, 30 minutes, only a hash is kept.
create table if not exists password_resets (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  ip inet,
  created_at timestamptz not null default now()
);
create index if not exists password_resets_user_idx on password_resets(user_id, created_at desc);
