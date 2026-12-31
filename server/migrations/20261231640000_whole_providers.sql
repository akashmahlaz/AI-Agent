-- A platform provider brings every model it has, by itself: names, sizes and
-- prices come from its own list, or from a public one. An admin only adds the
-- provider and its key.

alter table platform_providers
    -- When its list was last asked for, and what went wrong if it did.
    add column synced_at timestamptz,
    add column sync_error text;

alter table platform_models
    -- Null: nobody says what it costs. Its tokens are still counted.
    alter column price_in drop not null,
    alter column price_out drop not null,
    -- What writing to the prompt cache costs, where that is a price of its own.
    add column price_write bigint check (price_write >= 0),
    -- Put in by an admin: it stays when the provider's list doesn't name it.
    add column by_hand boolean not null default false,
    -- An admin typed the prices: the provider's don't replace them.
    add column own_price boolean not null default false,
    -- The provider still names it.
    add column listed boolean not null default true;

update platform_models set by_hand = true;

create index platform_models_provider_idx on platform_models (provider_id, model);

-- The plan a request was made on, so use on Free and on a paid plan can be
-- told apart later, also after someone upgrades.
alter table provider_requests add column plan text;
update provider_requests p set plan = w.plan from workspaces w where w.id = p.workspace_id and p.provider = 'lovecode';
