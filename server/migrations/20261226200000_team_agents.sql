-- Real separate agents on every task (Planner, Coder, Tester, Reviewer and
-- custom ones), the questions they ask a person mid-run, what each task
-- looks like now (its state, plan, checks, review, pull request), and the
-- team pages built on that: board comments and activity, the inbox and
-- share links.

-- Which agent a run is: its role (planner, coder, tester, reviewer, custom)
-- and its key (P, C, T, R or a custom agent's letter). Null: the single
-- agent that works without a team.
alter table runs add column if not exists agent_role text;
alter table runs add column if not exists agent_key text;
create index if not exists runs_parent_run_idx on runs(parent_run_id) where parent_run_id is not null;
create index if not exists runs_workspace_created_idx on runs(workspace_id, created_at desc);

-- Which agent said a message, and in which run. A message from an agent the
-- lead handed work to (`from_child`) is shown in the thread but left out of
-- the lead's own history: the lead hears back through the hand-off result.
alter table messages add column if not exists agent_key text;
alter table messages add column if not exists run_id uuid;
alter table messages add column if not exists from_child boolean not null default false;

-- What the task looks like now.
alter table conversations add column if not exists task_state text not null default 'idle'
  check (task_state in ('idle', 'running', 'needs_you', 'ready_for_review', 'pr_open', 'merged', 'closed'));
alter table conversations add column if not exists state_changed_at timestamptz;
-- What the agents are doing now, one line, and each agent's state on it
-- ({"P":"done","C":"busy",...}).
alter table conversations add column if not exists current_step text;
alter table conversations add column if not exists team_state jsonb not null default '{}'::jsonb;
-- The Planner's plan: {steps:[{text, agent, status}], approved, approvedBy}.
alter table conversations add column if not exists plan jsonb;
-- Change totals and the biggest files ([[path, added, removed], ...]).
alter table conversations add column if not exists diff_added integer not null default 0;
alter table conversations add column if not exists diff_removed integer not null default 0;
alter table conversations add column if not exists diff_files integer not null default 0;
alter table conversations add column if not exists changed_files jsonb not null default '[]'::jsonb;
-- The Tester's last checks: {command, status, passed, failed, durationMs}.
alter table conversations add column if not exists checks jsonb;
-- The Reviewer's verdict: {verdict, summary, attention:[{title, detail, path, line}]}.
alter table conversations add column if not exists review jsonb;
-- The end-of-task summary bullets.
alter table conversations add column if not exists summary jsonb not null default '[]'::jsonb;
-- The pull request opened from the review page, and what GitHub says of it.
alter table conversations add column if not exists pr_number integer;
alter table conversations add column if not exists pr_url text;
alter table conversations add column if not exists pr_state text check (pr_state in ('open', 'draft', 'merged', 'closed'));
alter table conversations add column if not exists pr_checks jsonb;
alter table conversations add column if not exists pr_checked_at timestamptz;
alter table conversations add column if not exists merged_at timestamptz;
alter table conversations add column if not exists closed_at timestamptz;
alter table conversations add column if not exists group_id uuid references groups(id) on delete set null;
-- Who looks after the task on the board, when not its starter (reassign).
alter table conversations add column if not exists assignee_id uuid references users(id) on delete set null;
create index if not exists conversations_workspace_updated_idx on conversations(workspace_id, updated_at desc);
create index if not exists conversations_pr_watch_idx on conversations(pr_checked_at nulls first) where pr_state in ('open', 'draft');

-- A question an agent asked a person; the run waits until it is answered.
create table if not exists run_questions (
  id uuid primary key,
  run_id uuid not null references runs(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  workspace_id uuid references workspaces(id) on delete cascade,
  agent_key text,
  question text not null,
  options jsonb not null default '[]'::jsonb,
  context jsonb not null default '[]'::jsonb,
  answer text,
  answered_by uuid references users(id) on delete set null,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists run_questions_conversation_idx on run_questions(conversation_id, created_at desc);
create index if not exists run_questions_open_idx on run_questions(run_id) where answered_at is null;

-- Notes on lines of the diff, from the Reviewer or a person.
create table if not exists review_comments (
  id uuid primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  run_id uuid references runs(id) on delete set null,
  path text not null,
  side text not null default 'RIGHT' check (side in ('LEFT', 'RIGHT')),
  line integer not null check (line > 0),
  author_kind text not null check (author_kind in ('agent', 'person')),
  agent_key text,
  user_id uuid references users(id) on delete set null,
  body text not null,
  severity text not null default 'note' check (severity in ('note', 'warn', 'block')),
  state text not null default 'open' check (state in ('open', 'resolved', 'fixed', 'pending')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists review_comments_conversation_idx on review_comments(conversation_id, created_at);

-- Checks the Tester ran in the sandbox.
create table if not exists run_checks (
  id uuid primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  run_id uuid references runs(id) on delete set null,
  command text not null,
  status text not null check (status in ('passed', 'failed', 'error')),
  passed integer not null default 0,
  failed integer not null default 0,
  duration_ms bigint,
  summary text not null default '',
  output_tail text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists run_checks_conversation_idx on run_checks(conversation_id, created_at desc);

-- The board's comments (people and agents) and activity on a task.
create table if not exists task_comments (
  id uuid primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  agent_key text,
  body text not null,
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  check (user_id is not null or agent_key is not null)
);
create index if not exists task_comments_conversation_idx on task_comments(conversation_id, created_at);

create table if not exists task_activity (
  id uuid primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  actor_id uuid references users(id) on delete set null,
  kind text not null,
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists task_activity_conversation_idx on task_activity(conversation_id, created_at);

-- Everything waiting on a person.
create table if not exists inbox_items (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('agent', 'review', 'approval', 'alert', 'mention')),
  conversation_id uuid references conversations(id) on delete cascade,
  question_id uuid references run_questions(id) on delete cascade,
  agent_key text,
  from_user uuid references users(id) on delete set null,
  body text not null,
  -- The item's context and answers, in the shapes the inbox draws.
  context jsonb not null default '[]'::jsonb,
  options jsonb not null default '[]'::jsonb,
  reply_hint text,
  state text not null default 'open' check (state in ('open', 'done', 'snoozed')),
  answered_with text,
  answered_at timestamptz,
  -- An answer reaches the agent at this time, unless it is undone first.
  deliver_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  snoozed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inbox_items_user_idx on inbox_items(user_id, workspace_id, state, created_at desc);
create index if not exists inbox_items_open_count_idx on inbox_items(user_id, workspace_id) where state = 'open';
create index if not exists inbox_items_snoozed_idx on inbox_items(snoozed_until) where state = 'snoozed';
create index if not exists inbox_items_question_idx on inbox_items(question_id) where question_id is not null;

-- Links to one task for people in its workspace.
create table if not exists shares (
  id text primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  created_by uuid references users(id) on delete set null,
  include_code boolean not null default true,
  expires_at timestamptz,
  revoked_at timestamptz,
  views integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shares_conversation_idx on shares(conversation_id, created_at desc);

-- Agents: the four built-in ones (rows only once someone changes them) and
-- custom ones, per workspace. Older rows (per person, no workspace) stay.
alter table agents add column if not exists workspace_id uuid references workspaces(id) on delete cascade;
alter table agents add column if not exists key text;
alter table agents add column if not exists builtin boolean not null default false;
alter table agents add column if not exists kind text check (kind in ('review', 'code', 'test', 'plan'));
alter table agents add column if not exists colour text;
alter table agents add column if not exists when_mode text not null default 'mention' check (when_mode in ('all', 'glob', 'mention'));
alter table agents add column if not exists globs text not null default '';
alter table agents add column if not exists repos text[] not null default '{}';
-- Route: Auto, Deep, Balanced, Fast or Your provider key. Provider: the
-- connected provider it thinks with (the settings routing map), null for
-- the task's own model.
alter table agents add column if not exists route text not null default 'Auto';
alter table agents add column if not exists provider text;
alter table agents add column if not exists effort text not null default 'High' check (effort in ('Low', 'Medium', 'High'));
-- The guard: {on, num}.
alter table agents add column if not exists guard jsonb not null default '{}'::jsonb;
alter table agents add column if not exists extra text not null default '';
alter table agents add column if not exists created_by uuid references users(id) on delete set null;
create unique index if not exists agents_workspace_key_idx on agents(workspace_id, key) where workspace_id is not null;

-- How a workspace's tasks are worked: by the team, or one agent alone.
alter table workspaces add column if not exists agent_mode text not null default 'team' check (agent_mode in ('team', 'single'));
