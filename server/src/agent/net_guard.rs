//! Outbound network guard for agent tools (`web_fetch`, `web_scrape`,
//! `http_request`, attachment fetches).
//!
//! The model chooses these URLs, so without a guard it could reach the
//! server's own private network: the cloud metadata service
//! (169.254.169.254 hands out the instance's AWS credentials), Postgres,
//! Redis, or the API itself on 127.0.0.1. Every request made through
//! [`client`] resolves DNS with [`PublicOnlyResolver`], which drops any
//! non-public address, and redirects are re-checked hop by hop, so a public
//! URL cannot redirect into a private one.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use anyhow::{Result, bail};
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::{Client, Url, redirect};

const MAX_REDIRECTS: usize = 5;

/// True when `ip` is routable on the public internet.
pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public_v4(v4);
            }
            is_public_v6(v6)
        }
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_multicast()
        || o[0] == 0 // 0.0.0.0/8 "this network"
        || (o[0] == 100 && (o[1] & 0b1100_0000) == 64) // 100.64.0.0/10 CGNAT
        || (o[0] == 192 && o[1] == 0 && o[2] == 0) // 192.0.0.0/24 IETF
        || (o[0] == 198 && (o[1] & 0xfe) == 18) // 198.18.0.0/15 benchmarking
        || o[0] >= 240) // 240.0.0.0/4 reserved
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let seg0 = ip.segments()[0];
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_multicast()
        || (seg0 & 0xfe00) == 0xfc00 // fc00::/7 unique local
        || (seg0 & 0xffc0) == 0xfe80 // fe80::/10 link local
        || (seg0 == 0x2001 && ip.segments()[1] == 0x0db8) // documentation
        || ip.to_ipv4().is_some_and(|v4| !is_public_v4(v4))) // ::a.b.c.d compat
}

/// Rejects URLs that are not http(s) or that name a non-public host
/// directly (IP literals and `localhost`). Hostnames are checked again at
/// connect time by [`PublicOnlyResolver`].
pub fn check_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw.trim()).map_err(|e| anyhow::anyhow!("invalid URL: {e}"))?;
    check_parsed(&url)?;
    Ok(url)
}

fn check_parsed(url: &Url) -> Result<()> {
    if !matches!(url.scheme(), "http" | "https") {
        bail!("only http and https URLs are allowed");
    }
    match url.host() {
        None => bail!("URL has no host"),
        Some(url::Host::Ipv4(ip)) if !is_public_ip(IpAddr::V4(ip)) => {
            bail!("blocked: {ip} is not a public address")
        }
        Some(url::Host::Ipv6(ip)) if !is_public_ip(IpAddr::V6(ip)) => {
            bail!("blocked: {ip} is not a public address")
        }
        Some(url::Host::Domain(d)) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            if d == "localhost" || d.ends_with(".localhost") || d.ends_with(".internal") {
                bail!("blocked: {d} is not a public host");
            }
        }
        _ => {}
    }
    Ok(())
}

/// Blocking variant for the few sync call sites: also resolves the host and
/// requires every address to be public.
pub fn check_url_blocking(raw: &str) -> Result<Url> {
    let url = check_url(raw)?;
    if let Some(url::Host::Domain(d)) = url.host() {
        let port = url.port_or_known_default().unwrap_or(443);
        let addrs: Vec<SocketAddr> = (d, port).to_socket_addrs()?.collect();
        if addrs.is_empty() || addrs.iter().any(|a| !is_public_ip(a.ip())) {
            bail!("blocked: {d} resolves to a non-public address");
        }
    }
    Ok(url)
}

/// DNS resolver that only returns public addresses.
#[derive(Debug, Default, Clone, Copy)]
pub struct PublicOnlyResolver;

impl Resolve for PublicOnlyResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await?
                .filter(|a| is_public_ip(a.ip()))
                .collect();
            if addrs.is_empty() {
                return Err(format!("blocked: {host} has no public address").into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

static CLIENT: LazyLock<Client> = LazyLock::new(|| {
    Client::builder()
        .dns_resolver(Arc::new(PublicOnlyResolver))
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= MAX_REDIRECTS {
                attempt.error("too many redirects")
            } else if let Err(e) = check_parsed(attempt.url()) {
                attempt.error(e.to_string())
            } else {
                attempt.follow()
            }
        }))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .user_agent("Mozilla/5.0 (compatible; Lovecode/1.0)")
        .build()
        .expect("building guarded HTTP client")
});

/// Shared HTTP client for model-chosen URLs.
pub fn client() -> &'static Client {
    &CLIENT
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_private_and_metadata_addresses() {
        for bad in [
            "http://169.254.169.254/latest/meta-data/",
            "http://127.0.0.1:8080/auth/me",
            "http://10.0.0.5/",
            "http://192.168.1.1/",
            "http://[::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[fd00::1]/",
            "http://localhost:5432/",
            "http://100.64.0.1/",
            "file:///etc/passwd",
        ] {
            assert!(check_url(bad).is_err(), "{bad} should be blocked");
        }
    }

    #[test]
    fn allows_public_addresses() {
        for good in ["https://example.com/", "http://1.1.1.1/", "https://[2606:4700::1111]/"] {
            assert!(check_url(good).is_ok(), "{good} should be allowed");
        }
    }
}
