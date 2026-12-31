-- The shelf an admin puts a model on in people's model list. Empty: its name
-- and price decide (agent/tiers.rs).
alter table platform_models add column tier text check (tier in ('frontier', 'best', 'normal'));
