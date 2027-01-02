-- The quick, cheap shelf of the model list is called Fast now (agent/tiers.rs);
-- an admin's old "normal" choices go there too.
alter table platform_models drop constraint if exists platform_models_tier_check;
update platform_models set tier = 'fast' where tier = 'normal';
alter table platform_models add constraint platform_models_tier_check check (tier in ('frontier', 'best', 'fast'));
