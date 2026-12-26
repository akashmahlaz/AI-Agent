-- Phone notifications held during someone's quiet hours, sent as one
-- summary when they end (settings.html → Notifications).
create table if not exists held_pushes (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  event text not null,
  title text not null,
  created_at timestamptz not null default now()
);
create index if not exists held_pushes_user_idx on held_pushes(user_id, created_at);
