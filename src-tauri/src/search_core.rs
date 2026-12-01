//! Bounded, cancellable project search using a two-worker ignore directory walker.
//! Run independently of Tauri with `npm run test:search-core`.

use ignore::{WalkBuilder, WalkState};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicUsize, Ordering},
    Mutex,
};

const IGNORED: &[&str] = &[
    ".git",
    "node_modules",
    "vendor",
    "dist",
    "build",
    "target",
    ".next",
    ".nuxt",
    ".idea",
    ".tools",
    "coverage",
    "storage",
];
const MAX_FILES: usize = 50_000;
const MAX_FILE_BYTES: u64 = 1024 * 1024;
const MAX_RESULTS: usize = 200;

pub enum Mode {
    Files,
    Text { match_case: bool },
}

#[derive(Debug)]
pub struct FileMatch {
    pub path: String,
    pub relative: String,
    pub root: String,
}

#[derive(Debug)]
pub struct TextMatch {
    pub path: String,
    pub relative: String,
    pub line: usize,
    pub preview: String,
}

#[derive(Default, Debug)]
pub struct Results {
    pub files: Vec<FileMatch>,
    pub matches: Vec<TextMatch>,
    pub truncated: bool,
    pub cancelled: bool,
    pub skipped: usize,
    pub warnings: Vec<String>,
}

#[cfg(test)]
pub fn search(roots: &[PathBuf], query: &str, mode: Mode, cancel: &AtomicBool) -> Results {
    search_filtered(roots, query, mode, cancel, None, None)
}
type IncludePath<'a> = dyn Fn(&Path, bool) -> bool + Sync + 'a;
pub fn search_filtered(
    roots: &[PathBuf],
    query: &str,
    mode: Mode,
    cancel: &AtomicBool,
    text_match: Option<&(dyn Fn(&str) -> bool + Sync)>,
    include: Option<&IncludePath<'_>>,
) -> Results {
    let mut results = Results::default();
    let query = query.trim();
    if query.is_empty() && matches!(mode, Mode::Text { .. }) {
        return results;
    }
    let normalized = query.to_lowercase();
    let visited = AtomicUsize::new(0);
    let stopped = AtomicBool::new(false);
    let state = Mutex::new((results, std::collections::HashSet::new()));
    for root in roots {
        if stopped.load(Ordering::Relaxed) || cancel.load(Ordering::Relaxed) {
            break;
        }
        let mut walker = WalkBuilder::new(root);
        // Git filtering is supplied by search_options, preserving tracked-but-ignored files.
        // Hidden source files remain searchable; symlinks are never followed.
        walker
            .standard_filters(false)
            .follow_links(false)
            .max_depth(Some(33))
            .threads(2)
            .filter_entry(|entry| {
                !(entry.depth() > 0
                    && entry.file_type().is_some_and(|kind| kind.is_dir())
                    && IGNORED.iter().any(|name| entry.file_name() == *name))
            });
        walker.build_parallel().run(|| {
            Box::new(|entry| {
                if stopped.load(Ordering::Relaxed) || cancel.load(Ordering::Relaxed) {
                    return WalkState::Quit;
                }
                let entry = match entry {
                    Ok(entry) => entry,
                    Err(error) => {
                        let mut state = state.lock().unwrap();
                        state.0.skipped += 1;
                        if state.0.warnings.len() < 5 {
                            state.0.warnings.push(error.to_string());
                        }
                        return WalkState::Continue;
                    }
                };
                if entry.depth() == 0 {
                    return WalkState::Continue;
                }
                if visited.fetch_add(1, Ordering::Relaxed) >= MAX_FILES {
                    state.lock().unwrap().0.truncated = true;
                    stopped.store(true, Ordering::Relaxed);
                    return WalkState::Quit;
                }
                let path = entry.path();
                let Some(kind) = entry.file_type() else {
                    return WalkState::Continue;
                };
                if include.is_some_and(|include| !include(path, kind.is_dir())) {
                    return if kind.is_dir() {
                        WalkState::Skip
                    } else {
                        WalkState::Continue
                    };
                }
                if kind.is_dir() {
                    if entry.depth() >= 33 {
                        state.lock().unwrap().0.skipped += 1;
                    }
                    return WalkState::Continue;
                }
                if !kind.is_file() || !state.lock().unwrap().1.insert(path.to_path_buf()) {
                    return WalkState::Continue;
                }
                let relative = path
                    .strip_prefix(root)
                    .unwrap_or(path)
                    .to_string_lossy()
                    .replace('\\', "/");
                match mode {
                    Mode::Files => {
                        let candidate = relative.to_lowercase();
                        if normalized
                            .split_whitespace()
                            .all(|part| candidate.contains(part))
                        {
                            let mut state = state.lock().unwrap();
                            if state.0.files.len() < MAX_RESULTS {
                                state.0.files.push(FileMatch {
                                    path: path.to_string_lossy().into_owned(),
                                    relative,
                                    root: root.to_string_lossy().into_owned(),
                                });
                            }
                            if state.0.files.len() >= MAX_RESULTS {
                                state.0.truncated = true;
                                stopped.store(true, Ordering::Relaxed);
                                return WalkState::Quit;
                            }
                        }
                    }
                    Mode::Text { match_case } => {
                        let Some(text) = read_text(path) else {
                            state.lock().unwrap().0.skipped += 1;
                            return WalkState::Continue;
                        };
                        for (line, content) in text.lines().enumerate() {
                            if stopped.load(Ordering::Relaxed) || cancel.load(Ordering::Relaxed) {
                                return WalkState::Quit;
                            }
                            let found = if let Some(matcher) = text_match {
                                matcher(content)
                            } else if match_case {
                                content.contains(query)
                            } else {
                                content.to_lowercase().contains(&normalized)
                            };
                            if found {
                                let mut state = state.lock().unwrap();
                                if state.0.matches.len() < MAX_RESULTS {
                                    state.0.matches.push(TextMatch {
                                        path: path.to_string_lossy().into_owned(),
                                        relative: relative.clone(),
                                        line: line + 1,
                                        preview: excerpt(content, query, match_case),
                                    });
                                }
                                if state.0.matches.len() >= MAX_RESULTS {
                                    state.0.truncated = true;
                                    stopped.store(true, Ordering::Relaxed);
                                    return WalkState::Quit;
                                }
                            }
                        }
                    }
                }
                WalkState::Continue
            })
        });
    }
    results = state.into_inner().unwrap().0;
    results.cancelled = cancel.load(Ordering::Relaxed);
    // Parallel discovery order must not make ordinary result ordering jump around.
    results.matches.sort_by(|a, b| {
        a.relative
            .cmp(&b.relative)
            .then_with(|| a.line.cmp(&b.line))
    });
    results.files.sort_by(|a, b| {
        a.relative
            .len()
            .cmp(&b.relative.len())
            .then_with(|| a.relative.cmp(&b.relative))
    });
    results
}

fn read_text(path: &Path) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    if file.metadata().ok()?.len() > MAX_FILE_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > MAX_FILE_BYTES || bytes.contains(&0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn excerpt(content: &str, query: &str, match_case: bool) -> String {
    let chars: Vec<char> = content.chars().collect();
    if chars.len() <= 240 {
        return content.trim().into();
    }
    // Match on character boundaries, including Unicode case folding that changes byte lengths.
    let normalized = if match_case {
        query.into()
    } else {
        query.to_lowercase()
    };
    let position = (0..chars.len())
        .find(|index| {
            let candidate: String = chars[*index..]
                .iter()
                .take(query.chars().count() + 2)
                .collect();
            if match_case {
                candidate.starts_with(&normalized)
            } else {
                candidate.to_lowercase().starts_with(&normalized)
            }
        })
        .unwrap_or(0);
    let start = position.saturating_sub(50);
    let end = (start + 240).min(chars.len());
    format!(
        "{}{}{}",
        if start > 0 { "…" } else { "" },
        chars[start..end].iter().collect::<String>(),
        if end < chars.len() { "…" } else { "" }
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "octode-search-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(path.join("app")).unwrap();
            fs::create_dir_all(path.join("vendor")).unwrap();
            fs::write(
                path.join("app/WelcomeController.php"),
                "<?php\n// Ćao Laravel 👋\nreturn 'laravel';\n",
            )
            .unwrap();
            fs::write(path.join("vendor/ignored.php"), "Laravel").unwrap();
            Self(path)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn finds_files_with_multiple_case_insensitive_path_terms() {
        let fixture = Fixture::new();
        let found = search(
            std::slice::from_ref(&fixture.0),
            "APP controller",
            Mode::Files,
            &AtomicBool::new(false),
        );
        assert_eq!(found.files.len(), 1);
        assert_eq!(found.files[0].relative, "app/WelcomeController.php");
        assert!(found.files[0]
            .root
            .ends_with(fixture.0.file_name().unwrap().to_str().unwrap()));
    }
    #[test]
    fn searches_unicode_text_and_skips_generated_folders() {
        let fixture = Fixture::new();
        let found = search(
            std::slice::from_ref(&fixture.0),
            "laravel",
            Mode::Text { match_case: false },
            &AtomicBool::new(false),
        );
        assert_eq!(found.matches.len(), 2);
        assert_eq!(found.matches[0].line, 2);
        assert!(found.matches[0].preview.contains("Ćao"));
        assert!(found
            .matches
            .iter()
            .all(|item| !item.path.contains("vendor")));
    }
    #[test]
    fn supports_case_sensitive_search() {
        let fixture = Fixture::new();
        let found = search(
            std::slice::from_ref(&fixture.0),
            "Laravel",
            Mode::Text { match_case: true },
            &AtomicBool::new(false),
        );
        assert_eq!(found.matches.len(), 1);
    }
    #[test]
    fn skips_binary_and_large_files() {
        let fixture = Fixture::new();
        fs::write(fixture.0.join("binary"), b"Laravel\0binary").unwrap();
        fs::write(
            fixture.0.join("large"),
            vec![b'a'; MAX_FILE_BYTES as usize + 1],
        )
        .unwrap();
        let found = search(
            std::slice::from_ref(&fixture.0),
            "laravel",
            Mode::Text { match_case: false },
            &AtomicBool::new(false),
        );
        assert_eq!(found.matches.len(), 2);
        assert_eq!(found.skipped, 2);
    }
    #[test]
    fn cancels_before_scanning_and_bounds_results() {
        let fixture = Fixture::new();
        let cancelled = search(
            std::slice::from_ref(&fixture.0),
            "x",
            Mode::Files,
            &AtomicBool::new(true),
        );
        assert!(cancelled.cancelled);
        fs::write(
            fixture.0.join("many.txt"),
            "match\n".repeat(MAX_RESULTS + 1),
        )
        .unwrap();
        let found = search(
            std::slice::from_ref(&fixture.0),
            "match",
            Mode::Text { match_case: false },
            &AtomicBool::new(false),
        );
        assert_eq!(found.matches.len(), MAX_RESULTS);
        assert!(found.truncated);
    }
    #[test]
    fn centers_long_unicode_lines_near_the_match() {
        let content = format!("{} needle {}", "Ć".repeat(300), "👋".repeat(300));
        let preview = excerpt(&content, "needle", false);
        assert!(preview.contains("needle"));
        assert!(preview.starts_with('…'));
        assert!(preview.chars().count() <= 242);
    }
    #[cfg(unix)]
    #[test]
    fn does_not_follow_symlinks() {
        let fixture = Fixture::new();
        std::os::unix::fs::symlink(&fixture.0, fixture.0.join("loop")).unwrap();
        let found = search(
            std::slice::from_ref(&fixture.0),
            "controller",
            Mode::Files,
            &AtomicBool::new(false),
        );
        assert_eq!(found.files.len(), 1);
        assert!(!found.truncated);
    }
    #[test]
    fn parallel_roots_keep_hidden_files_deduplicate_and_bound_combined_results() {
        let fixture = Fixture::new();
        fs::write(fixture.0.join(".env"), "needle").unwrap();
        for index in 0..250 {
            fs::write(fixture.0.join(format!("match-{index}.txt")), "needle").unwrap();
        }
        let found = search(
            &[fixture.0.clone(), fixture.0.join("app")],
            "needle",
            Mode::Text { match_case: true },
            &AtomicBool::new(false),
        );
        assert_eq!(found.matches.len(), MAX_RESULTS);
        assert!(found.truncated);
        let found = search(
            &[fixture.0.clone(), fixture.0.join("app")],
            "controller",
            Mode::Files,
            &AtomicBool::new(false),
        );
        assert_eq!(found.files.len(), 1);
        let found = search(
            std::slice::from_ref(&fixture.0),
            ".env",
            Mode::Files,
            &AtomicBool::new(false),
        );
        assert_eq!(found.files.len(), 1);
    }
}
