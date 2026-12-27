-- The shared thread's room: who may steer without asking the owner, what
-- each agent step said and which people's words it acted on (for "why"
-- on every line), and suggestions that wait for the owner.
alter table thread_members add column if not exists steers boolean not null default false;
alter table thread_steps add column if not exists note text;
alter table thread_steps add column if not exists asked jsonb not null default '[]'::jsonb;
create index if not exists thread_events_suggestions_idx on thread_events(conversation_id, seq) where kind = 'suggestion';
