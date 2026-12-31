-- The same model from several providers is one model to people, and each
-- provider a way to it.

-- An admin wants this way tried first; else the cheapest is.
alter table platform_models add column preferred boolean not null default false;

-- Which way a request really went, so each provider's cost can be told.
-- No reference: the record outlives the model.
alter table provider_requests add column platform_model uuid;
create index provider_requests_platform_model_idx on provider_requests (platform_model, created_at) where platform_model is not null;
