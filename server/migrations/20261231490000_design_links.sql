-- A public, read-only link to one design. Whoever has it sees the design's
-- screens, never the task. Turning it off deletes the row, so an old link
-- can't come back to life.
create table if not exists design_links (
  token text primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  slug text not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (conversation_id, slug)
);
