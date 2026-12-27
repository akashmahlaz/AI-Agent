-- Settings → Usage: email at 80% and 100% of the workspace's included hours.
alter table billing_settings add column if not exists pool_alerts boolean not null default true;
