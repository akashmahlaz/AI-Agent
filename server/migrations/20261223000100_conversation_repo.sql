-- The GitHub repository (owner/name) a coding conversation works on.
alter table conversations add column if not exists repo text;
