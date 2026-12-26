-- Support (support.html → /admin/support): tickets with a case file taken
-- from a real task (secrets sealed), the conversation with support both in
-- the app and by email, and a small staff view to answer them.
create sequence if not exists support_ticket_number start 2001;

create table if not exists support_tickets (
  id uuid primary key,
  number integer not null unique default nextval('support_ticket_number'),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  opened_by uuid references users(id) on delete set null,
  sev integer not null check (sev between 1 and 4),
  subject text not null,
  body text not null default '',
  repo text,
  conversation_id uuid references conversations(id) on delete set null,
  -- The case file as it was when the ticket was sent.
  case_file jsonb not null default '[]'::jsonb,
  status text not null default 'waiting_us' check (status in ('waiting_us', 'waiting_you', 'solved')),
  first_reply_due timestamptz not null,
  first_reply_at timestamptz,
  -- A token in reply links and the reply address, so replies find the ticket.
  reply_token text not null unique,
  solved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists support_tickets_ws_idx on support_tickets(workspace_id, updated_at desc);
create index if not exists support_tickets_open_idx on support_tickets(status, first_reply_due) where status <> 'solved';

create table if not exists support_messages (
  id uuid primary key,
  ticket_id uuid not null references support_tickets(id) on delete cascade,
  author_id uuid references users(id) on delete set null,
  author_name text not null,
  -- customer, support or system.
  kind text not null check (kind in ('customer', 'support', 'system')),
  body text not null,
  attachment jsonb,
  via text not null default 'app' check (via in ('app', 'email')),
  created_at timestamptz not null default now()
);
create index if not exists support_messages_ticket_idx on support_messages(ticket_id, created_at);
