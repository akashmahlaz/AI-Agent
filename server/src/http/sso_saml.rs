//! SAML 2.0 sign-in: the other half of sso.rs, for identity providers that
//! speak it. We are the service provider.
//!
//! - `GET /sso/{slug}/saml/metadata`: what to give the identity provider;
//! - sign-in starts like OpenID Connect's (sso.rs) and goes to the provider
//!   with an AuthnRequest (HTTP-Redirect);
//! - `POST /sso/{slug}/saml/acs`: the signed answer comes back (HTTP-POST).
//!
//! `samael` checks the answer: the XML signature with the certificates of the
//! saved metadata, the audience, the times, and that it answers our request.
//! Each request is good for one answer, once, for ten minutes: the state it
//! travels with is deleted as it is read, so a copied answer opens nothing.
//! Sign-in that starts at the provider (no request of ours) is refused.

use std::time::Duration;

use axum::{
    Form,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Redirect, Response},
};
use samael::{prelude::*, service_provider::ExpectedRequest};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use uuid::Uuid;

use super::{
    error::{AppError, AppResult},
    sso::{self, Conn, said},
};
use crate::state::AppState;

/// Metadata is a few kilobytes; a federation's whole list is not for us.
const MOST_METADATA: usize = 1024 * 1024;

/// Our name at the identity provider, and where it sends people back.
pub fn entity_id(state: &AppState, slug: &str) -> String {
    format!("{}/sso/{slug}", state.config.oauth_redirect_base.trim_end_matches('/'))
}

pub fn acs_url(state: &AppState, slug: &str) -> String {
    format!("{}/saml/acs", entity_id(state, slug))
}

fn provider(state: &AppState, slug: &str, metadata: &str) -> Result<ServiceProvider, String> {
    let idp = EntityDescriptor::from_xml(metadata).map_err(|e| format!("That isn't SAML metadata we can read: {e}"))?;
    ServiceProvider::builder(entity_id(state, slug), acs_url(state, slug)).build_with_idp(idp).map_err(|e| format!("The metadata can't be used: {e}"))
}

/// What a saved metadata document says.
pub struct Read {
    pub issuer: String,
    pub sign_in: String,
    /// When the last of its signing certificates ends.
    pub until: Option<String>,
}

pub fn read(state: &AppState, slug: &str, metadata: &str) -> AppResult<Read> {
    let bad = |why: String| said(StatusCode::BAD_REQUEST, "metadata", why);
    let sp = provider(state, slug, metadata).map_err(bad)?;
    let sign_in = sp.idp_sso_url(Binding::HttpRedirect).filter(|u| sso::secure(u)).ok_or_else(|| bad("The metadata has no https sign-in address for HTTP-Redirect.".into()))?.to_owned();
    let certs = sp.idp_signing_certs().map_err(|e| bad(format!("The metadata has no signing certificate we can use: {e}")))?;
    Ok(Read { issuer: sp.idp_entity_id().to_owned(), sign_in, until: certs.iter().map(|c| c.not_after()).max().map(|t| t.to_string()) })
}

/// Reads metadata from the provider's address: public hosts only.
pub async fn fetch(url: &str) -> AppResult<String> {
    let bad = |why: &str| said(StatusCode::BAD_REQUEST, "metadata", why.to_owned());
    if !sso::secure(url) {
        return Err(bad("The metadata URL must begin with https://"));
    }
    #[cfg(test)]
    let client = &*super::auth::OAUTH_HTTP;
    #[cfg(not(test))]
    let client = {
        crate::agent::net_guard::check_url(url).map_err(|_| bad("That address can't be reached from here: private and local addresses are refused."))?;
        crate::agent::net_guard::client()
    };
    let r = client.get(url).timeout(Duration::from_secs(20)).send().await.and_then(|r| r.error_for_status()).map_err(|_| bad("We couldn't read the metadata from that address."))?;
    let mut body = Vec::new();
    let mut r = r;
    while let Some(part) = r.chunk().await.map_err(|_| bad("We couldn't read the metadata from that address."))? {
        body.extend_from_slice(&part);
        if body.len() > MOST_METADATA {
            return Err(bad("That document is too large to be one provider's metadata."));
        }
    }
    String::from_utf8(body).map_err(|_| bad("The metadata isn't text."))
}

/// The provider's sign-in address with a fresh request, and the request's id.
pub fn request(state: &AppState, c: &Conn, relay: &str) -> AppResult<(String, String)> {
    let internal = |e: String| AppError::Internal(format!("the saved SAML metadata can't be used: {e}"));
    let sp = provider(state, &c.slug, c.metadata.as_deref().unwrap_or_default()).map_err(internal)?;
    let to = sp.idp_sso_url(Binding::HttpRedirect).ok_or_else(|| internal("no sign-in address".into()))?;
    let req = sp.make_authn_request(to).map_err(|e| internal(e.to_string()))?;
    let url = sp.redirect_authn_request(&req, relay).map_err(|e| internal(e.to_string()))?;
    Ok((url, req.id))
}

/// GET /sso/{slug}/saml/metadata
pub async fn metadata(State(state): State<AppState>, Path(slug): Path<String>) -> AppResult<Response> {
    let there: bool = sqlx::query_scalar("select exists (select 1 from workspaces where slug = $1 and kind = 'team')").bind(&slug).fetch_one(&state.db).await?;
    if !there {
        return Err(AppError::NotFound("no such workspace".into()));
    }
    let bad = |e: String| AppError::Internal(e);
    let xml = ServiceProviderBuilder::new(entity_id(&state, &slug), acs_url(&state, &slug)).build_config().map_err(|e| bad(e.to_string()))?.metadata().map_err(|e| bad(e.to_string()))?.to_xml_document().map_err(|e| bad(e.to_string()))?;
    Ok(([(header::CONTENT_TYPE, "application/samlmetadata+xml")], xml).into_response())
}

#[derive(Deserialize)]
pub struct Answer {
    #[serde(rename = "SAMLResponse")]
    response: String,
    #[serde(rename = "RelayState")]
    relay: Option<String>,
}

/// POST /sso/{slug}/saml/acs
pub async fn acs(State(state): State<AppState>, headers: HeaderMap, Path(slug): Path<String>, Form(a): Form<Answer>) -> AppResult<Redirect> {
    let login = |why: &str| Redirect::to(&format!("{}/login?sso={why}", state.config.web_origin.trim_end_matches('/')));
    let Some(trip) = sso::take_state(&state, a.relay.as_deref(), &slug, "saml").await? else { return Ok(login("expired")) };
    let c = &trip.conn;
    let ended = match claims(&state, c, &a.response, &trip.verifier) {
        Ok((claims, email, name)) => sso::admit(&state, &headers, c, claims, email, name, trip.test_by).await?,
        Err(why) => Err(why),
    };
    // 303: what follows a form is a page, never the form again.
    sso::land(&state, trip, ended).await
}

type Claims = (Value, Option<String>, Option<String>);

/// Checks the answer, and gives what it says about the person.
fn claims(state: &AppState, c: &Conn, response: &str, request_id: &str) -> Result<Claims, String> {
    let sp = provider(state, &c.slug, c.metadata.as_deref().unwrap_or_default())?;
    let v = sp.parse_post_response(response, ExpectedRequest::One(request_id)).map_err(|e| format!("The provider's answer didn't pass our checks: {e}"))?;
    let mut all = Map::new();
    if let Some(n) = v.subject_name_id() {
        all.insert("NameID".into(), json!(n));
    }
    for a in v.attributes() {
        let mut values: Vec<&str> = v.attribute_values(&a.name).collect();
        let value = if values.len() == 1 { json!(values.remove(0)) } else { json!(values) };
        all.insert(a.name.clone(), value);
    }
    Ok(person(Value::Object(all), &c.mapping))
}

/// Email and name, by the mapping first and then by the names Okta, Entra
/// and Google use.
fn person(claims: Value, mapping: &Value) -> Claims {
    const URI: &str = "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/";
    // Attribute names can hold dots, so they are looked up whole.
    let text = |k: &str| match &claims[k] {
        Value::String(s) => Some(s.trim().to_owned()),
        Value::Array(a) => a.first().and_then(Value::as_str).map(|s| s.trim().to_owned()),
        _ => None,
    }
    .filter(|s| !s.is_empty());
    let mapped = |k: &str| mapping[k].as_str().and_then(text);
    let any = |names: &[&str]| names.iter().find_map(|n| text(n).or_else(|| text(&format!("{URI}{n}"))));
    let is_email = |s: &String| s.split('@').count() == 2 && !s.starts_with('@') && !s.ends_with('@') && !s.contains(char::is_whitespace);
    // What the admin mapped, then the NameID, which only the provider's own
    // admins set; one that isn't an address gives way to the email attribute.
    let email = mapped("email").filter(is_email).or_else(|| text("NameID").filter(is_email)).or_else(|| any(&["emailaddress", "email", "mail"]).filter(is_email)).map(|s| s.to_lowercase());
    let both = || {
        let (f, l) = (any(&["firstName", "givenname", "first_name"]), any(&["lastName", "surname", "last_name"]));
        (f.is_some() || l.is_some()).then(|| [f, l].into_iter().flatten().collect::<Vec<_>>().join(" "))
    };
    let name = mapped("name").or_else(both).or_else(|| any(&["displayName", "name"]));
    (claims, email, name)
}

/// Reads again, once a day, the metadata that came from an address, so a
/// changed certificate doesn't stop sign-in. Another provider in its place
/// is not taken: an admin has to say so.
pub async fn refresh(state: &AppState) -> AppResult<()> {
    let due: Vec<(Uuid, String, String, String)> = sqlx::query_as(
        "select c.workspace_id, coalesce(w.slug, w.id::text), c.issuer, c.metadata_url from sso_connections c join workspaces w on w.id = c.workspace_id
          where c.protocol = 'saml' and c.metadata_url is not null and c.metadata_read_at < now() - interval '1 day' limit 100",
    )
    .fetch_all(&state.db)
    .await?;
    for (ws, slug, issuer, url) in due {
        let new = match fetch(&url).await {
            Ok(xml) => read(state, &slug, &xml).ok().filter(|r| r.issuer == issuer).map(|r| (xml, r)),
            Err(_) => None,
        };
        let Some((xml, r)) = new else {
            tracing::warn!(workspace = %ws, "SAML metadata couldn't be read again; the saved one stands");
            // Tried again in an hour, not every five minutes.
            sqlx::query("update sso_connections set metadata_read_at = now() - interval '23 hours' where workspace_id = $1").bind(ws).execute(&state.db).await?;
            continue;
        };
        sqlx::query("update sso_connections set metadata = $2, auth_url = $3, metadata_read_at = now() where workspace_id = $1 and metadata_url = $4").bind(ws).bind(xml).bind(r.sign_in).bind(&url).execute(&state.db).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn people_are_read_however_the_provider_names_them() {
        let okta = json!({ "NameID": "Asha@Kirana.example", "firstName": "Asha", "lastName": "Rao" });
        let (_, e, n) = person(okta, &json!({}));
        assert_eq!((e.as_deref(), n.as_deref()), (Some("asha@kirana.example"), Some("Asha Rao")));
        let entra = json!({ "NameID": "x7Fq", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress": "asha@kirana.example", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname": "Asha" });
        let (_, e, n) = person(entra, &json!({}));
        assert_eq!((e.as_deref(), n.as_deref()), (Some("asha@kirana.example"), Some("Asha")));
        assert_eq!(person(json!({ "NameID": "not-an-address" }), &json!({})).1, None);
        // The admin's own mapping wins.
        assert_eq!(person(json!({ "NameID": "a@b.example", "work": "c@d.example" }), &json!({ "email": "work" })).1.as_deref(), Some("c@d.example"));
    }
}
