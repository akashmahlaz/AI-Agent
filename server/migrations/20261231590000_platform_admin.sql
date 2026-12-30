-- The people who run lovecode, the models they offer, coupons and payments.

-- 'admin' runs the whole platform (the /console pages). Being an owner or
-- admin of a workspace is a different thing (workspace_members.role).
alter table users add column role text not null default 'user' check (role in ('user', 'admin'));
-- The lovecode model they think with by default (their own keys' default is
-- in provider_profiles).
alter table users add column default_model text;

-- lovecode's own models: a provider connection with its models, set up by a
-- platform admin and offered to everyone their plan allows.
create table platform_providers (
    id uuid primary key,
    name text not null,
    base_url text not null,
    api_style text not null default 'openai' check (api_style in ('openai', 'responses', 'anthropic')),
    auth_header text,
    api_key_ciphertext text,
    enabled boolean not null default true,
    created_by uuid references users(id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table platform_models (
    id uuid primary key,
    provider_id uuid not null references platform_providers(id) on delete cascade,
    -- What people pick: lovecode/<slug>. Tasks keep it, so it never changes.
    slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9._-]{0,60}$'),
    -- What the provider calls it.
    model text not null,
    name text not null,
    description text not null default '',
    min_plan text not null default 'free' check (min_plan in ('free', 'pro', 'team')),
    -- Dollars per million tokens, in millionths of a dollar.
    price_in bigint not null check (price_in >= 0),
    price_out bigint not null check (price_out >= 0),
    price_cached bigint check (price_cached >= 0),
    context_tokens integer check (context_tokens >= 8000),
    enabled boolean not null default true,
    is_default boolean not null default false,
    sort integer not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create unique index platform_models_one_default on platform_models (is_default) where is_default;

create table platform_settings (
    key text primary key,
    value jsonb not null,
    updated_by uuid references users(id) on delete set null,
    updated_at timestamptz not null default now()
);

create index provider_requests_ours_idx on provider_requests (workspace_id, created_at) where provider = 'lovecode';

-- When a paid or gifted plan ends unless it is renewed. Null: no end.
alter table workspaces add column plan_until timestamptz;

create table coupons (
    id uuid primary key,
    code text not null unique check (code = upper(code)),
    -- free: the plan costs nothing. percent: that much off the price.
    kind text not null check (kind in ('free', 'percent')),
    percent integer check (percent between 1 and 99),
    -- How long it lasts, in months. Null: for good.
    months integer check (months between 1 and 60),
    -- Null: either plan.
    plan text check (plan in ('pro', 'team')),
    max_uses integer check (max_uses > 0),
    -- Most seats a free team coupon covers.
    max_seats integer not null default 5 check (max_seats between 1 and 1000),
    expires_at timestamptz,
    active boolean not null default true,
    note text not null default '',
    created_by uuid references users(id) on delete set null,
    created_at timestamptz not null default now(),
    check ((kind = 'percent') = (percent is not null))
);

-- The plans made at PayPal, one per price.
create table paypal_plans (
    key text primary key,
    plan_id text not null,
    created_at timestamptz not null default now()
);

create table plan_subscriptions (
    id uuid primary key,
    workspace_id uuid not null references workspaces(id) on delete cascade,
    user_id uuid references users(id) on delete set null,
    provider_id text unique,
    env text not null,
    plan text not null check (plan in ('pro', 'team')),
    period text not null check (period in ('monthly', 'yearly')),
    seats integer not null default 1 check (seats > 0),
    -- The regular price of one seat for one period, and with the coupon.
    unit_cents integer not null,
    coupon_cents integer,
    coupon_id uuid references coupons(id) on delete set null,
    status text not null default 'pending' check (status in ('pending', 'active', 'suspended', 'cancelled', 'expired')),
    paid_until timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index plan_subscriptions_ws_idx on plan_subscriptions (workspace_id, created_at desc);

create table coupon_uses (
    coupon_id uuid not null references coupons(id) on delete cascade,
    user_id uuid not null references users(id) on delete cascade,
    workspace_id uuid references workspaces(id) on delete set null,
    -- Held while the person is at PayPal; free again if they don't finish.
    held_until timestamptz,
    created_at timestamptz not null default now(),
    primary key (coupon_id, user_id)
);

create table payments (
    id uuid primary key,
    workspace_id uuid references workspaces(id) on delete set null,
    subscription_id uuid references plan_subscriptions(id) on delete set null,
    invoice_id uuid references invoices(id) on delete set null,
    provider_id text not null unique,
    amount_cents bigint not null,
    currency text not null,
    status text not null,
    paid_at timestamptz not null,
    created_at timestamptz not null default now()
);
create index payments_ws_idx on payments (workspace_id, paid_at desc);
alter table invoices add column order_id text;
