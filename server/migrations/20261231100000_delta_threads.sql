-- Shared threads (Delta-style): teammates join a task's thread, write
-- drafts, steer the agent between its steps, comment on lines of code and
-- on words in the transcript, give a verdict, and undo one agent step.

-- Who may join without an invite, and whose messages steer the agent.
alter table conversations add column if not exists thread_access text not null default 'invited';
alter table conversations add column if not exists thread_steer text not null default 'owner';
do $$ begin
  alter table conversations add constraint conversations_thread_access_check check (thread_access in ('invited', 'workspace'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table conversations add constraint conversations_thread_steer_check check (thread_steer in ('owner', 'editors'));
exception when duplicate_object then null; end $$;

-- People in a thread besides its owner (the task's starter).
create table if not exists thread_members (
  conversation_id uuid not null references conversations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  -- editor: steers, edits files, comments. viewer: reads and comments.
  role text not null check (role in ('editor', 'viewer')),
  added_by uuid references users(id) on delete set null,
  verdict text check (verdict in ('approve', 'changes')),
  verdict_at timestamptz,
  last_seen_at timestamptz,
  -- Where they are looking (a file and line), for Follow.
  focus jsonb,
  created_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists thread_members_user_idx on thread_members(user_id);

-- The thread's log of what people did, in order (seq), for late joiners'
-- replay. Messages to the agent wait here (pending) until a run reads them
-- at the end of a step.
create table if not exists thread_events (
  seq bigserial primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  kind text not null,
  user_id uuid references users(id) on delete set null,
  agent_key text,
  body jsonb not null default '{}'::jsonb,
  pending boolean not null default false,
  handed_run_id uuid,
  handed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists thread_events_conv_seq_idx on thread_events(conversation_id, seq);
create index if not exists thread_events_pending_idx on thread_events(conversation_id, seq) where pending;

-- One unsent draft per person, visible to everyone in the thread.
create table if not exists thread_drafts (
  conversation_id uuid not null references conversations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  body text not null,
  updated_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

-- Comments anchored to a line of a file (kept by the text around it, so
-- they follow the line as code moves) or to words in a message (the quote
-- with its prefix and suffix). Replies point at their root.
create table if not exists thread_comments (
  id uuid primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  parent_id uuid references thread_comments(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  agent_key text,
  target text not null check (target in ('file', 'message')),
  path text,
  line integer,
  anchor jsonb,
  message_id uuid,
  quote text,
  body text not null,
  state text not null default 'open' check (state in ('open', 'resolved')),
  handed_run_id uuid,
  handed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists thread_comments_conv_idx on thread_comments(conversation_id, created_at);
create index if not exists thread_comments_unread_idx on thread_comments(conversation_id) where handed_run_id is null;

-- The worktree after each agent step that changed files (a git tree id,
-- written with a side index so the task's own index is untouched), so one
-- step can be undone and later edits kept.
create table if not exists thread_steps (
  id uuid primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  run_id uuid not null,
  agent_key text,
  step integer not null,
  prev_tree text not null,
  tree text not null,
  files jsonb not null default '[]'::jsonb,
  undone_at timestamptz,
  undone_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists thread_steps_conv_idx on thread_steps(conversation_id, created_at);
