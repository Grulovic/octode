//! Read-only, bounded log discovery and tailing over the authenticated SFTP session.
use crate::ssh::Session;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSource {
    pub id: String,
    pub name: String,
    pub path: String,
}
#[derive(Deserialize, Serialize)]
pub struct Cursor {
    path: String,
    offset: u64,
    anchor: Vec<u8>,
}
#[derive(Serialize)]
pub struct Chunk {
    cursor: Cursor,
    bytes: Vec<u8>,
    reset: bool,
    skipped: bool,
}
#[derive(Serialize)]
pub struct Discovery {
    sources: Vec<LogSource>,
    warnings: Vec<String>,
}
fn pattern(name: &str, pattern: &str) -> bool {
    match pattern.split_once('*') {
        Some((start, end)) => name.starts_with(start) && name.ends_with(end),
        None => name == pattern,
    }
}
fn validate(path: &str) -> Result<(), String> {
    if path.is_empty() || path.len() > 4096 || path.chars().any(char::is_control) {
        return Err("Enter a valid remote log path".into());
    }
    let (dir, file) = path.rsplit_once('/').unwrap_or((".", path));
    if dir.contains('*') || file.matches('*').count() > 1 {
        return Err("Use at most one wildcard, in the filename only".into());
    }
    Ok(())
}
impl Session {
    pub async fn discover_logs(&self, root: &str) -> Result<Discovery, String> {
        let sftp = self.sftp().await?;
        let home = sftp
            .canonicalize(".")
            .await
            .map_err(|_| "Could not locate remote home")?;
        let mut queue: std::collections::VecDeque<(String, usize)> = [
            ("/var/log/apache2".into(), 0),
            ("/var/log/httpd".into(), 0),
            ("/var/log/nginx".into(), 0),
            ("/var/log/supervisor".into(), 0),
            ("/var/log/php".into(), 0),
            ("/var/log/php-fpm".into(), 0),
            ("/var/log".into(), 0),
            ("/var/www".into(), 3),
            ("/srv/www".into(), 3),
            (home, 3),
        ]
        .into();
        if !root.trim().is_empty() {
            validate(root)?;
            queue.push_front((root.into(), 3));
        }
        let mut seen = std::collections::HashSet::new();
        let mut paths = std::collections::BTreeSet::new();
        let mut warnings = vec![];
        let mut scanned = 0;
        while let Some((dir, depth)) = queue.pop_front() {
            if !seen.insert(dir.clone()) {
                continue;
            }
            if scanned >= 100 {
                warnings.push(
                    "Scan limited to 100 directories. Set a project folder to narrow discovery."
                        .into(),
                );
                break;
            }
            scanned += 1;
            let entries = match sftp.read_dir(&dir).await {
                Ok(entries) => entries,
                Err(_) => {
                    if !root.is_empty() && dir == root {
                        warnings.push(
                            "The project folder is unavailable or permission was denied.".into(),
                        );
                    }
                    continue;
                }
            };
            for entry in entries.take(2000) {
                let name = entry.file_name();
                if name == "." || name == ".." {
                    continue;
                }
                let path = format!("{}/{name}", dir.trim_end_matches('/'));
                if entry.file_type().is_file()
                    && (name.ends_with(".log") || name == "error_log" || name == "access_log")
                    && (dir != "/var/log"
                        || name.starts_with("php")
                        || name.contains("apache")
                        || name.contains("nginx")
                        || name.contains("supervisor"))
                {
                    let path = if name.starts_with("laravel-") && name.ends_with(".log") {
                        format!("{}/laravel-*.log", dir.trim_end_matches('/'))
                    } else {
                        path
                    };
                    paths.insert(path);
                    if paths.len() >= 200 {
                        warnings.push("Discovery limited to 200 sources.".into());
                        queue.clear();
                        break;
                    }
                } else if entry.file_type().is_dir()
                    && !name.starts_with('.')
                    && !["vendor", "node_modules", "target", "cache"].contains(&name.as_str())
                {
                    if name == "storage" {
                        queue.push_back((format!("{path}/logs"), 0));
                    } else if depth > 0 {
                        queue.push_back((path, depth - 1));
                    }
                }
            }
        }
        Ok(Discovery {
            sources: paths
                .into_iter()
                .map(|path| LogSource {
                    id: uuid::Uuid::new_v4().to_string(),
                    name: if path.contains("laravel") {
                        "Laravel".into()
                    } else {
                        path.rsplit('/').next().unwrap_or("Log").into()
                    },
                    path,
                })
                .collect(),
            warnings,
        })
    }
    pub async fn read_log(&self, path: &str, cursor: Option<Cursor>) -> Result<Chunk, String> {
        validate(path)?;
        let sftp = self.sftp().await?;
        let resolved = if path.contains('*') {
            let (dir, file) = path.rsplit_once('/').unwrap_or((".", path));
            let entries = sftp
                .read_dir(dir)
                .await
                .map_err(|_| "Log folder unavailable or permission denied")?;
            let latest = entries
                .take(10000)
                .filter(|e| e.file_type().is_file() && pattern(&e.file_name(), file))
                .max_by_key(|e| (e.metadata().mtime.unwrap_or(0), e.file_name()))
                .ok_or("No files match this log source")?;
            format!("{}/{}", dir.trim_end_matches('/'), latest.file_name())
        } else {
            path.into()
        };
        let mut file = sftp
            .open(&resolved)
            .await
            .map_err(|_| "Log file unavailable or permission denied")?;
        let size = sftp
            .metadata(&resolved)
            .await
            .map_err(|_| "Could not read log size")?
            .size
            .ok_or("Log size unavailable")?;
        let mut reset = cursor
            .as_ref()
            .is_some_and(|c| c.path != resolved || c.offset > size || c.anchor.len() > 64);
        if let Some(c) = cursor.as_ref().filter(|_| !reset) {
            file.seek(std::io::SeekFrom::Start(
                c.offset.saturating_sub(c.anchor.len() as u64),
            ))
            .await
            .map_err(|_| "Could not seek log")?;
            let mut anchor = vec![0; c.anchor.len()];
            if file.read_exact(&mut anchor).await.is_err() || anchor != c.anchor {
                reset = true;
            }
        }
        let start = if reset || cursor.is_none() {
            size.saturating_sub(64 * 1024)
        } else {
            cursor.as_ref().unwrap().offset.min(size)
        };
        // Stay near live output on very busy files instead of accumulating an unbounded backlog.
        let offset = start.max(size.saturating_sub(128 * 1024));
        file.seek(std::io::SeekFrom::Start(offset))
            .await
            .map_err(|_| "Could not seek log")?;
        let mut bytes = vec![];
        (&mut file)
            .take((size - offset).min(128 * 1024))
            .read_to_end(&mut bytes)
            .await
            .map_err(|_| "Could not read log")?;
        let end = offset + bytes.len() as u64;
        file.seek(std::io::SeekFrom::Start(end.saturating_sub(64)))
            .await
            .map_err(|_| "Could not seek log")?;
        let mut anchor = vec![0; end.min(64) as usize];
        file.read_exact(&mut anchor)
            .await
            .map_err(|_| "Log changed while reading; retry Watch")?;
        Ok(Chunk {
            cursor: Cursor {
                path: resolved,
                offset: end,
                anchor,
            },
            bytes,
            reset,
            skipped: offset > start || (cursor.is_none() && offset > 0),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn patterns_and_paths_are_restricted() {
        assert!(pattern("laravel-2026-12-01.log", "laravel-*.log"));
        assert!(!pattern("laravel.log.gz", "laravel-*.log"));
        assert!(validate("/var/www/a b/storage/logs/laravel-*.log").is_ok());
        assert!(validate("/var/*/logs/*.log").is_err());
        assert!(validate("/var/log/a\n.log").is_err());
    }
}
