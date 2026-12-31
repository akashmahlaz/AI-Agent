//! Colors for code, a line at a time, without a parser.
//!
//! Small on purpose: a few kinds (keywords, text, comments, numbers, types,
//! calls) are what the eye uses to find its way, and a lexer this size costs
//! nothing in the app and nothing per keystroke. Only block comments carry
//! from one line to the next; that state is all a file keeps.

use crate::bridge::{Kind, Token};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Lang {
    Rust,
    Swift,
    Script,
    Python,
    Go,
    Jvm,
    C,
    Css,
    Shell,
    Data,
    Plain,
}

impl Lang {
    pub fn of(path: &str) -> Lang {
        let ext = path.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
        match ext.as_str() {
            "rs" => Lang::Rust,
            "swift" => Lang::Swift,
            "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "mts" | "cts" => Lang::Script,
            "py" | "pyi" => Lang::Python,
            "go" => Lang::Go,
            "kt" | "kts" | "java" | "scala" | "dart" => Lang::Jvm,
            "c" | "h" | "cc" | "cpp" | "hpp" | "m" | "mm" | "cs" | "zig" => Lang::C,
            "css" | "scss" | "less" => Lang::Css,
            "sh" | "bash" | "zsh" | "fish" => Lang::Shell,
            "json" | "toml" | "yaml" | "yml" | "sql" | "graphql" => Lang::Data,
            _ => {
                let name = path.rsplit('/').next().unwrap_or(path);
                if matches!(name, "Dockerfile" | "Makefile" | ".env" | ".gitignore") { Lang::Shell } else { Lang::Plain }
            }
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Lang::Rust => "Rust",
            Lang::Swift => "Swift",
            Lang::Script => "TypeScript",
            Lang::Python => "Python",
            Lang::Go => "Go",
            Lang::Jvm => "Kotlin",
            Lang::C => "C",
            Lang::Css => "CSS",
            Lang::Shell => "Shell",
            Lang::Data => "Data",
            Lang::Plain => "Text",
        }
    }

    fn keywords(self) -> &'static [&'static str] {
        match self {
            Lang::Rust => &["as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern", "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return", "self", "Self", "static", "struct", "super", "trait", "true", "type", "unsafe", "use", "where", "while"],
            Lang::Swift => &["actor", "as", "async", "await", "break", "case", "catch", "class", "continue", "default", "defer", "do", "else", "enum", "extension", "false", "fileprivate", "final", "for", "func", "guard", "if", "import", "in", "init", "inout", "internal", "is", "let", "nil", "open", "override", "private", "protocol", "public", "repeat", "return", "self", "Self", "some", "any", "static", "struct", "super", "switch", "throw", "throws", "true", "try", "var", "where", "while", "@MainActor", "@State", "@Observable"],
            Lang::Script => &["as", "async", "await", "break", "case", "catch", "class", "const", "continue", "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally", "for", "from", "function", "if", "implements", "import", "in", "instanceof", "interface", "let", "new", "null", "of", "private", "public", "readonly", "return", "static", "super", "switch", "this", "throw", "true", "try", "type", "typeof", "undefined", "var", "void", "while", "yield"],
            Lang::Python => &["and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else", "except", "False", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass", "raise", "return", "self", "True", "try", "while", "with", "yield"],
            Lang::Go => &["break", "case", "chan", "const", "continue", "default", "defer", "else", "false", "for", "func", "go", "if", "import", "interface", "map", "nil", "package", "range", "return", "select", "struct", "switch", "true", "type", "var"],
            Lang::Jvm => &["abstract", "break", "case", "catch", "class", "companion", "const", "continue", "data", "do", "else", "enum", "extends", "false", "final", "for", "fun", "if", "implements", "import", "in", "interface", "is", "new", "null", "object", "override", "package", "private", "protected", "public", "return", "sealed", "static", "super", "suspend", "this", "throw", "true", "try", "val", "var", "void", "when", "while"],
            Lang::C => &["auto", "break", "case", "char", "class", "const", "continue", "default", "delete", "do", "double", "else", "enum", "extern", "false", "float", "for", "if", "include", "inline", "int", "long", "namespace", "new", "nullptr", "public", "private", "return", "short", "signed", "sizeof", "static", "struct", "switch", "template", "this", "true", "typedef", "union", "unsigned", "using", "void", "while", "#include", "#define", "#if", "#endif"],
            Lang::Shell => &["case", "do", "done", "elif", "else", "esac", "export", "fi", "for", "function", "if", "in", "local", "return", "then", "while", "FROM", "RUN", "COPY", "CMD", "ENV", "WORKDIR"],
            Lang::Data => &["true", "false", "null", "SELECT", "FROM", "WHERE", "INSERT", "UPDATE", "DELETE", "CREATE", "TABLE", "JOIN", "AND", "OR", "NOT", "NULL"],
            Lang::Css | Lang::Plain => &[],
        }
    }

    fn line_comment(self) -> &'static [&'static str] {
        match self {
            Lang::Python | Lang::Shell => &["#"],
            Lang::Data => &["#", "--"],
            Lang::Css | Lang::Plain => &[],
            _ => &["//"],
        }
    }

    fn block_comments(self) -> bool {
        matches!(self, Lang::Rust | Lang::Swift | Lang::Script | Lang::Go | Lang::Jvm | Lang::C | Lang::Css)
    }
}

/// Whether a line starts inside a block comment.
pub type State = bool;

/// Colors one line. Gives its tokens and the state the next line starts in.
pub fn line(lang: Lang, text: &str, mut in_comment: State) -> (Vec<Token>, State) {
    let mut out = Vec::new();
    if lang == Lang::Plain {
        return (out, false);
    }
    let chars: Vec<char> = text.chars().collect();
    // Where each char starts, in UTF-16 units.
    let mut at16 = Vec::with_capacity(chars.len() + 1);
    let mut n = 0u32;
    for c in &chars {
        at16.push(n);
        n += c.len_utf16() as u32;
    }
    at16.push(n);
    let mut push = |from: usize, to: usize, kind: Kind| {
        if to > from {
            out.push(Token { start: at16[from], len: at16[to] - at16[from], kind });
        }
    };
    let starts = |i: usize, s: &str| s.chars().enumerate().all(|(k, c)| chars.get(i + k) == Some(&c));
    let keywords = lang.keywords();
    let mut i = 0;
    while i < chars.len() {
        if in_comment {
            let from = i;
            while i < chars.len() && !starts(i, "*/") {
                i += 1;
            }
            if i < chars.len() {
                i += 2;
                in_comment = false;
            }
            push(from, i, Kind::Comment);
            continue;
        }
        let c = chars[i];
        if lang.block_comments() && starts(i, "/*") {
            in_comment = true;
            continue;
        }
        if lang.line_comment().iter().any(|m| starts(i, m)) && (lang != Lang::Shell || i == 0 || chars[i - 1].is_whitespace()) {
            push(i, chars.len(), Kind::Comment);
            break;
        }
        if c == '"' || c == '`' || (c == '\'' && quote_is_text(lang, &chars, i)) {
            let from = i;
            i += 1;
            while i < chars.len() && chars[i] != c {
                i += if chars[i] == '\\' { 2 } else { 1 };
            }
            i = (i + 1).min(chars.len());
            push(from, i, Kind::Text);
            continue;
        }
        if c.is_ascii_digit() && (i == 0 || !is_word(chars[i - 1])) {
            let from = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_' || chars[i] == '.') {
                i += 1;
            }
            push(from, i, Kind::Number);
            continue;
        }
        if is_word(c) || c == '@' || c == '#' {
            let from = i;
            i += 1;
            while i < chars.len() && is_word(chars[i]) {
                i += 1;
            }
            let word: String = chars[from..i].iter().collect();
            let kind = if keywords.contains(&word.as_str()) {
                Some(Kind::Keyword)
            } else if chars.get(i) == Some(&'!') && lang == Lang::Rust {
                Some(Kind::Call)
            } else if chars.get(i) == Some(&'(') {
                Some(Kind::Call)
            } else if word.chars().next().is_some_and(char::is_uppercase) && lang != Lang::Data {
                Some(Kind::Type)
            } else if lang == Lang::Css && chars.get(i) == Some(&':') {
                Some(Kind::Keyword)
            } else {
                None
            };
            if let Some(k) = kind {
                push(from, i, k);
            }
            continue;
        }
        if matches!(c, '<' | '>' | '=' | '+' | '-' | '*' | '/' | '&' | '|' | '!' | '?' | ':') && lang != Lang::Plain {
            push(i, i + 1, Kind::Mark);
        }
        i += 1;
    }
    (out, in_comment)
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// In Rust, `'a` is a lifetime; `'a'` and `'\n'` are text.
fn quote_is_text(lang: Lang, chars: &[char], i: usize) -> bool {
    match lang {
        Lang::Rust => chars.get(i + 2) == Some(&'\'') || (chars.get(i + 1) == Some(&'\\')),
        Lang::Shell | Lang::Python | Lang::Script | Lang::Css | Lang::Data | Lang::C | Lang::Jvm | Lang::Go => true,
        _ => false,
    }
}
