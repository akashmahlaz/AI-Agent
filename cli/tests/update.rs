//! What counts as a newer love, and how its sum is found.

#[allow(dead_code)]
mod config {
    pub fn cache_dir() -> std::path::PathBuf {
        std::env::temp_dir()
    }
}
#[allow(dead_code)]
#[path = "../src/update.rs"]
mod update;

#[test]
fn only_a_higher_version_is_newer() {
    assert!(update::newer("0.2.0", "0.1.9"));
    assert!(update::newer("0.10.0\n", "0.9.0"));
    for (there, here) in [("0.1.0", "0.1.0"), ("0.0.9", "0.1.0"), ("<!DOCTYPE html>", "0.1.0"), ("1.0", "0.1.0"), ("1.0.0.0", "0.1.0")] {
        assert!(!update::newer(there, here), "{there}");
    }
}

#[test]
fn the_sum_is_the_files_own() {
    let (a, b) = ("a".repeat(64), "b".repeat(64));
    let list = format!("{a}  love-x86_64-apple-darwin\n{b} *love-aarch64-apple-darwin\nshort  love\n");
    assert_eq!(update::sum_of(&list, "love-aarch64-apple-darwin"), Some(b.as_str()));
    assert_eq!(update::sum_of(&list, "love"), None);
}
