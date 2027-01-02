-- A person links as many GitHub accounts as they like: one row each. `person`
-- is the GitHub user who linked it (GitHub's own id); rows with the same one
-- share a token, which GitHub replaces for all of them at once.
alter table oauth_accounts add column if not exists person text;
