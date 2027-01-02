-- The console counts what everyone used over the last days.
create index if not exists provider_requests_at_idx on provider_requests (created_at);
