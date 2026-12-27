//! Encryption at rest for stored secrets (provider keys, tokens).
//!
//! Matches the legacy Next.js encryption format from `lib/services/auth-profiles.ts`:
//! `v1:iv_base64url:tag_base64url:ciphertext_base64url` (AES-256-GCM).
//!
//! The encryption key is derived with SHA-256 from `OPERON_JWT_SECRET`
//! (or `AUTH_SECRET` fallback), matching the old Node.js implementation.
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
    encrypt_with(&jwt_secret(), plaintext)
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
/// server's key. Anything else (a legacy plain value) is not.
pub fn is_encrypted(stored: &str) -> bool {
    looks_encrypted(stored) && decrypt_with(&jwt_secret(), stored).is_ok()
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
    decrypt_with(&jwt_secret(), encrypted)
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

fn jwt_secret() -> String {
    std::env::var("OPERON_JWT_SECRET")
        .or_else(|_| std::env::var("AUTH_SECRET"))
        .unwrap_or_else(|_| "operon-development-secret".to_owned())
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
