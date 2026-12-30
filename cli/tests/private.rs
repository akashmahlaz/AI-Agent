//! What never goes to a model by itself.

#[allow(dead_code)]
#[path = "../src/scout.rs"]
mod scout;

#[test]
fn files_that_may_hold_secrets_stay_here() {
    for p in [".env", "web/.env.local", "a/server.PEM", "id_rsa", ".ssh/config", ".npmrc", "config/secrets.yml", "credentials.json", "infra/prod.tfstate", "passwords.txt"] {
        assert!(scout::private(p), "{p}");
    }
}

#[test]
fn code_goes_along() {
    for p in ["cart.py", "src/secrets.rs", "web/password-field.tsx", "README.md", "config.json", "environment.ts"] {
        assert!(!scout::private(p), "{p}");
    }
}
