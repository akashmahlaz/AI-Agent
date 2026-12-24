-- The branch a coding conversation starts from, and the branch its work is
-- pushed to (null: the agent names one, operon/<chat id>).
alter table conversations add column if not exists branch text;
alter table conversations add column if not exists work_branch text;
