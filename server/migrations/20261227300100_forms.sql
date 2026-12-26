-- The public site's forms: contact (sales, support, press), job
-- applications, trust-center document requests, the apps waitlist and
-- "was this page helpful?" on the docs.

create table if not exists contact_messages (
  id uuid primary key,
  reference text not null unique,
  path text not null check (path in ('sales', 'support', 'press')),
  -- Where it went: sales, support, security or press.
  inbox text not null,
  name text not null,
  email text not null,
  company text,
  size text,
  topic text,
  task text,
  urgency text,
  publication text,
  deadline date,
  message text not null,
  user_id uuid references users(id) on delete set null,
  status text not null default 'new' check (status in ('new', 'read', 'replied', 'closed')),
  ip inet,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists contact_messages_created_idx on contact_messages(created_at desc);
create index if not exists contact_messages_email_idx on contact_messages(lower(email), created_at desc);

create table if not exists job_applications (
  id uuid primary key,
  name text not null,
  email text not null,
  role text not null,
  link text,
  note text not null,
  -- Kept past 12 months only when the person asked.
  keep boolean not null default false,
  ip inet,
  created_at timestamptz not null default now()
);
create index if not exists job_applications_created_idx on job_applications(created_at);

create table if not exists trust_requests (
  id uuid primary key,
  email text not null,
  documents text[] not null,
  status text not null default 'new' check (status in ('new', 'sent', 'needs_nda', 'declined')),
  ip inet,
  created_at timestamptz not null default now()
);
create index if not exists trust_requests_created_idx on trust_requests(created_at desc);

create table if not exists waitlist (
  id uuid primary key,
  email text not null,
  platforms text[] not null,
  how text,
  early boolean not null default false,
  ip inet,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists waitlist_email_idx on waitlist(lower(email));

create table if not exists docs_feedback (
  id bigint generated always as identity primary key,
  page text not null,
  helpful boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists docs_feedback_page_idx on docs_feedback(page, created_at desc);
