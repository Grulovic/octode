use regex::Regex;
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::PathBuf,
    sync::LazyLock,
    time::{Duration, Instant},
};

#[derive(Serialize)]
pub struct Entry {
    pub path: String,
    pub relative: String,
    pub root: String,
    pub label: String,
    pub kind: &'static str,
    pub line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qualified: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    #[serde(rename = "defaultExport")]
    pub default_export: bool,
}
#[derive(Serialize)]
pub struct Index {
    pub entries: Vec<Entry>,
    pub truncated: bool,
}
// A bounded, navigation-only snapshot. Never starts a language/completion service.
pub fn index(roots: &[String]) -> Index {
    let mut result = Index {
        entries: Vec::new(),
        truncated: false,
    };
    let started = Instant::now();
    let mut directories: Vec<_> = roots.iter().map(PathBuf::from).collect();
    let mut visited = HashSet::new();
    let (mut files, mut bytes, mut inspected) = (0, 0, 0);
    let pattern = declaration_pattern();
    'walk: while let Some(directory) = directories.pop() {
        if !visited.insert(directory.clone()) {
            continue;
        }
        let Ok(children) = fs::read_dir(&directory) else {
            continue;
        };
        for child in children.flatten() {
            inspected += 1;
            if files >= 5000
                || bytes >= 32 * 1024 * 1024
                || inspected > 50000
                || result.entries.len() >= 25000
                || started.elapsed() > Duration::from_secs(3)
            {
                result.truncated = true;
                break 'walk;
            }
            let Ok(kind) = child.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            let path = child.path();
            let name = child.file_name().to_string_lossy().into_owned();
            if kind.is_dir() {
                if ![
                    ".git",
                    "node_modules",
                    "vendor",
                    "target",
                    "dist",
                    "build",
                    ".tools",
                    ".next",
                    ".idea",
                    ".cache",
                    "__pycache__",
                    ".venv",
                ]
                .contains(&name.as_str())
                {
                    directories.push(path);
                }
                continue;
            }
            if !kind.is_file() || !visited.insert(path.clone()) {
                continue;
            }
            files += 1;
            let root = roots
                .iter()
                .find(|root| path.starts_with(root))
                .cloned()
                .unwrap_or_default();
            let relative = path
                .strip_prefix(&root)
                .unwrap_or(&path)
                .to_string_lossy()
                .into_owned();
            let path_text = path.to_string_lossy().into_owned();
            result.entries.push(Entry {
                path: path_text.clone(),
                relative: relative.clone(),
                root: root.clone(),
                label: name,
                kind: "file",
                line: 1,
                qualified: None,
                owner: None,
                default_export: false,
            });
            let extension = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            if !["php", "ts", "tsx", "js", "jsx", "mjs", "cjs", "rs", "py"].contains(&extension) {
                continue;
            }
            let Ok(metadata) = child.metadata() else {
                continue;
            };
            if metadata.len() > 1024 * 1024 {
                continue;
            }
            let remaining = (32 * 1024 * 1024u64).saturating_sub(bytes);
            let limit = remaining.min(1024 * 1024);
            let Ok(file) = fs::File::open(&path) else {
                continue;
            };
            let mut text = String::new();
            if file.take(limit + 1).read_to_string(&mut text).is_err() {
                continue;
            }
            bytes += text.len() as u64;
            if text.len() as u64 > limit || text.contains('\0') {
                continue;
            }
            let source_lines: Vec<_> = text.lines().collect();
            for (label, kind, line, qualified, owner) in
                declaration_details(&text, extension, &pattern)
            {
                if result.entries.len() >= 25000 {
                    result.truncated = true;
                    break 'walk;
                }
                result.entries.push(Entry {
                    path: path_text.clone(),
                    relative: relative.clone(),
                    root: root.clone(),
                    label,
                    kind,
                    line,
                    qualified,
                    owner,
                    default_export: source_lines
                        .get(line - 1)
                        .is_some_and(|text| text.trim_start().starts_with("export default ")),
                });
            }
        }
    }
    result
}
// One-file targeting uses the live editor buffer without touching the workspace
// scan/cache. This keeps local jumps cheap and respects pending autosaves.
pub fn source_symbols(path: &str, text: &str) -> Index {
    if text.len() > 1024 * 1024 {
        return Index {
            entries: vec![],
            truncated: true,
        };
    }
    let extension = std::path::Path::new(path)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    let source_lines: Vec<_> = text.lines().collect();
    let entries = declaration_details(text, extension, &declaration_pattern())
        .into_iter()
        .map(|(label, kind, line, qualified, owner)| Entry {
            path: path.into(),
            relative: path.into(),
            root: String::new(),
            label,
            kind,
            line,
            qualified,
            owner,
            default_export: source_lines
                .get(line - 1)
                .is_some_and(|line| line.trim_start().starts_with("export default ")),
        })
        .collect();
    Index {
        entries,
        truncated: false,
    }
}
fn declaration_pattern() -> Regex {
    Regex::new(r"(?m)(?:\b(?:(class|interface|trait|enum|struct)\s+([\p{L}_$][\p{L}\p{N}_$]*)|(?:function\s*\&?\s*|fn\s+|def\s+)([\p{L}_$][\p{L}\p{N}_$]*)\s*(?:<[^;{}\n]*>)?\s*\(|(?:const|let|var)\s+([\p{L}_$][\p{L}\p{N}_$]*)\s*=\s*(?:async\s+)?(?:\([^;{}]*\)|[\p{L}_$][\p{L}\p{N}_$]*)\s*(?::[^=;{}]+)?=>)|^[ \t]*(?:(?:public|private|protected|static|async|abstract|override|get|set)\s+)*([\p{L}_$][\p{L}\p{N}_$]*)\s*(?:<[^;{}\n]*>)?\s*\([^;{}]*\)\s*(?::[^;{}=]+)?\s*\{)").expect("static declaration pattern")
}
#[cfg(test)]
fn declarations(
    text: &str,
    extension: &str,
    pattern: &Regex,
) -> Vec<(String, &'static str, usize)> {
    declaration_details(text, extension, pattern)
        .into_iter()
        .map(|(label, kind, line, _, _)| (label, kind, line))
        .collect()
}
type Declaration = (String, &'static str, usize, Option<String>, Option<String>);
fn declaration_details(text: &str, extension: &str, pattern: &Regex) -> Vec<Declaration> {
    // Mask strings/comments without shifting byte offsets or line numbers.
    let mut code = text.as_bytes().to_vec();
    let mut i = 0;
    let blank = |code: &mut [u8], index: usize| {
        if code[index] != b'\n' {
            code[index] = b' ';
        }
    };
    while i < code.len() {
        let start = i;
        if code[i] == b'/' && code.get(i + 1) == Some(&b'*') {
            i += 2;
            while i < code.len() && !(code[i] == b'*' && code.get(i + 1) == Some(&b'/')) {
                i += 1;
            }
            i = (i + 2).min(code.len());
        } else if (code[i] == b'/' && code.get(i + 1) == Some(&b'/') && extension != "py")
            || (code[i] == b'#'
                && ["py", "php"].contains(&extension)
                && code.get(i + 1) != Some(&b'['))
        {
            while i < code.len() && code[i] != b'\n' {
                i += 1;
            }
        } else if matches!(code[i], b'\'' | b'"' | b'`') {
            let quote = code[i];
            // Rust lifetimes are identifiers rather than quoted strings.
            if extension == "rs" && quote == b'\'' && code.get(i + 2) != Some(&b'\'') {
                i += 1;
                continue;
            }
            let triple = extension == "py"
                && code.get(i + 1) == Some(&quote)
                && code.get(i + 2) == Some(&quote);
            i += if triple { 3 } else { 1 };
            while i < code.len() {
                if code[i] == b'\\' {
                    i = (i + 2).min(code.len());
                    continue;
                }
                if code[i] == quote
                    && (!triple
                        || (code.get(i + 1) == Some(&quote) && code.get(i + 2) == Some(&quote)))
                {
                    i = (i + if triple { 3 } else { 1 }).min(code.len());
                    break;
                }
                i += 1;
            }
        } else {
            i += 1;
            continue;
        }
        for index in start..i {
            blank(&mut code, index);
        }
    }
    let code = String::from_utf8(code).expect("mask retains UTF-8");
    let mut results = Vec::new();
    static NAMESPACE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\bnamespace\s+([\p{L}_][\p{L}\p{N}_\\]*)\s*[;{]").unwrap());
    // Track class brace ranges once per file; methods in sibling classes must
    // never acquire the owner of the last class seen on a previous line.
    static CLASSES: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\b(?:class|trait|interface|enum)\s+([\p{L}_$][\p{L}\p{N}_$]*)[^;{}]*\{")
            .unwrap()
    });
    let namespaces: Vec<_> = if extension == "php" {
        NAMESPACE
            .captures_iter(&code)
            .map(|capture| (capture.get(0).unwrap().start(), capture[1].to_owned()))
            .collect()
    } else {
        vec![]
    };
    let mut braces = HashMap::new();
    let mut stack = Vec::new();
    for (offset, byte) in code.bytes().enumerate() {
        if byte == b'{' {
            stack.push(offset);
        }
        if byte == b'}' {
            if let Some(start) = stack.pop() {
                braces.insert(start, offset);
            }
        }
    }
    let classes: Vec<_> = CLASSES
        .captures_iter(&code)
        .map(|capture| {
            let start = capture.get(0).unwrap().end() - 1;
            (
                start,
                braces.get(&start).copied().unwrap_or(code.len()),
                capture[1].to_owned(),
            )
        })
        .collect();
    let mut next_class = 0;
    let mut active_classes: Vec<usize> = Vec::new();
    let (mut previous, mut line) = (0, 1);
    for capture in pattern.captures_iter(&code) {
        let (name, kind) = if let Some(name) = capture.get(2) {
            (name, "class")
        } else {
            (
                capture
                    .get(3)
                    .or_else(|| capture.get(4))
                    .or_else(|| capture.get(5))
                    .unwrap(),
                "function",
            )
        };
        if [
            "extends",
            "implements",
            "if",
            "for",
            "while",
            "switch",
            "catch",
            "with",
        ]
        .contains(&name.as_str())
        {
            continue;
        }
        line += code[previous..name.start()]
            .bytes()
            .filter(|c| *c == b'\n')
            .count();
        previous = name.start();
        let namespace = namespaces
            .partition_point(|(offset, _)| *offset < name.start())
            .checked_sub(1)
            .map(|index| namespaces[index].1.as_str())
            .unwrap_or("");
        while next_class < classes.len() && classes[next_class].0 < name.start() {
            active_classes.retain(|index| classes[*index].1 > classes[next_class].0);
            active_classes.push(next_class);
            next_class += 1;
        }
        active_classes.retain(|index| classes[*index].1 > name.start());
        let qualify = |label: &str| {
            if namespace.is_empty() {
                label.to_owned()
            } else {
                format!("{namespace}\\{label}")
            }
        };
        let owner = active_classes
            .last()
            .map(|index| qualify(&classes[*index].2));
        let qualified = owner
            .as_ref()
            .map(|owner| format!("{owner}::{}", name.as_str()))
            .unwrap_or_else(|| qualify(name.as_str()));
        results.push((name.as_str().into(), kind, line, Some(qualified), owner));
    }
    results
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn extracts_named_declarations_and_skips_comments_strings_and_usages() {
        let text = "<?php\n// class Fake {}\n$x = 'function fake() {}';\nfinal class CustomerService {\n public function & findCustomer(\n $id\n ) {}\n}\nfunction sendInvoice() {}\nnew class extends CustomerService {};\n";
        assert_eq!(
            declarations(text, "php", &declaration_pattern()),
            vec![
                ("CustomerService".into(), "class", 4),
                ("findCustomer".into(), "function", 5),
                ("sendInvoice".into(), "function", 9)
            ]
        );
        let js = "const sendInvoice = async (id: string): Promise<void> => {};\nexport async function loadCustomers() {}\nconst message = `class Fake {}`;\nclass Service {\n async findCustomer(id: string) { return id; }\n}\nif (ready) {}\n";
        assert_eq!(
            declarations(js, "ts", &declaration_pattern()),
            vec![
                ("sendInvoice".into(), "function", 1),
                ("loadCustomers".into(), "function", 2),
                ("Service".into(), "class", 4),
                ("findCustomer".into(), "function", 5)
            ]
        );
        let py = "\"\"\"class Fake:\n def fake(): pass\"\"\"\n# def fake():\nclass Real:\n def run(self): pass\n";
        assert_eq!(
            declarations(py, "py", &declaration_pattern()),
            vec![("Real".into(), "class", 4), ("run".into(), "function", 5)]
        );
    }
    #[test]
    fn records_namespaces_class_owners_and_live_buffer_lines() {
        let index = source_symbols("/project/User.php", "<?php\nnamespace Domain\\Accounts;\nclass User {\n function save() {}\n}\nclass Team {\n function save() {}\n}\nfunction save() {}\n");
        assert_eq!(
            index
                .entries
                .iter()
                .map(|entry| entry.qualified.as_deref().unwrap())
                .collect::<Vec<_>>(),
            vec![
                "Domain\\Accounts\\User",
                "Domain\\Accounts\\User::save",
                "Domain\\Accounts\\Team",
                "Domain\\Accounts\\Team::save",
                "Domain\\Accounts\\save"
            ]
        );
        assert_eq!(
            index.entries[1].owner.as_deref(),
            Some("Domain\\Accounts\\User")
        );
        assert_eq!(index.entries[3].line, 7);
        assert!(index.entries[4].owner.is_none());
        let react = source_symbols("/project/Card.tsx", "// export default function Fake() {}\nexport default function Card() { return null; }\n");
        assert_eq!(react.entries.len(), 1);
        assert!(react.entries[0].default_export);
        assert_eq!(react.entries[0].line, 2);
        assert!(source_symbols("/project/large.ts", &"x".repeat(1024 * 1024 + 1)).truncated);
    }
    #[test]
    fn keeps_ownership_correct_across_many_sibling_classes() {
        let mut text = String::from("<?php\nnamespace App;\n");
        for index in 0..1000 {
            text.push_str(&format!("class C{index} {{ function save() {{}} }}\n"));
        }
        let result = source_symbols("/project/Classes.php", &text);
        assert_eq!(result.entries.len(), 2000);
        for index in 0..1000 {
            assert_eq!(
                result.entries[index * 2 + 1].qualified.as_deref(),
                Some(format!("App\\C{index}::save").as_str())
            );
        }
    }
    #[test]
    fn indexes_multiple_roots_without_duplicate_files_or_dependency_trees() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("vendor")).unwrap();
        fs::write(
            root.join("src/Customer.php"),
            "<?php\nclass Customer {}\nfunction saveCustomer() {}\n",
        )
        .unwrap();
        fs::write(root.join("vendor/Ignored.php"), "<?php class Ignored {}").unwrap();
        fs::write(root.join("readme.md"), "hello").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("src/Customer.php"), root.join("outside.php"))
            .unwrap();
        let result = index(&[
            root.to_string_lossy().into_owned(),
            root.join("src").to_string_lossy().into_owned(),
        ]);
        assert!(!result.truncated);
        assert_eq!(result.entries.len(), 4);
        assert_eq!(
            result
                .entries
                .iter()
                .filter(|entry| entry.kind == "file")
                .count(),
            2
        );
        assert!(result
            .entries
            .iter()
            .any(|entry| entry.label == "saveCustomer" && entry.line == 3));
        fs::remove_dir_all(root).unwrap();
    }
}
