-- Company sign-in started from an invite link: where it comes back to.
alter table sso_states add column if not exists invite text;
