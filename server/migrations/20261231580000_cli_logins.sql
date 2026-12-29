-- `love login`: a yes given in the browser, waiting for the terminal that
-- asked for it. Only a hash of the code is kept, and it is good once, for ten
-- minutes, to whoever knows the verifier behind the challenge (PKCE).
create table if not exists cli_logins (
  code_hash text primary key,
  challenge text not null,
  user_id uuid not null references users(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  expires_at timestamptz not null default now() + interval '10 minutes'
);
