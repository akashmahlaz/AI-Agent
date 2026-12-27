-- An account the operator suspended under the acceptable use policy: it
-- can't sign in, start tasks or use API tokens until it is lifted.
alter table users add column if not exists suspended_at timestamptz;
alter table users add column if not exists suspended_reason text;
