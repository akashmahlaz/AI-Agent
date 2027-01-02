-- Credits replace workspace hours. One credit is one cent of what the model's
-- provider charges. A plan brings some each month; packs are bought or given
-- on top and are used after the plan's own (http/credits.rs).

-- When the workspace's plan began: its months are counted from that day.
alter table workspaces add column plan_since timestamptz;
update workspaces set plan_since = date_trunc('month', now()) where plan in ('pro', 'team', 'enterprise') or enterprise_id is not null;
update workspaces w set plan_since = s.created_at
  from (select distinct on (workspace_id) workspace_id, created_at from plan_subscriptions where status in ('active', 'suspended') order by workspace_id, created_at desc) s
 where s.workspace_id = w.id and w.plan in ('pro', 'team');

-- How much of a request's cost was paid from packs and not by the plan.
alter table provider_requests add column pack_micros bigint not null default 0;

create table credit_packs (
    id uuid primary key,
    workspace_id uuid not null references workspaces(id) on delete cascade,
    user_id uuid references users(id) on delete set null,
    -- carried: what was left of a plan when the workspace changed to another.
    kind text not null check (kind in ('bought', 'gift', 'carried')),
    status text not null default 'open' check (status in ('pending', 'open', 'refunded')),
    micros bigint not null check (micros > 0),
    left_micros bigint not null check (left_micros >= 0),
    price_cents integer not null default 0,
    order_id text unique,
    note text not null default '',
    expires_at timestamptz not null,
    created_at timestamptz not null default now(),
    check (left_micros <= micros)
);
create index credit_packs_ws_idx on credit_packs (workspace_id, expires_at);
alter table payments add column pack_id uuid references credit_packs(id) on delete set null;

-- Group budgets in credits. A seat's 250 hours are 2,500 credits now. The old
-- columns stay for the server that is still running while this one starts.
alter table group_budgets add column credits integer not null default 500 check (credits >= 0);
update group_budgets set credits = hours * 10;
alter table group_budgets alter column hours drop not null;
alter table budget_grants add column credits integer not null default 500 check (credits >= 0);
update budget_grants set credits = hours * 10;
alter table budget_grants alter column hours drop not null;

-- The Starter plan.
alter table coupons drop constraint coupons_plan_check;
alter table coupons add constraint coupons_plan_check check (plan in ('starter', 'pro', 'team'));
alter table plan_subscriptions drop constraint plan_subscriptions_plan_check;
alter table plan_subscriptions add constraint plan_subscriptions_plan_check check (plan in ('starter', 'pro', 'team'));
