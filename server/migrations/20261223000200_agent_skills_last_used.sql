-- The skills endpoint reads last_used_at, which an earlier migration added to
-- memories instead of agent_skills.
alter table agent_skills add column if not exists last_used_at timestamptz;
