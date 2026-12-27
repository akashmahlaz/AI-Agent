-- Time a run spent paused waiting for a person's answer: not active time,
-- so it counts neither toward workspace hours nor a run's 6-hour limit.
alter table runs add column if not exists paused_ms bigint not null default 0;
