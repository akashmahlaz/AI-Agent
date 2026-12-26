-- Notices (emails.html, mobile.html): the emails and phone notifications
-- that real events send, the one-click links inside them, and the web push
-- subscriptions of each person's browsers.

-- A notice's one-click unsubscribe link, sent as List-Unsubscribe.
alter table sent_emails add column if not exists list_unsubscribe text;

-- Notices waiting to go out: "ready for review" at once, "an agent needs
-- you" after a short wait, so a person watching the task isn't emailed.
create table if not exists notify_queue (
  id uuid primary key,
  kind text not null check (kind in ('review', 'ask')),
  user_id uuid not null references users(id) on delete cascade,
  workspace_id uuid references workspaces(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete cascade,
  -- The question for "ask"; the conversation again for "review".
  ref_id uuid not null,
  send_after timestamptz not null,
  sent_at timestamptz,
  outcome text,
  created_at timestamptz not null default now(),
  unique (kind, ref_id)
);
create index if not exists notify_queue_due_idx on notify_queue(send_after) where sent_at is null;

-- Answer links are good once.
create table if not exists email_links_used (
  token_hash text primary key,
  used_at timestamptz not null default now()
);

-- The Monday summary went out for this workspace and week.
create table if not exists weekly_sent (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  week date not null,
  sent_to integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (workspace_id, week)
);

-- A group's budget alert went out at this threshold this month.
create table if not exists budget_alerts_sent (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  group_id uuid not null references groups(id) on delete cascade,
  month date not null,
  threshold integer not null check (threshold in (80, 100)),
  created_at timestamptz not null default now(),
  primary key (workspace_id, group_id, month, threshold)
);

-- Keys the server makes for itself once (the web push VAPID key), sealed.
create table if not exists server_keys (
  name text primary key,
  value text not null,
  created_at timestamptz not null default now()
);

-- Each browser that turned on phone and desktop notifications.
create table if not exists push_subscriptions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  label text not null default '',
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  failures integer not null default 0
);
create index if not exists push_subscriptions_user_idx on push_subscriptions(user_id);
