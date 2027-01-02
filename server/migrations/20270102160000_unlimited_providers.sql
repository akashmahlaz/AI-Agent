-- A provider can be opened to everyone without taking credits. What it costs
-- is still counted for the admin, on requests marked `counted = false`.
alter table platform_providers add column unlimited boolean not null default false;
alter table provider_requests add column counted boolean not null default true;
-- The price is what others usually ask: the provider names none itself.
alter table platform_models add column price_about boolean not null default false;
-- With that, credits are the limit again for every other provider, unless an
-- admin chose otherwise.
update platform_settings set value = jsonb_set(value, '{on}', 'true'::jsonb), updated_at = now() where key = 'credits' and updated_by is null;
