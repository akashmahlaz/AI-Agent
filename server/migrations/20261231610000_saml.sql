-- SAML 2.0 next to OpenID Connect. A SAML connection keeps the identity
-- provider's metadata (its sign-in address and signing certificates), read
-- again every day when it came from an address. `issuer` is its entity id.
alter table sso_connections drop constraint if exists sso_connections_protocol_check;
alter table sso_connections add constraint sso_connections_protocol_check check (protocol in ('oidc', 'saml'));
alter table sso_connections add column if not exists metadata text;
alter table sso_connections add column if not exists metadata_url text;
alter table sso_connections add column if not exists metadata_read_at timestamptz;
alter table sso_connections drop constraint if exists sso_connections_saml_check;
alter table sso_connections add constraint sso_connections_saml_check check (protocol <> 'saml' or metadata is not null);
