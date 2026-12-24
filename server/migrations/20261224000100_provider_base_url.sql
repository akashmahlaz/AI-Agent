-- A user's own endpoint for a provider (an OpenAI-compatible base URL).
alter table provider_profiles add column if not exists base_url text;
