//! Opened at home, love finds the project that is meant.

#[path = "../src/folders.rs"]
mod folders;

use std::path::{Path, PathBuf};

use folders::{Choice, choices, too_wide};

struct Home(PathBuf);

impl Home {
    fn new(name: &str) -> Self {
        let h = std::env::temp_dir().join(format!("love-{name}-{}", std::process::id()));
        for d in ["shop/api", "work/lovecode", "work/site", ".ssh", "Documents/taxes", "Library"] {
            std::fs::create_dir_all(h.join(d)).unwrap();
        }
        Home(h)
    }

    fn names(&self, before: &[&str], typed: &str) -> Vec<String> {
        let before: Vec<PathBuf> = before.iter().map(|b| self.0.join(b)).collect();
        let mark = |c: &Choice| match c {
            Choice::Before(_) => "*",
            Choice::There(_) => "",
            Choice::New(_) => "+",
        };
        choices(&self.0, &before, typed).iter().map(|c| format!("{}{}", mark(c), folders::short(c.path(), &self.0))).collect()
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn what_you_worked_in_comes_first_and_private_folders_never() {
    let h = Home::new("first");
    assert_eq!(h.names(&["work/lovecode"], ""), ["*~/work/lovecode", "~/shop", "~/work"]);
}

#[test]
fn words_search_and_a_path_looks_inside() {
    let h = Home::new("words");
    assert_eq!(h.names(&["work/lovecode"], "love"), ["*~/work/lovecode", "+~/love"]);
    assert_eq!(h.names(&[], "~/work/"), ["~/work", "~/work/lovecode", "~/work/site"]);
    assert_eq!(h.names(&[], "work/si"), ["~/work/site", "+~/work/si"]);
    assert_eq!(h.names(&[], "shop"), ["~/shop"]);
}

#[test]
fn home_and_what_holds_it_are_never_a_project() {
    let h = Home::new("wide");
    assert!(too_wide(Path::new("/"), &h.0) && too_wide(&h.0, &h.0) && !too_wide(&h.0.join("shop"), &h.0));
    for typed in ["~", "/", "~/", "."] {
        assert!(h.names(&[], typed).iter().all(|n| n != "~/" && n != "/"), "{typed}: {:?}", h.names(&[], typed));
    }
}
