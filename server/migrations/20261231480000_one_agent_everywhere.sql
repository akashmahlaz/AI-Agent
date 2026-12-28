-- One agent works every task. What named its four old parts is folded into
-- it; the workspace's own agents stay.

-- An automation does the work or only plans it.
alter table automations drop constraint if exists automations_agents_check;
update automations set agents = case when agents = 'P' then 'plan' else 'work' end where agents not in ('work', 'plan');
alter table automations alter column agents set default 'work';
alter table automations add constraint automations_agents_check check (agents in ('work', 'plan'));

-- Every skill is for the agent; a skill tagged for one old part reached nobody.
update agent_skills set agents = '{}' where cardinality(agents) > 0;
