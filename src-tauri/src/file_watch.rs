//! Notifications are hints: callers still verify disk contents before changing drafts.
use crate::projects::Store;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State, WebviewWindow};

const BATCH_DELAY: Duration = Duration::from_millis(250);
const MAX_PATHS: usize = 1024;

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    subscription_id: String,
    paths: BTreeSet<String>,
    rescan: bool,
    failed: bool,
    git_changed: bool,
    branch_changed: bool,
}

struct Subscription {
    _watcher: RecommendedWatcher,
    stopped: Arc<AtomicBool>,
    signal: mpsc::SyncSender<()>,
}
impl Drop for Subscription {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
        let _ = self.signal.try_send(());
    }
}

#[derive(Default)]
pub struct FileWatches(Mutex<HashMap<(String, String), Subscription>>);
impl FileWatches {
    pub fn close_window(&self, owner: &str) {
        if let Ok(mut subscriptions) = self.0.lock() {
            subscriptions.retain(|(window, _), _| window != owner);
        }
    }
}

fn git_metadata(path: &Path, git_dirs: &[PathBuf]) -> Option<bool> {
    git_dirs.iter().find_map(|directory| {
        let relative = path.strip_prefix(directory).ok()?;
        let name = relative.to_string_lossy().replace('\\', "/");
        if name.ends_with(".lock") {
            return None;
        }
        match name.as_str() {
            "HEAD" | "config" | "packed-refs" | "commondir" | "gitdir" | "" => Some(true),
            "index" | "MERGE_HEAD" | "CHERRY_PICK_HEAD" | "REBASE_HEAD" => Some(false),
            _ if name == "refs" || name.starts_with("refs/") || name.starts_with("worktrees/") => {
                Some(true)
            }
            _ => None,
        }
    })
}

fn collect(
    changes: &mut Changes,
    event: notify::Result<Event>,
    roots: &[PathBuf],
    git_dirs: &[PathBuf],
) {
    let event = match event {
        Ok(event) => event,
        Err(_) => {
            changes.rescan = true;
            changes.failed = true;
            return;
        }
    };
    if event.need_rescan() || matches!(event.kind, EventKind::Other | EventKind::Any) {
        changes.rescan = true;
    }
    if matches!(event.kind, EventKind::Access(_)) {
        return;
    }
    for path in event.paths {
        if roots.contains(&path)
            && matches!(
                event.kind,
                EventKind::Remove(_)
                    | EventKind::Create(_)
                    | EventKind::Modify(notify::event::ModifyKind::Name(_))
            )
        {
            changes.rescan = true;
            changes.failed = true;
        }
        // Reading Git status can create index.lock; observing it must not cause a loop.
        if let Some(branch) = git_metadata(&path, git_dirs) {
            changes.git_changed = true;
            changes.branch_changed |= branch;
            continue;
        }
        if git_dirs.iter().any(|directory| path.starts_with(directory)) {
            continue;
        }
        if !roots
            .iter()
            .any(|root| path.starts_with(root) || root.starts_with(&path))
        {
            continue;
        }
        if path.file_name().is_some_and(|name| {
            let name = name.to_string_lossy();
            name.starts_with(".octode-") && name.ends_with(".tmp")
        }) {
            continue;
        }
        if changes.paths.len() < MAX_PATHS {
            changes.paths.insert(path.to_string_lossy().into_owned());
        } else {
            changes.rescan = true;
        }
        changes.git_changed = true;
    }
}

fn start(
    roots: Vec<String>,
    subscription_id: String,
    emit: impl Fn(Changes) + Send + 'static,
) -> Result<Subscription, String> {
    let roots = roots
        .iter()
        .map(|root| Path::new(root).canonicalize().map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    // Worktrees and projects inside a repository can have Git metadata outside their roots.
    let mut git_dirs = BTreeSet::new();
    for root in &roots {
        if let Ok(output) = std::process::Command::new("git")
            .arg("-C")
            .arg(root)
            .args([
                "rev-parse",
                "--path-format=absolute",
                "--git-dir",
                "--git-common-dir",
            ])
            .output()
        {
            if output.status.success() {
                for path in String::from_utf8_lossy(&output.stdout).lines() {
                    if let Ok(path) = Path::new(path).canonicalize() {
                        git_dirs.insert(path);
                    }
                }
            }
        }
        // Classify events from a repository initialized after watching begins too.
        git_dirs.insert(root.join(".git"));
    }
    let git_dirs: Vec<_> = git_dirs.into_iter().collect();
    let pending = Arc::new(Mutex::new(Changes::default()));
    let (signal, receiver) = mpsc::sync_channel(1);
    let stopped = Arc::new(AtomicBool::new(false));
    let mut watcher = {
        let pending = pending.clone();
        let signal = signal.clone();
        let roots = roots.clone();
        let git_dirs = git_dirs.clone();
        notify::recommended_watcher(move |event| {
            if let Ok(mut pending) = pending.lock() {
                collect(&mut pending, event, &roots, &git_dirs);
            }
            let _ = signal.try_send(());
        })
        .map_err(|e| e.to_string())?
    };
    let mut recursive = roots.clone();
    recursive.extend(git_dirs.into_iter().filter(|path| path.is_dir()));
    recursive.sort();
    recursive.dedup();
    let covered = recursive.clone();
    recursive.retain(|path| {
        !covered
            .iter()
            .any(|other| path != other && path.starts_with(other))
    });
    for path in &recursive {
        watcher
            .watch(path, RecursiveMode::Recursive)
            .map_err(|e| e.to_string())?;
    }
    // Also detect removal/recreation or replacement of a watched root directory.
    let parents: BTreeSet<_> = roots
        .iter()
        .filter_map(|root| root.parent().map(Path::to_path_buf))
        .collect();
    for parent in parents {
        if !recursive.iter().any(|root| parent.starts_with(root)) {
            watcher
                .watch(&parent, RecursiveMode::NonRecursive)
                .map_err(|e| e.to_string())?;
        }
    }
    let worker_stopped = stopped.clone();
    std::thread::Builder::new()
        .name("octode-file-events".into())
        .spawn(move || {
            while receiver.recv().is_ok() {
                if worker_stopped.load(Ordering::Acquire) {
                    break;
                }
                let deadline = Instant::now() + BATCH_DELAY;
                while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
                    if receiver.recv_timeout(remaining).is_err() {
                        break;
                    }
                    if worker_stopped.load(Ordering::Acquire) {
                        return;
                    }
                }
                if worker_stopped.load(Ordering::Acquire) {
                    break;
                }
                let Ok(mut pending) = pending.lock() else {
                    break;
                };
                let mut changes = std::mem::take(&mut *pending);
                drop(pending);
                if changes.paths.is_empty() && !changes.rescan && !changes.git_changed {
                    continue;
                }
                changes.subscription_id = subscription_id.clone();
                emit(changes);
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(Subscription {
        _watcher: watcher,
        stopped,
        signal,
    })
}

#[tauri::command]
pub async fn watch_project_files(
    window: WebviewWindow,
    store: State<'_, Store>,
    project_id: String,
    subscription_id: String,
) -> Result<(), String> {
    crate::require_project(&window, &project_id)?;
    if subscription_id.is_empty() || subscription_id.len() > 128 {
        return Err("Invalid file subscription".into());
    }
    let roots = store.get(&project_id)?.roots;
    tauri::async_runtime::spawn_blocking(move || {
        let watches = window.state::<FileWatches>();
        let mut subscriptions = watches.0.lock().map_err(|e| e.to_string())?;
        if subscriptions.len() >= 128 {
            return Err("Too many file subscriptions".into());
        }
        let key = (window.label().to_owned(), subscription_id.clone());
        let target = window.clone();
        let subscription = start(roots, subscription_id, move |changes| {
            let _ = target.emit("octode-files-changed", changes);
        })?;
        subscriptions.insert(key, subscription);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn unwatch_project_files(
    window: WebviewWindow,
    watches: State<'_, FileWatches>,
    subscription_id: String,
) -> Result<(), String> {
    watches
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&(window.label().to_owned(), subscription_id));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{CreateKind, ModifyKind};

    #[test]
    fn filters_git_locks_but_keeps_branch_and_worktree_updates() {
        let roots = vec![PathBuf::from("/repo")];
        let git = vec![PathBuf::from("/repo/.git")];
        let mut pending = Changes::default();
        for path in [
            "/repo/.git/index.lock",
            "/repo/.git/objects/ab/123",
            "/sibling/file",
            "/repo/.octode-1.tmp",
        ] {
            collect(
                &mut pending,
                Ok(Event::new(EventKind::Create(CreateKind::File)).add_path(path.into())),
                &roots,
                &git,
            );
        }
        assert!(pending.paths.is_empty());
        assert!(!pending.git_changed);
        collect(
            &mut pending,
            Ok(Event::new(EventKind::Modify(ModifyKind::Any)).add_path("/repo/.git/HEAD".into())),
            &roots,
            &git,
        );
        assert!(pending.branch_changed);
        collect(
            &mut pending,
            Ok(Event::new(EventKind::Create(CreateKind::File)).add_path("/repo/src/new.ts".into())),
            &roots,
            &git,
        );
        assert!(pending.paths.contains("/repo/src/new.ts"));
    }

    #[test]
    fn bounds_event_batches_and_requests_reconciliation_on_errors() {
        let mut pending = Changes::default();
        for index in 0..MAX_PATHS + 5 {
            collect(
                &mut pending,
                Ok(Event::new(EventKind::Create(CreateKind::File))
                    .add_path(format!("/repo/{index}").into())),
                &["/repo".into()],
                &[],
            );
        }
        assert_eq!(pending.paths.len(), MAX_PATHS);
        assert!(pending.rescan);
        collect(
            &mut pending,
            Err(notify::Error::generic("lost events")),
            &[],
            &[],
        );
        assert!(pending.failed);
    }
    #[test]
    fn native_stream_reports_external_writes_atomic_saves_and_deletions() {
        let directory = std::env::temp_dir().join(format!("octode-watch-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&directory).unwrap();
        let canonical = directory.canonicalize().unwrap();
        let file = canonical.join("file.txt");
        std::fs::write(&file, "before").unwrap();
        let (sender, receiver) = mpsc::channel();
        let subscription = start(
            vec![canonical.to_string_lossy().into_owned()],
            "test".into(),
            move |changes| {
                let _ = sender.send(changes);
            },
        )
        .unwrap();
        let observed = |path: &Path| {
            let deadline = Instant::now() + Duration::from_secs(8);
            while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
                let changes = receiver
                    .recv_timeout(remaining)
                    .expect("native notification missing");
                if changes.rescan || changes.paths.contains(path.to_string_lossy().as_ref()) {
                    return;
                }
            }
            panic!("notification did not include the changed path");
        };
        std::fs::write(&file, "external edit").unwrap();
        observed(&file);
        let replacement = canonical.join("replacement.txt");
        std::fs::write(&replacement, "atomic save").unwrap();
        std::fs::rename(&replacement, &file).unwrap();
        observed(&file);
        std::fs::remove_file(&file).unwrap();
        observed(&file);
        drop(subscription);
        std::fs::remove_dir_all(&directory).unwrap();
    }
    #[test]
    fn git_refresh_does_not_create_a_notification_loop() {
        let directory =
            std::env::temp_dir().join(format!("octode-watch-git-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&directory).unwrap();
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .arg("-C")
                .arg(&directory)
                .args(args)
                .output()
                .unwrap();
            assert!(output.status.success());
        };
        git(&["init", "--quiet"]);
        std::fs::write(directory.join("tracked.txt"), "tracked\n").unwrap();
        git(&["add", "tracked.txt"]);
        let (sender, receiver) = mpsc::channel();
        let target = directory.clone();
        let subscription = start(
            vec![directory.to_string_lossy().into_owned()],
            "git-test".into(),
            move |changes| {
                if changes.git_changed || changes.rescan {
                    let _ = std::process::Command::new("git")
                        .arg("-C")
                        .arg(&target)
                        .args(["status", "--porcelain"])
                        .output();
                    let _ = sender.send(changes.branch_changed);
                }
            },
        )
        .unwrap();
        git(&["symbolic-ref", "HEAD", "refs/heads/notification-qa"]);
        assert!(receiver.recv_timeout(Duration::from_secs(8)).unwrap());
        let mut followups = 0;
        while receiver.recv_timeout(Duration::from_secs(2)).is_ok() {
            followups += 1;
            assert!(
                followups < 4,
                "Git status caused a repeating notification loop"
            );
        }
        drop(subscription);
        std::fs::remove_dir_all(&directory).unwrap();
    }
}
