-- Custom providers (settings.html → Providers): the API they speak, the
-- header their key goes in, and a model for each effort tier.
alter table provider_profiles add column if not exists api_style text not null default 'openai' check (api_style in ('openai', 'anthropic'));
alter table provider_profiles add column if not exists auth_header text;
alter table provider_profiles add column if not exists tier_models jsonb not null default '{}'::jsonb;
