-- What is known of the models a person's own key brings: their names and
-- prices, read from the provider once a day.
alter table provider_profiles add column if not exists model_facts jsonb not null default '{}'::jsonb;
alter table provider_profiles add column if not exists facts_at timestamptz;
