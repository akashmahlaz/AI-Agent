//! How answers, diffs and a command's output look as rows.

#[allow(dead_code)]
#[path = "../src/text.rs"]
mod text;

use text::{Markdown, changes, printed};

/// Rows without their colours.
fn bare(rows: Vec<String>) -> Vec<String> {
    rows.iter().map(|r| printed(r)).collect()
}

fn md(s: &str, room: usize) -> Vec<String> {
    let mut m = Markdown::default();
    let mut rows: Vec<String> = s.lines().flat_map(|l| m.line(l, room)).collect();
    rows.extend(m.end(room));
    bare(rows)
}

#[test]
fn a_table_stands_in_columns_and_folds_when_it_is_wide() {
    assert_eq!(md("| a | b |\n|---|:-:|\n| long | `x\\|y` |\nafter", 40), ["┌──────┬─────┐", "│  a   │  b  │", "├──────┼─────┤", "│ long │ x|y │", "└──────┴─────┘", "after"]);
    let rows = md("| k | what |\n|--|--|\n| a | one two three four five |", 21);
    assert_eq!(rows, ["┌───┬───────────────┐", "│ k │     what      │", "├───┼───────────────┤", "│ a │ one two three │", "│   │ four five     │", "└───┴───────────────┘"]);
    assert_eq!(md("| only words", 40), ["| only words"]);
}

#[test]
fn code_keeps_every_letter() {
    let code = "let s = \"it's # no // remark\"; // yes 'x\n  for x in 'abc' { don't }";
    for lang in ["rust", "js", "python", "", "sql", "diff"] {
        let rows = md(&format!("```{lang}\n{code}\n```\nend"), 80);
        let from = usize::from(!lang.is_empty());
        let want: Vec<String> = code.lines().map(|l| format!("  {l}")).collect();
        assert_eq!(rows[from..from + 2], want, "{lang}");
        assert_eq!(rows.last().unwrap(), "end");
    }
}

#[test]
fn small_marks_are_read_and_sums_are_left_alone() {
    assert_eq!(md("*so* **it** is, 2 * 3 * 4 and a*b*c", 80), ["so it is, 2 * 3 * 4 and a*b*c"]);
    assert_eq!(md("see [the page](https://a.b/c) and a[0](x y)", 80), ["see the page (https://a.b/c) and a[0](x y)"]);
    assert_eq!(md("> said", 80), ["│ said"]);
    assert_eq!(md("---", 10), ["──────────"]);
    assert_eq!(md("- one two three", 9), ["- one two", "  three"]);
}

#[test]
fn a_diff_shows_its_changed_lines_with_their_numbers() {
    let d = "--- a/x\n+++ b/x\n@@ -8,4 +8,5 @@\n keep\n-old\n+new\n+-- more\n keep\n@@ -40,2 +41,1 @@\n keep\n---gone\n";
    let (rows, left) = changes(d, 60, 20);
    assert!(bare(rows.clone()).iter().filter(|r| !r.ends_with('⋮')).all(|r| r.chars().count() == 60));
    let rows: Vec<String> = bare(rows).iter().map(|r| r.trim_end().to_owned()).collect();
    assert_eq!(rows, [" 9 - old", " 9 + new", "10 + -- more", "   ⋮", "41 - --gone"]);
    assert_eq!(left, 0);
    assert_eq!((changes(d, 60, 2).0.len(), changes(d, 60, 2).1), (2, 3));
}

#[test]
fn output_loses_its_colours_and_what_was_written_over() {
    assert_eq!(printed("\x1b[1;32mok\x1b[0m\r\n10%\r50%\r100%\n\x1b]8;;http://x\x07link\x1b]8;;\x07"), "ok\n100%\nlink");
}

#[test]
fn the_pulse_is_flat_in_silence_and_highest_at_its_busiest() {
    assert_eq!(text::pulse(&[0, 0, 3, 20, 500, 0]), "▁▁▂▄▇▁");
    assert_eq!(text::pulse_of(&[0, 0, 5, 5, 100, 100], 3), "▁▂▇");
    assert_eq!(text::pulse_of(&[], 12), "▁");
    assert_eq!(text::pulse_of(&[0; 40], 12), "▁".repeat(12));
}

#[test]
fn the_glow_changes_no_letter() {
    for at in 0..40 {
        assert_eq!(printed(&text::glow("Writing cart.py ♥", at)), "Writing cart.py ♥");
    }
}

#[test]
fn the_heart_is_typed_and_then_beats_in_its_place() {
    let wide = |age| bare(text::heart(age)).iter().map(|r| r.chars().count()).max().unwrap_or(0);
    // It takes its whole room from the start, so nothing under it moves.
    assert_eq!(bare(text::heart(0)), [""; 7]);
    assert!(bare(text::heart(text::WRITTEN / 2))[6].is_empty());
    let still = bare(text::heart(text::WRITTEN));
    assert_eq!(still, ["  ▐██████▌    ▐██████▌", "", " ▐████████████████████▌", "", "   ▐████████████████▌", "", "        ▐██████▌"]);
    assert_eq!((wide(text::WRITTEN), wide(text::WRITTEN + 550)), (23, 24));
    // Never more than its room, at any moment.
    assert!((0..6_000).step_by(7).all(|age| wide(age) <= 24 && text::heart(age).len() <= 7));
}
