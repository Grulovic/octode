use crate::navigation::{Target, Targets};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

const FILE_LIMIT: u64 = 1024 * 1024;
struct Budget {
    bytes: u64,
    files: usize,
    started: Instant,
    truncated: bool,
}
impl Budget {
    fn read(&mut self, path: &Path, root: &Path) -> Option<(PathBuf, String)> {
        if self.files >= 100
            || self.bytes >= 8 * FILE_LIMIT
            || self.started.elapsed() > Duration::from_secs(3)
        {
            self.truncated = true;
            return None;
        }
        let path = path.canonicalize().ok()?;
        if !path.starts_with(root) || !path.is_file() {
            return None;
        }
        self.files += 1;
        let mut text = String::new();
        let count = fs::File::open(&path)
            .ok()?
            .take(FILE_LIMIT + 1)
            .read_to_string(&mut text)
            .ok()?;
        self.bytes += count as u64;
        if count as u64 > FILE_LIMIT {
            self.truncated = true;
            return Some((path, String::new()));
        }
        Some((path, text))
    }
}
fn segments(value: &str) -> Option<Vec<&str>> {
    let parts: Vec<_> = value.split(['.', '/']).collect();
    (!parts.is_empty()
        && parts.iter().all(|part| {
            !part.is_empty()
                && part
                    .chars()
                    .all(|c| c.is_alphanumeric() || c == '_' || c == '-')
        }))
    .then_some(parts)
}
fn application_root(roots: &[String], source: &Path) -> Option<PathBuf> {
    let boundary = roots
        .iter()
        .map(Path::new)
        .filter(|root| source.starts_with(root))
        .max_by_key(|root| root.components().count())?;
    for path in source.parent()?.ancestors().take(32) {
        if !path.starts_with(boundary) {
            break;
        }
        if path.join("config").is_dir()
            || path.join("resources/views").is_dir()
            || path.join("lang").is_dir()
            || path.join("resources/lang").is_dir()
        {
            return path.canonicalize().ok();
        }
    }
    None
}
fn target(path: PathBuf, text: &str, line: usize, label: String, description: &str) -> Target {
    Target {
        path: path.to_string_lossy().into_owned(),
        line,
        label,
        preview: if line > 1 {
            text.lines()
                .nth(line - 1)
                .unwrap_or(description)
                .trim()
                .chars()
                .take(180)
                .collect()
        } else {
            description.into()
        },
    }
}

// No PHP execution, project index, dependency loading, or persistent state.
pub fn find(roots: &[String], source: &Path, kind: &str, query: &str) -> Result<Targets, String> {
    if query.is_empty() || query.len() > 1024 || !["config", "translation", "view"].contains(&kind)
    {
        return Err("Select a literal Laravel config, translation, or view name".into());
    }
    let mut result = Targets {
        targets: vec![],
        truncated: false,
    };
    let Some(root) = application_root(roots, source) else {
        return Ok(result);
    };
    let mut budget = Budget {
        bytes: 0,
        files: 0,
        started: Instant::now(),
        truncated: false,
    };
    if kind == "view" {
        if let Some(parts) = segments(query) {
            let name = parts.join("/");
            for extension in ["blade.php", "php"] {
                let path = root.join(format!("resources/views/{name}.{extension}"));
                if let Ok(path) = path.canonicalize() {
                    if path.starts_with(&root) && path.is_file() {
                        result
                            .targets
                            .push(target(path, "", 1, query.into(), "Laravel view"));
                        break;
                    }
                }
            }
        }
    } else if kind == "config" {
        if let Some(parts) = segments(query) {
            let file = root.join("config").join(format!("{}.php", parts[0]));
            if let Some((path, text)) = budget.read(&file, &root) {
                let line = php_key_line(&text, &parts[1..]).unwrap_or(1);
                result.targets.push(target(
                    path,
                    &text,
                    line,
                    format!("config('{query}')"),
                    "Laravel config file",
                ));
            }
        }
    } else {
        // Package namespaces require explicit package resolution; never treat them as local paths.
        if query.contains("::") {
            return Ok(result);
        }
        for directory in [root.join("lang"), root.join("resources/lang")] {
            let Ok(children) = fs::read_dir(&directory) else {
                continue;
            };
            let mut children: Vec<_> = children.flatten().take(201).collect();
            if children.len() > 200 {
                children.truncate(200);
                budget.truncated = true;
            }
            children.sort_by_key(|entry| entry.file_name());
            for child in children {
                let Ok(file_type) = child.file_type() else {
                    continue;
                };
                if file_type.is_symlink() {
                    continue;
                }
                let locale = child.file_name().to_string_lossy().into_owned();
                if file_type.is_dir() {
                    if let Some(parts) = segments(query) {
                        if let Some((path, text)) =
                            budget.read(&child.path().join(format!("{}.php", parts[0])), &root)
                        {
                            let line = php_key_line(&text, &parts[1..]).unwrap_or(1);
                            result.targets.push(target(
                                path,
                                &text,
                                line,
                                format!("{locale} · {query}"),
                                "Laravel language file",
                            ));
                        }
                    }
                } else if child
                    .path()
                    .extension()
                    .is_some_and(|extension| extension == "json")
                {
                    if let Some((path, text)) = budget.read(&child.path(), &root) {
                        if let Some(line) = json_key_line(&text, query) {
                            result.targets.push(target(
                                path,
                                &text,
                                line,
                                format!("{} · {query}", locale.trim_end_matches(".json")),
                                "Laravel JSON translation",
                            ));
                        }
                    }
                }
                if budget.truncated
                    && (budget.files >= 100
                        || budget.bytes >= 8 * FILE_LIMIT
                        || budget.started.elapsed() > Duration::from_secs(3))
                {
                    break;
                }
            }
        }
    }
    result
        .targets
        .sort_by(|a, b| a.label.cmp(&b.label).then(a.path.cmp(&b.path)));
    result
        .targets
        .dedup_by(|a, b| a.path == b.path && a.line == b.line);
    result.truncated = budget.truncated;
    Ok(result)
}

#[derive(Debug, PartialEq)]
enum Kind {
    String(String),
    Word(String),
    Open(u8),
    Close(u8),
    Arrow,
    Comma,
    Colon,
    Other,
}
#[derive(Debug)]
struct Token {
    kind: Kind,
    line: usize,
}
fn tokens(text: &str, json: bool) -> Vec<Token> {
    let bytes = text.as_bytes();
    let (mut i, mut line) = (0, 1);
    let mut result = Vec::new();
    while i < bytes.len() && result.len() < 100_000 {
        let byte = bytes[i];
        if byte == b'\n' {
            line += 1;
            i += 1;
            continue;
        }
        if byte.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        if !json && (bytes[i..].starts_with(b"//") || byte == b'#') {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if !json && bytes[i..].starts_with(b"/*") {
            i += 2;
            while i < bytes.len() && !bytes[i..].starts_with(b"*/") {
                if bytes[i] == b'\n' {
                    line += 1;
                }
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            continue;
        }
        let token_line = line;
        let kind = if byte == b'\'' || byte == b'"' {
            let start = i;
            i += 1;
            while i < bytes.len() && bytes[i] != byte {
                if bytes[i] == b'\n' {
                    line += 1;
                }
                if bytes[i] == b'\\' {
                    i += 1;
                }
                i = (i + 1).min(bytes.len());
            }
            if i >= bytes.len() {
                break;
            }
            i += 1;
            let raw = &text[start..i];
            if json {
                serde_json::from_str::<String>(raw)
                    .map(Kind::String)
                    .unwrap_or(Kind::Other)
            } else if byte == b'"' && raw.contains('$') {
                Kind::Other
            } else {
                Kind::String(
                    raw[1..raw.len() - 1]
                        .replace("\\'", "'")
                        .replace("\\\"", "\"")
                        .replace("\\\\", "\\"),
                )
            }
        } else if byte.is_ascii_alphabetic() || byte == b'_' {
            let start = i;
            i += 1;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            Kind::Word(text[start..i].into())
        } else if bytes[i..].starts_with(b"=>") {
            i += 2;
            Kind::Arrow
        } else {
            i += 1;
            match byte {
                b'[' | b'(' | b'{' => Kind::Open(byte),
                b']' | b')' | b'}' => Kind::Close(byte),
                b',' => Kind::Comma,
                b':' => Kind::Colon,
                _ => Kind::Other,
            }
        };
        result.push(Token {
            kind,
            line: token_line,
        });
    }
    result
}
fn array_start(tokens: &[Token], index: usize) -> Option<usize> {
    match tokens.get(index)?.kind {
        Kind::Open(b'[') => Some(index),
        Kind::Word(ref word)
            if word == "array" && tokens.get(index + 1)?.kind == Kind::Open(b'(') =>
        {
            Some(index + 1)
        }
        _ => None,
    }
}
fn array_key(tokens: &[Token], start: usize, path: &[&str], depth: usize) -> Option<usize> {
    if path.is_empty() || depth > 64 {
        return None;
    }
    let mut entries = Vec::new();
    let mut i = start + 1;
    while i < tokens.len() && !matches!(tokens[i].kind, Kind::Close(_)) {
        if let Kind::String(ref key) = tokens[i].kind {
            if tokens.get(i + 1)?.kind == Kind::Arrow {
                entries.push((key, tokens[i].line, i + 2));
            }
        }
        // Skip the entire value, including function arguments and nested arrays.
        let mut nesting = 0;
        while i < tokens.len() {
            match tokens[i].kind {
                Kind::Open(_) => nesting += 1,
                Kind::Close(_) if nesting == 0 => break,
                Kind::Close(_) => nesting -= 1,
                Kind::Comma if nesting == 0 => {
                    i += 1;
                    break;
                }
                _ => {}
            }
            i += 1;
        }
    }
    let full = path.join(".");
    if let Some((_, line, _)) = entries
        .iter()
        .rev()
        .find(|(key, _, _)| key.as_str() == full)
    {
        return Some(*line);
    }
    let (_, _, value) = entries
        .iter()
        .rev()
        .find(|(key, _, _)| key.as_str() == path[0])?;
    array_key(tokens, array_start(tokens, *value)?, &path[1..], depth + 1)
}
fn php_key_line(text: &str, path: &[&str]) -> Option<usize> {
    if path.is_empty() {
        return Some(1);
    }
    if text.contains("<<<") {
        return None;
    }
    let tokens = tokens(text, false);
    let mut depth = 0;
    for (i, token) in tokens.iter().enumerate() {
        match token.kind {
            Kind::Open(_) => depth += 1,
            Kind::Close(_) => depth -= 1,
            Kind::Word(ref word) if word == "return" && depth == 0 => {
                return array_key(&tokens, array_start(&tokens, i + 1)?, path, 0)
            }
            _ => {}
        }
    }
    None
}
fn json_key_line(text: &str, query: &str) -> Option<usize> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    value.as_object()?.get(query)?;
    let tokens = tokens(text, true);
    let mut depth = 0;
    for (i, token) in tokens.iter().enumerate() {
        match token.kind {
            Kind::Open(_) => depth += 1,
            Kind::Close(_) => depth -= 1,
            Kind::String(ref key)
                if depth == 1 && key == query && tokens.get(i + 1)?.kind == Kind::Colon =>
            {
                return Some(token.line)
            }
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn locates_static_nested_keys_without_matching_comments_values_or_function_arguments() {
        let text = "<?php\n// return ['stripe' => ['key' => 'fake']];\n$x = 'return [key => fake]';\nreturn [\n 'other' => env('X', ['stripe', 'key']),\n 'stripe' => array(\n   'secret' => 'key',\n   'key' => env('STRIPE_KEY', null),\n ),\n];";
        assert_eq!(php_key_line(text, &["stripe", "key"]), Some(8));
        assert_eq!(php_key_line(text, &["missing"]), None);
        assert_eq!(
            php_key_line("<?php return ['a' => ['b' => 1], 'a.b' => 2];", &["a", "b"]),
            Some(1)
        );
        assert_eq!(
            php_key_line("<?php return [\n 'key' => 1,\n 'key' => 2,\n];", &["key"]),
            Some(3)
        );
        assert_eq!(
            php_key_line(
                "<?php $f = function() { return ['fake' => 1]; };\nreturn ['real' => 2];",
                &["real"]
            ),
            Some(2)
        );
        assert_eq!(
            php_key_line(
                "<?php return ['dynamic' => env('DATA')];",
                &["dynamic", "key"]
            ),
            None
        );
        assert_eq!(
            json_key_line(
                "{\n \"Welcome home\": \"Hello\",\n \"messages.welcome\": \"Welcome\"\n}",
                "messages.welcome"
            ),
            Some(3)
        );
        assert_eq!(
            json_key_line("{\"nested\": {\"key\": \"value\"}}", "key"),
            None
        );
    }
    #[test]
    fn opens_config_views_and_all_matching_locales_inside_the_source_application() {
        let root = std::env::temp_dir().join(format!("octode-laravel-{}", uuid::Uuid::new_v4()));
        for directory in [
            "app/Http",
            "config",
            "resources/views/players",
            "lang/en",
            "resources/lang/sr",
        ] {
            fs::create_dir_all(root.join(directory)).unwrap();
        }
        let root = root.canonicalize().unwrap();
        let source = root.join("app/Http/Controller.php");
        fs::write(&source, "<?php").unwrap();
        fs::write(
            root.join("config/services.php"),
            "<?php\nreturn [\n 'stripe' => [\n 'key' => env('KEY'),\n ],\n];",
        )
        .unwrap();
        fs::write(
            root.join("resources/views/players/show.blade.php"),
            "<h1>Player</h1>",
        )
        .unwrap();
        for locale in ["lang/en", "resources/lang/sr"] {
            fs::write(
                root.join(locale).join("messages.php"),
                "<?php\nreturn [\n 'welcome' => 'Hello',\n];",
            )
            .unwrap();
        }
        fs::write(
            root.join("lang/en.json"),
            "{\n \"Welcome home\": \"Hello\"\n}",
        )
        .unwrap();
        let roots = vec![root.to_string_lossy().into_owned()];
        let config = find(&roots, &source, "config", "services.stripe.key").unwrap();
        assert_eq!(config.targets.len(), 1);
        assert_eq!(config.targets[0].line, 4);
        assert_eq!(
            find(&roots, &source, "config", "services.missing")
                .unwrap()
                .targets[0]
                .line,
            1
        );
        let views = find(&roots, &source, "view", "players.show").unwrap();
        assert!(views.targets[0].path.ends_with("players/show.blade.php"));
        let translations = find(&roots, &source, "translation", "messages.welcome").unwrap();
        assert_eq!(translations.targets.len(), 2);
        assert!(translations.targets.iter().all(|target| target.line == 3));
        assert_eq!(
            find(&roots, &source, "translation", "Welcome home")
                .unwrap()
                .targets[0]
                .line,
            2
        );
        for query in ["../services", "/etc/passwd", "package::services.key"] {
            assert!(find(&roots, &source, "config", query)
                .unwrap()
                .targets
                .is_empty());
        }
        assert!(
            find(&roots, &source, "translation", "package::messages.welcome")
                .unwrap()
                .targets
                .is_empty()
        );
        #[cfg(unix)]
        {
            let outside = root.with_extension("php");
            fs::write(&outside, "<?php return ['key' => 1];").unwrap();
            std::os::unix::fs::symlink(&outside, root.join("config/escape.php")).unwrap();
            assert!(find(&roots, &source, "config", "escape.key")
                .unwrap()
                .targets
                .is_empty());
            fs::remove_file(outside).unwrap();
        }
        fs::remove_dir_all(root).unwrap();
    }
}
