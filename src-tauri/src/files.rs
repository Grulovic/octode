use crate::file_core;
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub struct FileEntry {
    name: String,
    path: String,
    directory: bool,
}

pub fn list(path: &Path) -> Result<Vec<FileEntry>, String> {
    file_core::list(path).map(|entries| {
        entries
            .into_iter()
            .map(|entry| FileEntry {
                name: entry.name,
                path: entry.path,
                directory: entry.directory,
            })
            .collect()
    })
}
pub use file_core::{read, save};

#[derive(Serialize)]
pub struct LocalFileDetails {
    #[serde(flatten)]
    entry: FileEntry,
    modified: Option<u64>,
    size: Option<u64>,
    mode: Option<u32>,
}

pub fn local_details(path: &Path) -> Result<Vec<LocalFileDetails>, String> {
    Ok(list(path)?
        .into_iter()
        .map(|entry| {
            let metadata = std::fs::symlink_metadata(&entry.path).ok();
            let modified = metadata
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|t| t.as_secs());
            #[cfg(unix)]
            let mode = metadata.as_ref().map(std::os::unix::fs::MetadataExt::mode);
            #[cfg(not(unix))]
            let mode = None;
            LocalFileDetails {
                size: metadata.map(|m| m.len()),
                modified,
                mode,
                entry,
            }
        })
        .collect())
}
