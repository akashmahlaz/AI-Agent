-- Passkeys and security keys (WebAuthn). The public key is the DER
-- SubjectPublicKeyInfo the browser gives; algorithm is its COSE number.
create table if not exists passkeys (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  credential_id bytea not null unique,
  public_key bytea not null,
  algorithm int not null,
  sign_count bigint not null default 0,
  name text not null,
  transports text[] not null default '{}',
  backed_up boolean not null default false,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists passkeys_user_idx on passkeys(user_id, created_at);

-- One-use challenges, five minutes each.
create table if not exists webauthn_challenges (
  challenge bytea primary key,
  user_id uuid references users(id) on delete cascade,
  kind text not null check (kind in ('register', 'sign_in')),
  expires_at timestamptz not null
);
create index if not exists webauthn_challenges_expires_idx on webauthn_challenges(expires_at);
