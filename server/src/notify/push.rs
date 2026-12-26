//! Web push without a vendor SDK: the payload is encrypted for the browser
//! (RFC 8291, "aes128gcm" content coding from RFC 8188) and the request is
//! signed with the server's VAPID key (RFC 8292, an ES256 JWT). Everything
//! uses aws-lc-rs, already in the build.
//!
//! The browser's endpoint comes from the person, so only the push services
//! of the major browsers are accepted, over HTTPS, through the public-only
//! client.

use std::sync::OnceLock;

use anyhow::{Context, Result, anyhow};
use aws_lc_rs::{
    aead::{AES_128_GCM, Aad, LessSafeKey, Nonce, UnboundKey},
    agreement::{self, ECDH_P256, PrivateKey, UnparsedPublicKey},
    hkdf::{HKDF_SHA256, KeyType, Salt},
    rand::{SecureRandom, SystemRandom},
    signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair},
};
use base64ct::{Base64UrlUnpadded, Encoding};
use serde_json::json;
use sqlx::PgPool;

/// Hosts of the browsers' push services. Anything else is refused.
const PUSH_HOSTS: [&str; 5] = ["fcm.googleapis.com", ".push.services.mozilla.com", ".notify.windows.com", "web.push.apple.com", ".push.apple.com"];

pub fn endpoint_ok(endpoint: &str) -> bool {
    let Ok(u) = url::Url::parse(endpoint) else { return false };
    if u.scheme() != "https" || u.port().is_some_and(|p| p != 443) {
        return false;
    }
    let host = u.host_str().unwrap_or("").to_ascii_lowercase();
    PUSH_HOSTS.iter().any(|h| if let Some(sfx) = h.strip_prefix('.') { host.ends_with(&format!(".{sfx}")) } else { host == *h })
}

struct Len(usize);
impl KeyType for Len {
    fn len(&self) -> usize {
        self.0
    }
}

fn hkdf(salt: &[u8], ikm: &[u8], info: &[u8], len: usize) -> Result<Vec<u8>> {
    let prk = Salt::new(HKDF_SHA256, salt).extract(ikm);
    let mut out = vec![0u8; len];
    prk.expand(&[info], Len(len)).map_err(|_| anyhow!("hkdf expand"))?.fill(&mut out).map_err(|_| anyhow!("hkdf fill"))?;
    Ok(out)
}

/// The record size we declare; one record holds any payload we send.
const RS: u32 = 4096;

/// Encrypts `plain` for a browser whose subscription keys are `ua_public`
/// (p256dh, 65 bytes) and `auth` (16 bytes), with the given sender key and
/// salt. Returns the whole request body.
pub fn encrypt_with(plain: &[u8], ua_public: &[u8], auth: &[u8], as_private: &PrivateKey, salt: &[u8; 16]) -> Result<Vec<u8>> {
    if plain.len() > (RS as usize) - 17 - 86 {
        anyhow::bail!("push payload too large");
    }
    let as_public = as_private.compute_public_key().map_err(|_| anyhow!("public key"))?;
    let as_public = as_public.as_ref().to_vec();
    let ecdh = agreement::agree(as_private, UnparsedPublicKey::new(&ECDH_P256, ua_public), anyhow!("the browser's key is not a P-256 point"), |s| Ok(s.to_vec()))?;
    // IKM = HKDF(auth, ecdh, "WebPush: info" 0x00 ua_public as_public, 32)
    let mut key_info = b"WebPush: info\0".to_vec();
    key_info.extend_from_slice(ua_public);
    key_info.extend_from_slice(&as_public);
    let ikm = hkdf(auth, &ecdh, &key_info, 32)?;
    let cek = hkdf(salt, &ikm, b"Content-Encoding: aes128gcm\0", 16)?;
    let nonce = hkdf(salt, &ikm, b"Content-Encoding: nonce\0", 12)?;
    let key = LessSafeKey::new(UnboundKey::new(&AES_128_GCM, &cek).map_err(|_| anyhow!("cek"))?);
    let mut data = plain.to_vec();
    // The last (only) record ends with the 0x02 delimiter.
    data.push(2);
    let n: [u8; 12] = nonce.try_into().map_err(|_| anyhow!("nonce"))?;
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(n), Aad::empty(), &mut data).map_err(|_| anyhow!("seal"))?;
    let mut body = Vec::with_capacity(16 + 4 + 1 + 65 + data.len());
    body.extend_from_slice(salt);
    body.extend_from_slice(&RS.to_be_bytes());
    body.push(as_public.len() as u8);
    body.extend_from_slice(&as_public);
    body.extend_from_slice(&data);
    Ok(body)
}

/// Encrypts with a fresh sender key and salt.
pub fn encrypt(plain: &[u8], ua_public: &[u8], auth: &[u8]) -> Result<Vec<u8>> {
    let key = PrivateKey::generate(&ECDH_P256).map_err(|_| anyhow!("key"))?;
    let mut salt = [0u8; 16];
    SystemRandom::new().fill(&mut salt).map_err(|_| anyhow!("no randomness"))?;
    encrypt_with(plain, ua_public, auth, &key, &salt)
}

// ---------------------------------------------------------------------------
// VAPID
// ---------------------------------------------------------------------------

static VAPID: OnceLock<EcdsaKeyPair> = OnceLock::new();

/// The server's VAPID key: made once, kept sealed in server_keys.
pub async fn vapid(db: &PgPool) -> Result<&'static EcdsaKeyPair> {
    if let Some(k) = VAPID.get() {
        return Ok(k);
    }
    let stored: Option<String> = sqlx::query_scalar("select value from server_keys where name = 'vapid'").fetch_optional(db).await?;
    let pkcs8 = match stored {
        Some(s) => Base64UrlUnpadded::decode_vec(&crate::tools::crypto::decrypt_token(&s)?).map_err(|_| anyhow!("stored VAPID key"))?,
        None => {
            let doc = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new()).map_err(|_| anyhow!("VAPID key"))?;
            let sealed = crate::tools::crypto::encrypt_token(&Base64UrlUnpadded::encode_string(doc.as_ref()))?;
            sqlx::query("insert into server_keys (name, value) values ('vapid', $1) on conflict (name) do nothing").bind(&sealed).execute(db).await?;
            // Another server may have won the race: use whatever is stored.
            let s: String = sqlx::query_scalar("select value from server_keys where name = 'vapid'").fetch_one(db).await?;
            Base64UrlUnpadded::decode_vec(&crate::tools::crypto::decrypt_token(&s)?).map_err(|_| anyhow!("stored VAPID key"))?
        }
    };
    let k = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &pkcs8).map_err(|e| anyhow!("VAPID key: {e}"))?;
    Ok(VAPID.get_or_init(|| k))
}

/// The public key browsers subscribe with (applicationServerKey).
pub fn public_key(k: &EcdsaKeyPair) -> String {
    Base64UrlUnpadded::encode_string(k.public_key().as_ref())
}

/// "vapid t=<jwt>, k=<key>" for one push service.
pub fn authorization(k: &EcdsaKeyPair, endpoint: &str, subject: &str, now: i64) -> Result<String> {
    let u = url::Url::parse(endpoint)?;
    let aud = u.origin().ascii_serialization();
    let head = Base64UrlUnpadded::encode_string(br#"{"typ":"JWT","alg":"ES256"}"#);
    let claims = Base64UrlUnpadded::encode_string(json!({ "aud": aud, "exp": now + 12 * 3600, "sub": subject }).to_string().as_bytes());
    let signing = format!("{head}.{claims}");
    let sig = k.sign(&SystemRandom::new(), signing.as_bytes()).map_err(|_| anyhow!("signing"))?;
    Ok(format!("vapid t={signing}.{}, k={}", Base64UrlUnpadded::encode_string(sig.as_ref()), public_key(k)))
}

/// What a push service said.
pub enum Sent {
    Ok,
    /// 404 or 410: the browser unsubscribed; forget it.
    Gone,
    Failed(String),
}

/// Sends one notification. `urgency` is "high" for questions, else "normal".
pub async fn send(db: &PgPool, endpoint: &str, p256dh: &str, auth: &str, payload: &serde_json::Value, urgency: &str, subject: &str) -> Result<Sent> {
    if !endpoint_ok(endpoint) {
        return Ok(Sent::Gone);
    }
    let ua = Base64UrlUnpadded::decode_vec(p256dh.trim_end_matches('=')).context("p256dh")?;
    let au = Base64UrlUnpadded::decode_vec(auth.trim_end_matches('=')).context("auth")?;
    let body = encrypt(payload.to_string().as_bytes(), &ua, &au)?;
    let key = vapid(db).await?;
    let res = crate::agent::net_guard::client()
        .post(endpoint)
        .header("TTL", "86400")
        .header("Urgency", urgency)
        .header("Content-Encoding", "aes128gcm")
        .header("Content-Type", "application/octet-stream")
        .header("Authorization", authorization(key, endpoint, subject, chrono::Utc::now().timestamp())?)
        .body(body)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await;
    Ok(match res {
        Ok(r) if r.status().is_success() => Sent::Ok,
        Ok(r) if r.status().as_u16() == 404 || r.status().as_u16() == 410 => Sent::Gone,
        Ok(r) => Sent::Failed(format!("push service answered {}", r.status())),
        Err(e) => Sent::Failed(e.to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey as SigKey};

    fn b64(s: &str) -> Vec<u8> {
        Base64UrlUnpadded::decode_vec(s).unwrap()
    }

    /// RFC 8291, Appendix A: the worked example, byte for byte.
    #[test]
    fn matches_the_rfc_8291_example() {
        let plain = b"When I grow up, I want to be a watermelon";
        let ua_public = b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
        let auth = b64("BTBZMqHH6r4Tts7J_aSIgg");
        let as_private = PrivateKey::from_private_key(&ECDH_P256, &b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")).unwrap();
        let salt: [u8; 16] = b64("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let body = encrypt_with(plain, &ua_public, &auth, &as_private, &salt).unwrap();
        assert_eq!(
            Base64UrlUnpadded::encode_string(&body),
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
        );
    }

    #[test]
    fn vapid_header_is_a_jwt_the_public_key_verifies() {
        let doc = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new()).unwrap();
        let k = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, doc.as_ref()).unwrap();
        let h = authorization(&k, "https://fcm.googleapis.com/fcm/send/abc", "https://app.example", 1_000).unwrap();
        let t = h.strip_prefix("vapid t=").unwrap().split(", k=").next().unwrap();
        let parts: Vec<&str> = t.split('.').collect();
        assert_eq!(parts.len(), 3);
        let claims: serde_json::Value = serde_json::from_slice(&b64(parts[1])).unwrap();
        assert_eq!(claims["aud"], "https://fcm.googleapis.com");
        assert_eq!(claims["exp"], 1_000 + 12 * 3600);
        let pk = b64(h.split(", k=").nth(1).unwrap());
        SigKey::new(&ECDSA_P256_SHA256_FIXED, &pk).verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &b64(parts[2])).unwrap();
    }

    #[test]
    fn only_browser_push_services_are_accepted() {
        assert!(endpoint_ok("https://fcm.googleapis.com/fcm/send/x"));
        assert!(endpoint_ok("https://updates.push.services.mozilla.com/wpush/v2/x"));
        assert!(endpoint_ok("https://web.push.apple.com/QAB"));
        assert!(!endpoint_ok("http://fcm.googleapis.com/x"));
        assert!(!endpoint_ok("https://evil.example/x"));
        assert!(!endpoint_ok("https://fcm.googleapis.com.evil.example/x"));
        assert!(!endpoint_ok("https://127.0.0.1/x"));
    }
}
