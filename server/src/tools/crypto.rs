//! Encryption at rest for stored secrets (provider keys, tokens).
//!
//! Matches the legacy Next.js encryption format from `lib/services/auth-profiles.ts`:
//! `v1:iv_base64url:tag_base64url:ciphertext_base64url` (AES-256-GCM).
//!
//! The key is derived with SHA-256 from `LOVECODE_SECRETS_KEY`, which is for
//! stored secrets only, so what signs people in can't open them. Without it
//! the sign-in secret (`LOVECODE_JWT_SECRET`, or `AUTH_SECRET`) is used, as the
//! old Node.js service did. Values sealed before the key was set, or with the
//! one before it (`LOVECODE_SECRETS_KEY_OLD`), still open, and are sealed again
//! with the new one when the server starts ([`reseal`]).
//! Every value is encrypted with its own random 96-bit nonce.

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use anyhow::{anyhow, Context, Result};
use base64ct::{Base64Url, Base64UrlUnpadded, Encoding};
use sha2::{Digest, Sha256};

const NONCE_SIZE: usize = 12; // 96 bits for GCM
const TAG_SIZE: usize = 16; // 128-bit authentication tag

fn derive_key(secret: &str) -> [u8; 32] {
    let digest = Sha256::digest(secret.as_bytes());
    let mut key = [0u8; 32];
    key.copy_from_slice(&digest);
    key
}

/// Encrypt a secret for storage, in the format [`decrypt_token`] reads.
pub fn encrypt_token(plaintext: &str) -> Result<String> {
    encrypt_with(&keys()[0], plaintext)
}

// ---------------------------------------------------------------------------
// Envelope encryption with a workspace's own data key (customer-managed
// keys): "v2:<workspace>:<iv>:<tag>:<ciphertext>". The data key is unlocked
// by the workspace's key in AWS KMS (http::kms) and kept only in memory;
// without it a v2 value can't be read.
// ---------------------------------------------------------------------------

static DEKS: std::sync::LazyLock<dashmap::DashMap<uuid::Uuid, [u8; 32]>> = std::sync::LazyLock::new(dashmap::DashMap::new);

/// Holds a workspace's unlocked data key.
pub fn put_dek(ws: uuid::Uuid, key: [u8; 32]) {
    DEKS.insert(ws, key);
}

/// Forgets a workspace's data key (its customer key stopped answering, or
/// was disconnected).
pub fn drop_dek(ws: uuid::Uuid) {
    DEKS.remove(&ws);
}

pub fn has_dek(ws: uuid::Uuid) -> bool {
    DEKS.contains_key(&ws)
}

/// Seals with the workspace's data key when it has one, else as v1.
pub fn encrypt_for(ws: uuid::Uuid, plaintext: &str) -> Result<String> {
    let Some(key) = DEKS.get(&ws).map(|k| *k) else { return encrypt_token(plaintext) };
    let (iv, tag, sealed) = seal_raw(&key, plaintext)?;
    Ok(format!("v2:{ws}:{}:{}:{}", Base64Url::encode_string(&iv), Base64Url::encode_string(&tag), Base64Url::encode_string(&sealed)))
}

/// The workspace a v2 value is sealed for.
pub fn sealed_for(stored: &str) -> Option<uuid::Uuid> {
    stored.strip_prefix("v2:")?.split(':').next()?.parse().ok()
}

fn seal_raw(key: &[u8; 32], plaintext: &str) -> Result<([u8; NONCE_SIZE], Vec<u8>, Vec<u8>)> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| anyhow!("failed to initialize AES-256-GCM cipher"))?;
    let mut iv = [0u8; NONCE_SIZE];
    aws_lc_rs::rand::fill(&mut iv).map_err(|_| anyhow!("no randomness available for the nonce"))?;
    let nonce = Nonce::try_from(iv.as_slice()).map_err(|_| anyhow!("invalid iv length"))?;
    let mut sealed = cipher.encrypt(&nonce, plaintext.as_bytes()).map_err(|_| anyhow!("AES-GCM encryption failed"))?;
    let tag = sealed.split_off(sealed.len() - TAG_SIZE);
    Ok((iv, tag, sealed))
}

fn open_raw(key: &[u8; 32], iv: &str, tag: &str, ct: &str) -> Result<String> {
    let iv = decode_field(iv).context("invalid base64url iv")?;
    let tag = decode_field(tag).context("invalid base64url auth tag")?;
    let mut payload = decode_field(ct).context("invalid base64url ciphertext")?;
    if iv.len() != NONCE_SIZE || tag.len() != TAG_SIZE {
        anyhow::bail!("invalid sealed value");
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| anyhow!("failed to initialize AES-256-GCM cipher"))?;
    let nonce = Nonce::try_from(iv.as_slice()).map_err(|_| anyhow!("invalid iv length"))?;
    payload.extend_from_slice(&tag);
    let plain = cipher.decrypt(&nonce, payload.as_ref()).map_err(|_| anyhow!("AES-GCM decryption failed — token corrupted or wrong key"))?;
    String::from_utf8(plain).context("decrypted token is not valid UTF-8")
}

fn encrypt_with(secret: &str, plaintext: &str) -> Result<String> {
    let key = derive_key(secret);
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| anyhow!("failed to initialize AES-256-GCM cipher"))?;
    let mut iv = [0u8; NONCE_SIZE];
    aws_lc_rs::rand::fill(&mut iv).map_err(|_| anyhow!("no randomness available for the nonce"))?;
    let nonce = Nonce::try_from(iv.as_slice()).map_err(|_| anyhow!("invalid iv length"))?;
    // AES-GCM gives back ciphertext || tag; the stored format keeps them apart.
    let mut sealed = cipher
        .encrypt(&nonce, plaintext.as_bytes())
        .map_err(|_| anyhow!("AES-GCM encryption failed"))?;
    let tag = sealed.split_off(sealed.len() - TAG_SIZE);
    Ok(format!(
        "v1:{}:{}:{}",
        Base64Url::encode_string(&iv),
        Base64Url::encode_string(&tag),
        Base64Url::encode_string(&sealed)
    ))
}

/// Whether a stored value is in the encrypted format and opens with the
/// one of the server's keys. Anything else (a legacy plain value) is not.
pub fn is_encrypted(stored: &str) -> bool {
    looks_encrypted(stored) && open_any(&keys(), stored).is_ok()
}

/// Whether a stored value has the shape of an encrypted one. Plain API
/// keys never start with `v1:` followed by three base64url fields.
pub fn looks_encrypted(stored: &str) -> bool {
    let parts: Vec<&str> = stored.split(':').collect();
    parts.len() == 4
        && parts[0] == "v1"
        && parts[1..].iter().all(|p| {
            !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'=')
        })
}

/// Decrypt a token stored by the former Next.js auth-profile service.
///
/// Format: `v1:iv_base64url:tag_base64url:ciphertext_base64url`.
/// Non-v1 tokens are treated as legacy plaintext values.
pub fn decrypt_token(encrypted: &str) -> Result<String> {
    open_any(&keys(), encrypted)
}

fn decrypt_with(secret: &str, encrypted: &str) -> Result<String> {
    if let Some(rest) = encrypted.strip_prefix("v2:") {
        let parts: Vec<&str> = rest.split(':').collect();
        let ws: uuid::Uuid = parts.first().and_then(|w| w.parse().ok()).ok_or_else(|| anyhow!("invalid sealed value"))?;
        if parts.len() != 4 {
            anyhow::bail!("invalid sealed value");
        }
        let key = DEKS.get(&ws).map(|k| *k).ok_or_else(|| anyhow!("the workspace's encryption key is locked"))?;
        return open_raw(&key, parts[1], parts[2], parts[3]);
    }
    let parts: Vec<&str> = encrypted.split(':').collect();
    if parts.len() != 4 || parts[0] != "v1" {
        return Ok(encrypted.to_owned());
    }

    let iv = decode_field(parts[1]).context("invalid base64url iv")?;
    let tag = decode_field(parts[2]).context("invalid base64url auth tag")?;
    let ciphertext = decode_field(parts[3]).context("invalid base64url ciphertext")?;

    if iv.len() != NONCE_SIZE {
        anyhow::bail!(
            "invalid iv length: expected {} bytes, got {}",
            NONCE_SIZE,
            iv.len()
        );
    }
    if tag.len() != TAG_SIZE {
        anyhow::bail!(
            "invalid auth tag length: expected {} bytes, got {}",
            TAG_SIZE,
            tag.len()
        );
    }

    let key = derive_key(secret);
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| anyhow!("failed to initialize AES-256-GCM cipher"))?;
    let nonce = Nonce::try_from(iv.as_slice())
        .map_err(|_| anyhow!("invalid iv length"))?;

    // The Rust `aead` API expects ciphertext || tag as the payload.
    let mut payload = ciphertext;
    payload.extend_from_slice(&tag);

    let plaintext = cipher
        .decrypt(&nonce, payload.as_ref())
        .map_err(|_| anyhow!("AES-GCM decryption failed — token corrupted or wrong key"))?;

    String::from_utf8(plaintext).context("decrypted token is not valid UTF-8")
}

/// base64url with or without padding: this server pads, Node's
/// `toString('base64url')` does not.
fn decode_field(field: &str) -> Result<Vec<u8>, base64ct::Error> {
    Base64Url::decode_vec(field).or_else(|_| Base64UrlUnpadded::decode_vec(field))
}

/// Opens a value with the first key that fits; a wrong one never does (GCM
/// checks what it opens).
fn open_any(keys: &[String], stored: &str) -> Result<String> {
    let mut last = Err(anyhow!("no encryption key"));
    for k in keys {
        last = decrypt_with(k, stored);
        if last.is_ok() {
            break;
        }
    }
    last
}

/// The keys values may be sealed with, the one for new values first.
fn keys() -> Vec<String> {
    let own = |name| std::env::var(name).ok().map(|k| k.trim().to_owned()).filter(|k| !k.is_empty());
    let mut keys: Vec<String> = [own("LOVECODE_SECRETS_KEY"), own("LOVECODE_SECRETS_KEY_OLD")].into_iter().flatten().collect();
    keys.push(jwt_secret());
    keys
}

/// At start: refuses a weak key, and seals everything stored with an older
/// key again with the new one. Returns how many values.
pub async fn reseal(db: &sqlx::PgPool) -> Result<u64> {
    let Some(key) = std::env::var("LOVECODE_SECRETS_KEY").ok().filter(|k| !k.trim().is_empty()) else {
        tracing::warn!("LOVECODE_SECRETS_KEY is not set: stored secrets are sealed with the sign-in secret");
        return Ok(0);
    };
    if key.trim().len() < 32 {
        anyhow::bail!("LOVECODE_SECRETS_KEY is too short: use at least 32 characters, such as from `openssl rand -base64 48`");
    }
    let keys = keys();
    let mut n = 0;
    for (table, column) in sealed_columns(db).await? {
        n += reseal_column(db, &table, &column, &keys).await?;
    }
    Ok(n)
}

/// Every column that holds sealed values, by the names they are given.
async fn sealed_columns(db: &sqlx::PgPool) -> Result<Vec<(String, String)>> {
    Ok(sqlx::query_as(
        "select c.table_name::text, c.column_name::text from information_schema.columns c
           join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
          where c.table_schema = current_schema() and c.data_type = 'text' and c.column_name ~ '(ciphertext|_sealed)$' order by 1, 2",
    )
    .fetch_all(db)
    .await?)
}

async fn reseal_column(db: &sqlx::PgPool, table: &str, column: &str, keys: &[String]) -> Result<u64> {
    let rows: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(r#"select ctid::text, "{column}" from "{table}" where "{column}" like 'v1:%'"#))).fetch_all(db).await?;
    let (mut n, mut lost) = (0, 0);
    for (at, old) in rows {
        if !looks_encrypted(&old) || decrypt_with(&keys[0], &old).is_ok() {
            continue;
        }
        let Ok(plain) = open_any(&keys[1..], &old) else {
            lost += 1;
            continue;
        };
        let new = encrypt_with(&keys[0], &plain)?;
        n += sqlx::query(sqlx::AssertSqlSafe(format!(r#"update "{table}" set "{column}" = $1 where ctid = $2::tid and "{column}" = $3"#))).bind(&new).bind(&at).bind(&old).execute(db).await?.rows_affected();
    }
    if lost > 0 {
        tracing::warn!(table, column, lost, "stored secrets open with none of the keys; left as they are");
    }
    Ok(n)
}

fn jwt_secret() -> String {
    std::env::var("LOVECODE_JWT_SECRET")
        .or_else(|_| std::env::var("AUTH_SECRET"))
        .unwrap_or_else(|_| "lovecode-development-secret".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_v1_token_is_plaintext() {
        let legacy = "plaintext-token-abc123";
        assert_eq!(legacy, decrypt_token(legacy).unwrap());
        assert!(!looks_encrypted(legacy));
        assert!(!looks_encrypted("sk-proj-abc:def"));
    }

    #[test]
    fn encrypt_round_trips_and_hides_the_value() {
        let secret = "test-secret";
        let key = "sk-live-0123456789abcdef";
        let sealed = encrypt_with(secret, key).unwrap();
        assert!(looks_encrypted(&sealed));
        assert!(!sealed.contains(key));
        assert_eq!(decrypt_with(secret, &sealed).unwrap(), key);
        // A fresh nonce each time, so the same key never looks the same twice.
        assert_ne!(encrypt_with(secret, key).unwrap(), sealed);
    }

    #[test]
    fn wrong_secret_or_tampering_fails() {
        let sealed = encrypt_with("one", "value").unwrap();
        assert!(decrypt_with("two", &sealed).is_err());
        let mut parts: Vec<String> = sealed.split(':').map(str::to_owned).collect();
        let last = parts[3].pop().unwrap();
        parts[3].push(if last == 'A' { 'B' } else { 'A' });
        assert!(decrypt_with("one", &parts.join(":")).is_err());
    }

    #[test]
    fn a_new_key_still_opens_what_the_old_ones_sealed() {
        let keys = ["new-key".to_owned(), "key-before".to_owned(), "sign-in".to_owned()];
        for k in &keys {
            assert_eq!(open_any(&keys, &encrypt_with(k, "value").unwrap()).unwrap(), "value");
        }
        assert!(open_any(&keys, &encrypt_with("someone-else", "value").unwrap()).is_err());
        assert!(open_any(&keys[..1], &encrypt_with("sign-in", "value").unwrap()).is_err());
    }

    #[tokio::test]
    async fn stored_values_move_to_the_new_key() {
        let Some(st) = crate::http::test_state().await else { return };
        let all = sealed_columns(&st.db).await.unwrap();
        for c in [("project_secrets", "ciphertext"), ("secrets", "ciphertext"), ("provider_profiles", "api_key_ciphertext"), ("workspace_integrations", "token_ciphertext"), ("company_provider_keys", "secret_sealed")] {
            assert!(all.contains(&(c.0.to_owned(), c.1.to_owned())), "{c:?}");
        }
        let table = format!("reseal_{}", uuid::Uuid::now_v7().simple());
        let sql = |q: String| sqlx::AssertSqlSafe(q);
        sqlx::query(sql(format!("create table {table} (id int, v_sealed text)"))).execute(&st.db).await.unwrap();
        let keys = ["new-key".to_owned(), "sign-in".to_owned()];
        let own = "v2:left:as:it:is".to_owned();
        let stored = [encrypt_with("sign-in", "a").unwrap(), encrypt_with("new-key", "b").unwrap(), encrypt_with("lost", "c").unwrap(), own];
        for (i, v) in stored.iter().enumerate() {
            sqlx::query(sql(format!("insert into {table} values ($1, $2)"))).bind(i as i32).bind(v).execute(&st.db).await.unwrap();
        }
        assert_eq!(reseal_column(&st.db, &table, "v_sealed", &keys).await.unwrap(), 1);
        assert_eq!(reseal_column(&st.db, &table, "v_sealed", &keys).await.unwrap(), 0, "once is enough");
        let now: Vec<String> = sqlx::query_scalar(sql(format!("select v_sealed from {table} order by id"))).fetch_all(&st.db).await.unwrap();
        sqlx::query(sql(format!("drop table {table}"))).execute(&st.db).await.unwrap();
        assert_eq!(decrypt_with("new-key", &now[0]).unwrap(), "a");
        assert_eq!(now[1..], stored[1..]);
    }

    #[test]
    fn reads_the_legacy_node_layout() {
        // The Node service wrote iv, tag and ciphertext as separate fields;
        // the same layout comes out of encrypt_with.
        let sealed = encrypt_with("s", "").unwrap();
        let parts: Vec<&str> = sealed.split(':').collect();
        assert_eq!(Base64Url::decode_vec(parts[1]).unwrap().len(), NONCE_SIZE);
        assert_eq!(Base64Url::decode_vec(parts[2]).unwrap().len(), TAG_SIZE);
        assert_eq!(decrypt_with("s", &sealed).unwrap(), "");
        // Node writes the same fields without padding.
        let unpadded: Vec<String> = parts.iter().map(|p| p.trim_end_matches('=').to_owned()).collect();
        assert_eq!(decrypt_with("s", &unpadded.join(":")).unwrap(), "");
    }
}
