-- How agents use GitHub in a workspace (settings.html → GitHub): the
-- prefix of every task's branch, whether pull requests open as drafts,
-- whether agents stay on open pull requests, and whether a merged task's
-- branch is deleted.
alter table workspaces add column if not exists branch_prefix text not null default 'lc/';
alter table workspaces add column if not exists draft_prs boolean not null default false;
alter table workspaces add column if not exists keep_agents_on_prs boolean not null default true;
alter table workspaces add column if not exists delete_merged_branches boolean not null default true;
-- The last GitHub event a task's agents went back to work on (one per commit and kind).
alter table conversations add column if not exists pr_followup_key text;
