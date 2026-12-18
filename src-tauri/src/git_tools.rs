use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Default)]
pub struct GitLocks {
    locks: Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>,
    metadata: Mutex<HashMap<PathBuf, (MetadataKey, SnapshotMetadata)>>,
}
impl GitLocks {
    pub fn repository(&self, path: &Path) -> Result<Arc<Mutex<()>>, String> {
        Ok(self
            .locks
            .lock()
            .map_err(|e| e.to_string())?
            .entry(path.to_path_buf())
            .or_default()
            .clone())
    }
}
#[cfg(test)]
thread_local! { static GIT_COMMANDS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }
struct ResultOutput {
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    ok: bool,
}
fn output(root: &Path, args: &[&str]) -> Result<ResultOutput, String> {
    output_input(root, args, None)
}
fn output_input(
    root: &Path,
    args: &[&str],
    input: Option<Vec<u8>>,
) -> Result<ResultOutput, String> {
    #[cfg(test)]
    GIT_COMMANDS.with(|count| count.set(count.get() + 1));
    let mut command = Command::new("git");
    let cloning = args.starts_with(&["clone"]);
    command
        .arg("--no-pager")
        .arg("-c")
        .arg("color.ui=false")
        .arg("-c")
        .arg("core.quotepath=false")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_OPTIONAL_LOCKS", "0")
        // Stash pathspecs use explicit :(literal) prefixes. Literal mode breaks its
        // internal cleanup of untracked directories, leaving saved files behind.
        .env("GIT_LITERAL_PATHSPECS", if args.starts_with(&["stash", "push"]) { "0" } else { "1" })
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if cloning {
        // Do not let a pasted URL select Git's ext transport or a remote helper.
        command.env("GIT_ALLOW_PROTOCOL", "https:http:ssh:git:file");
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start Git; install Git and check PATH")?;
    if let Some(input) = input {
        let mut stdin = child.stdin.take().ok_or("Git input unavailable")?;
        std::thread::spawn(move || {
            let _ = stdin.write_all(&input);
        });
    }
    let stdout = child.stdout.take().ok_or("Git stdout unavailable")?;
    let stderr = child.stderr.take().ok_or("Git stderr unavailable")?;
    let collect = |reader: Box<dyn Read + Send>| {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut data = Vec::new();
            let result = reader
                .take(4 * 1024 * 1024 + 1)
                .read_to_end(&mut data)
                .map(|_| data);
            let _ = tx.send(result);
        });
        rx
    };
    let out = collect(Box::new(stdout));
    let err = collect(Box::new(stderr));
    let started = Instant::now();
    let timeout = Duration::from_secs(if cloning { 600 } else { 90 });
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() > timeout {
            #[cfg(unix)]
            {
                let _ = Command::new("/bin/kill")
                    .args(["-TERM", &format!("-{}", child.id())])
                    .status();
            }
            let _ = child.kill();
            let _ = child.wait();
            return Err(if cloning {
                "Git clone timed out. Check the network connection and try again.".into()
            } else {
                "Git timed out. Refresh and verify the result before retrying.".into()
            });
        }
        std::thread::sleep(Duration::from_millis(15));
    };
    let read = |receiver: mpsc::Receiver<std::io::Result<Vec<u8>>>| -> Result<Vec<u8>, String> {
        let bytes = receiver
            .recv_timeout(Duration::from_secs(2))
            .map_err(|_| "Git output did not close; inspect the repository before retrying")?
            .map_err(|e| e.to_string())?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err("Git output exceeds 4 MB; narrow the selection or use the terminal".into());
        }
        Ok(bytes)
    };
    Ok(ResultOutput {
        stdout: read(out)?,
        stderr: read(err)?,
        ok: status.success(),
    })
}
fn run(root: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let result = output(root, args)?;
    if result.ok {
        Ok(result.stdout)
    } else {
        Err(String::from_utf8_lossy(&result.stderr)
            .trim()
            .chars()
            .take(2000)
            .collect::<String>())
    }
}
fn string(root: &Path, args: &[&str]) -> Result<String, String> {
    String::from_utf8(run(root, args)?)
        .map_err(|_| "This repository contains non-UTF-8 names or content".into())
}

pub fn clone_repository(source: &str, parent: &Path, name: &str) -> Result<String, String> {
    use std::{fs, io::ErrorKind};

    let source = source.trim();
    if source.is_empty() || source.starts_with('-') || source.chars().any(char::is_control) {
        return Err("Enter a Git repository URL or an absolute local path.".into());
    }
    let name = name.trim();
    let mut components = Path::new(name).components();
    if !matches!(components.next(), Some(Component::Normal(part)) if part == name)
        || components.next().is_some()
        || name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
    {
        return Err("Enter a single folder name.".into());
    }
    if !parent.is_absolute() {
        return Err("Choose an existing parent folder.".into());
    }
    let parent = parent
        .canonicalize()
        .map_err(|error| format!("Could not open the parent folder. {error}"))?;
    let destination = parent.join(name);
    let path = destination.to_str().ok_or("The destination path must use UTF-8.")?;
    // Creating the destination exclusively rejects existing folders and symlinks
    // and prevents two simultaneous clones from writing to the same location.
    fs::create_dir(&destination).map_err(|error| {
        if error.kind() == ErrorKind::AlreadyExists {
            "A file or folder with this name already exists. Choose another name.".into()
        } else {
            format!("Could not create the destination folder. {error}")
        }
    })?;

    let result = output(
        &parent,
        &["clone", "--no-local", "--no-recurse-submodules", "--", source, path],
    )
    .and_then(|result| {
        if result.ok {
            return Ok(path.to_owned());
        }
        // Git can include credentials from URLs or helpers in its diagnostics.
        let stderr = String::from_utf8_lossy(&result.stderr).to_ascii_lowercase();
        let message = if stderr.contains("host key verification failed") {
            "Git could not verify the SSH host key. Verify the host with SSH and try again."
        } else if ["permission denied", "authentication", "could not read username", "publickey"]
            .iter()
            .any(|reason| stderr.contains(reason))
        {
            "Git could not authenticate. Check repository access and your Git credential helper or SSH key."
        } else if stderr.contains("transport") && stderr.contains("not allowed") {
            "This Git transport is unsupported. Use an HTTPS or SSH URL or a local repository."
        } else {
            "Git could not clone the repository. Check the URL, repository access, and network connection."
        };
        Err(message.into())
    });
    if result.is_err() {
        // Git cleans up failed clones. Remove the reservation only if still empty.
        let _ = fs::remove_dir(&destination);
    }
    result
}
pub fn root(project_root: &Path) -> Result<PathBuf, String> {
    let root = PathBuf::from(string(project_root, &["rev-parse", "--show-toplevel"])?.trim());
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    if root != project_root {
        return Err("Select the repository root as a project folder to use Git actions".into());
    }
    Ok(root)
}

pub fn search_paths(path: &Path) -> Result<Option<std::collections::HashSet<PathBuf>>, String> {
    let top = match string(path, &["rev-parse", "--show-toplevel"]) {
        Ok(top) => PathBuf::from(top.trim()),
        Err(_) => return Ok(None),
    };
    let output = run(
        path,
        &[
            "ls-files",
            "--cached",
            "--others",
            "--exclude-standard",
            "--full-name",
            "-z",
        ],
    )?;
    let mut paths = std::collections::HashSet::new();
    for name in output
        .split(|byte| *byte == 0)
        .filter(|name| !name.is_empty())
    {
        let name =
            std::str::from_utf8(name).map_err(|_| "Non-UTF-8 filenames cannot be searched")?;
        let file = top.join(name);
        if file.starts_with(path) {
            paths.insert(file.clone());
            let mut parent = file.parent();
            while let Some(directory) = parent {
                if !directory.starts_with(path) {
                    break;
                }
                paths.insert(directory.to_path_buf());
                parent = directory.parent();
            }
        }
    }
    Ok(Some(paths))
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: String,
    pub original_path: Option<String>,
    pub index: String,
    pub worktree: String,
    pub conflict: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub branch: String,
    pub head: String,
    pub entries: Vec<Entry>,
    pub branches: Vec<String>,
    pub remote_branches: Vec<RemoteBranch>,
    pub tracking: Option<Tracking>,
    pub remotes: Vec<String>,
    pub staged_revision: String,
    pub merging: bool,
    pub rebasing: bool,
    pub cherry_picking: bool,
    pub history_has_more: bool,
    pub history: Vec<Commit>,
    pub stashes: Vec<Stash>,
    pub reverting: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tracking {
    pub name: String,
    pub reference: String,
    pub remote: String,
    pub remote_ref: String,
    pub ahead: Option<u64>,
    pub behind: Option<u64>,
    pub gone: bool,
}
fn tracking(root: &Path, branch: &str) -> Result<Option<Tracking>, String> {
    if branch == "Detached HEAD" {
        return Ok(None);
    }
    let reference = format!("refs/heads/{branch}");
    let refs = string(
        root,
        &[
            "for-each-ref",
            "--format=%(refname)%09%(upstream)%09%(upstream:short)%09%(upstream:remotename)%09%(upstream:remoteref)",
            &reference,
        ],
    )?;
    let Some((upstream, name, remote, remote_ref)) = refs.lines().find_map(|line| {
        let mut fields = line.split('\t');
        (fields.next()? == reference).then_some(())?;
        let upstream = fields.next()?;
        let name = fields.next()?;
        let remote = fields.next()?;
        let remote_ref = fields.next()?;
        (!upstream.is_empty()).then_some((upstream, name, remote, remote_ref))
    }) else {
        return Ok(None);
    };
    let gone = !output(root, &["rev-parse", "--verify", "--quiet", upstream])?.ok;
    let counts = if gone {
        None
    } else {
        revision_counts(root, "HEAD", upstream).ok()
    };
    Ok(Some(Tracking {
        name: name.into(),
        reference: upstream.into(),
        remote: remote.into(),
        remote_ref: remote_ref.into(),
        ahead: counts.map(|(ahead, _)| ahead),
        behind: counts.map(|(_, behind)| behind),
        gone,
    }))
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteBranch {
    pub name: String,
    pub local_name: String,
}
#[derive(Serialize)]
pub struct Stash {
    pub reference: String,
    pub hash: String,
    pub subject: String,
}
fn stashes(root: &Path) -> Result<Vec<Stash>, String> {
    let text = string(root, &["stash", "list", "--format=%gd%x00%H%x00%gs"])?;
    Ok(text
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(3, '\0');
            Some(Stash {
                reference: parts.next()?.into(),
                hash: parts.next()?.into(),
                subject: parts.next()?.into(),
            })
        })
        .collect())
}
#[derive(Clone, Serialize)]
pub struct Commit {
    hash: String,
    parents: Vec<String>,
    references: String,
    subject: String,
    author: String,
    date: String,
}
const HISTORY_PAGE: usize = 30;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub commits: Vec<Commit>,
    pub has_more: bool,
}

fn is_commit_hash(hash: &str) -> bool {
    matches!(hash.len(), 40 | 64) && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn commit_at(root: &Path, reference: &str) -> Result<String, String> {
    Ok(string(
        root,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{reference}^{{commit}}"),
        ],
    )?
    .trim()
    .into())
}

pub fn history(
    root: &Path,
    head: &str,
    exclude: Option<&str>,
    offset: usize,
    query: &str,
) -> Result<HistoryPage, String> {
    if !is_commit_hash(head) || exclude.is_some_and(|hash| !is_commit_hash(hash)) {
        return Err("Choose a commit or branch before loading history".into());
    }
    if query.len() > 1024 || query.contains('\0') {
        return Err("Enter a search of up to 1024 bytes".into());
    }
    let query = query.trim();
    let mut start = head.to_string();
    let mut grep = format!("--grep={query}");
    if (4..=64).contains(&query.len()) && query.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        if let Ok(hash) = commit_at(root, &query.to_ascii_lowercase()) {
            if hash.starts_with(&query.to_ascii_lowercase())
                && output(root, &["merge-base", "--is-ancestor", &hash, head])?.ok
            {
                start = hash;
                // Include the matching commit only, even when it has parents.
                grep.clear();
            }
        }
    }
    let max_count = format!(
        "--max-count={}",
        if grep.is_empty() { 1 } else { HISTORY_PAGE + 1 }
    );
    let skip = format!("--skip={offset}");
    let exclusion = exclude.map(|hash| format!("^{hash}"));
    let mut args = vec![
        "log",
        "--no-show-signature",
        "-z",
        "--topo-order",
        "--decorate=short",
        "--format=%H%x00%s%x00%an%x00%aI%x00%P%x00%D",
        &max_count,
        &skip,
    ];
    if !query.is_empty() && !grep.is_empty() {
        args.extend(["--fixed-strings", "--regexp-ignore-case", &grep]);
    }
    args.push(&start);
    if let Some(exclusion) = &exclusion {
        args.push(exclusion);
    }
    args.push("--");
    let text = string(root, &args)?;
    let fields: Vec<_> = text.split('\0').collect();
    let mut commits: Vec<_> = fields
        .chunks_exact(6)
        .map(|field| Commit {
            hash: field[0].into(),
            subject: field[1].into(),
            author: field[2].into(),
            date: field[3].into(),
            parents: field[4].split_whitespace().map(String::from).collect(),
            references: field[5].into(),
        })
        .collect();
    let has_more = commits.len() > HISTORY_PAGE;
    commits.truncate(HISTORY_PAGE);
    Ok(HistoryPage { commits, has_more })
}

fn revision_counts(root: &Path, base: &str, target: &str) -> Result<(u64, u64), String> {
    let comparison = format!("{base}...{target}");
    let text = string(
        root,
        &["rev-list", "--left-right", "--count", &comparison, "--"],
    )?;
    let mut counts = text.split_whitespace().map(str::parse::<u64>);
    match (counts.next(), counts.next()) {
        (Some(Ok(ahead)), Some(Ok(behind))) => Ok((ahead, behind)),
        _ => Err("Could not count the commits on either side".into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    name: String,
    base_head: String,
    base_branch: String,
    target_head: String,
    reference: String,
    ahead: u64,
    behind: u64,
    stat: String,
}

pub fn compare(root: &Path, kind: &str, name: &str) -> Result<Comparison, String> {
    let hash = commit_at(root, "HEAD")?;
    let base_branch = string(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .map(|name| name.trim().to_string())
        .unwrap_or_else(|_| "Detached HEAD".into());
    let (reference, name) = match kind {
        "local" => (format!("refs/heads/{name}"), name.into()),
        "remote" => (format!("refs/remotes/{name}"), name.into()),
        "upstream" => {
            let tracking = tracking(root, &base_branch)?.ok_or("This branch has no upstream")?;
            (tracking.reference, tracking.name)
        }
        _ => return Err("Choose a branch to compare".into()),
    };
    run(root, &["check-ref-format", &reference])?;
    let target_head = commit_at(root, &reference)?;
    let (ahead, behind) = revision_counts(root, &hash, &target_head)?;
    let stat = string(
        root,
        &[
            "diff",
            "--stat=100,70,20",
            "--no-ext-diff",
            "--no-textconv",
            &hash,
            &target_head,
            "--",
        ],
    )?;
    Ok(Comparison {
        name,
        base_head: hash,
        base_branch,
        target_head,
        reference,
        ahead,
        behind,
        stat,
    })
}

pub fn compare_diff(root: &Path, base: &str, target: &str) -> Result<String, String> {
    if !is_commit_hash(base) || !is_commit_hash(target) {
        return Err("Open a branch comparison first".into());
    }
    string(
        root,
        &[
            "diff",
            "--stat",
            "--patch",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            base,
            target,
            "--",
        ],
    )
}

fn git_path(root: &Path, name: &str) -> Result<PathBuf, String> {
    let path = string(root, &["rev-parse", "--git-path", name])?;
    Ok(root.join(path.strip_suffix('\n').unwrap_or(&path)))
}

fn rebase_in_progress(root: &Path) -> Result<bool, String> {
    Ok(git_path(root, "rebase-merge")?.is_dir()
        || git_path(root, "rebase-apply/rebasing")?.is_file())
}

pub fn current_branch(root: &Path) -> Result<String, String> {
    let branch = output(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    if branch.ok {
        return Ok(String::from_utf8_lossy(&branch.stdout).trim().into());
    }
    let head = output(root, &["rev-parse", "--short", "HEAD"])?;
    if head.ok {
        Ok(format!(
            "detached {}",
            String::from_utf8_lossy(&head.stdout).trim()
        ))
    } else {
        Ok(String::new())
    }
}

// A lightweight, filename-safe status for the file tree, including nested project roots.
pub fn file_status(root: &Path) -> Result<Vec<Entry>, String> {
    let prefix = string(root, &["rev-parse", "--show-prefix"])?;
    let prefix = prefix.trim_end_matches('\n');
    let status = run(
        root,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
            "--",
            ".",
        ],
    )?;
    Ok(parse_status(&status)?
        .into_iter()
        .filter_map(|mut entry| {
            entry.path = entry.path.strip_prefix(prefix)?.to_string();
            entry.original_path = entry
                .original_path
                .and_then(|path| path.strip_prefix(prefix).map(str::to_string));
            Some(entry)
        })
        .collect())
}

pub fn snapshot(root: &Path) -> Result<Snapshot, String> {
    snapshot_with(root, false, metadata)
}

fn snapshot_with(
    root: &Path,
    display_only: bool,
    load_metadata: impl FnOnce(&Path, &str, &str) -> Result<SnapshotMetadata, String>,
) -> Result<Snapshot, String> {
    let status = run(
        root,
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
    )?;
    let entries = parse_status(&status)?;
    let branch: String = string(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])
        .unwrap_or_else(|_| "Detached HEAD".into())
        .trim()
        .into();
    let head: String = string(root, &["rev-parse", "--verify", "HEAD"])
        .unwrap_or_default()
        .trim()
        .into();
    let metadata = load_metadata(root, &branch, &head)?;
    let staged_revision = string(
        root,
        &[
            "diff",
            "--cached",
            "--raw",
            "--full-index",
            "--no-abbrev",
            "--no-renames",
        ],
    )?;
    let (merging, reverting, rebasing, cherry_picking) = if display_only {
        // Resolve the worktree-specific Git directory once, including linked worktrees.
        // Presence is conservative for display; mutation preconditions still use Git below.
        let merge_path = git_path(root, "MERGE_HEAD")?;
        let directory = merge_path.parent().ok_or("Missing Git directory")?;
        (
            merge_path.is_file(),
            directory.join("REVERT_HEAD").is_file(),
            directory.join("rebase-merge").is_dir()
                || directory.join("rebase-apply/rebasing").is_file(),
            directory.join("CHERRY_PICK_HEAD").is_file(),
        )
    } else {
        (
            output(root, &["rev-parse", "--verify", "MERGE_HEAD"])?.ok,
            output(root, &["rev-parse", "--verify", "REVERT_HEAD"])?.ok,
            rebase_in_progress(root)?,
            output(
                root,
                &["rev-parse", "--verify", "--quiet", "CHERRY_PICK_HEAD"],
            )?
            .ok,
        )
    };
    Ok(Snapshot {
        stashes: stashes(root)?,
        reverting,
        tracking: metadata.tracking,
        branch,
        head,
        entries,
        branches: metadata.branches,
        remote_branches: metadata.remote_branches,
        remotes: metadata.remotes,
        staged_revision,
        merging,
        rebasing,
        cherry_picking,
        history: metadata.history,
        history_has_more: metadata.history_has_more,
    })
}

// Display-only cache. Mutations continue to call the uncached snapshot above.
// Exact keys cover ref decorations, upstream config, detached HEAD and shallow history.
#[derive(PartialEq)]
struct MetadataKey {
    branch: String,
    head: String,
    refs: Vec<u8>,
    config: Vec<u8>,
    shallow: Vec<u8>,
    grafts: Vec<u8>,
}
#[derive(Clone)]
struct SnapshotMetadata {
    branches: Vec<String>,
    remote_branches: Vec<RemoteBranch>,
    remotes: Vec<String>,
    tracking: Option<Tracking>,
    history: Vec<Commit>,
    history_has_more: bool,
    history_complete: bool,
}
fn metadata(root: &Path, branch: &str, head: &str) -> Result<SnapshotMetadata, String> {
    let branches = string(
        root,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads/"],
    )?
    .lines()
    .map(String::from)
    .collect();
    let remotes: Vec<String> = string(root, &["remote"])?
        .lines()
        .map(String::from)
        .collect();
    let remote_branches = string(
        root,
        &[
            "for-each-ref",
            "--format=%(refname)%09%(symref)",
            "refs/remotes/",
        ],
    )?
    .lines()
    .filter_map(|line| {
        let (reference, symbolic) = line.split_once('\t')?;
        if !symbolic.is_empty() {
            return None;
        }
        let name = reference.strip_prefix("refs/remotes/")?;
        let remote = remotes
            .iter()
            .filter(|remote| name.starts_with(&format!("{remote}/")))
            .max_by_key(|remote| remote.len())?;
        Some(RemoteBranch {
            name: name.into(),
            local_name: name[remote.len() + 1..].into(),
        })
    })
    .collect();
    let history_result = history(root, &head, None, 0, "");
    let history_complete = head.is_empty() || history_result.is_ok();
    let history = history_result.unwrap_or(HistoryPage {
        commits: vec![],
        has_more: false,
    });
    Ok(SnapshotMetadata {
        branches,
        remote_branches,
        remotes,
        tracking: tracking(root, branch)?,
        history: history.commits,
        history_has_more: history.has_more,
        history_complete,
    })
}
fn read_optional(path: &Path) -> Result<Vec<u8>, String> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(bytes),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.to_string()),
    }
}
impl GitLocks {
    pub fn display_snapshot(&self, root: &Path) -> Result<Snapshot, String> {
        snapshot_with(root, true, |root, branch, head| {
            let shallow_path = git_path(root, "shallow")?;
            let grafts_path = shallow_path
                .parent()
                .ok_or("Missing common Git directory")?
                .join("info/grafts");
            let grafts = read_optional(&grafts_path)?;
            let shallow = read_optional(&shallow_path)?;
            let key = MetadataKey {
                branch: branch.into(),
                head: head.into(),
                shallow,
                grafts,
                refs: run(
                    root,
                    &[
                        "for-each-ref",
                        "--format=%(refname)%00%(objectname)%00%(symref)",
                    ],
                )?,
                config: run(root, &["config", "--null", "--list"])?,
            };
            {
                let cache = self.metadata.lock().map_err(|error| error.to_string())?;
                if let Some((previous, value)) = cache.get(root) {
                    if previous == &key {
                        return Ok(value.clone());
                    }
                }
            }
            let value = metadata(root, branch, head)?;
            if !value.history_complete {
                return Ok(value);
            }
            let mut cache = self.metadata.lock().map_err(|error| error.to_string())?;
            // Bound memory across parked projects without holding a cache lock during Git I/O.
            if cache.len() >= 16 {
                cache.clear();
            }
            cache.insert(root.to_path_buf(), (key, value.clone()));
            Ok(value)
        })
    }
}

fn parse_status(bytes: &[u8]) -> Result<Vec<Entry>, String> {
    let text = std::str::from_utf8(bytes)
        .map_err(|_| "Non-UTF-8 Git paths are not supported in the panel")?;
    let mut records = text.split('\0').filter(|s| !s.is_empty());
    let mut entries = Vec::new();
    while let Some(record) = records.next() {
        if record.len() < 4 || !record.is_char_boundary(3) {
            return Err("Unexpected Git status output".into());
        }
        let status = &record[..2];
        let original_path = if status.contains(['R', 'C']) {
            Some(
                records
                    .next()
                    .ok_or("Incomplete Git rename record")?
                    .to_string(),
            )
        } else {
            None
        };
        entries.push(Entry {
            path: record[3..].into(),
            original_path,
            index: record[..1].into(),
            worktree: record[1..2].into(),
            conflict: status.contains('U') || ["AA", "DD"].contains(&status),
        });
    }
    Ok(entries)
}
fn path_argument(path: &str) -> Result<(), String> {
    if path.is_empty()
        || Path::new(path)
            .components()
            .any(|p| !matches!(p, Component::Normal(_)))
        || path
            .split(['/', '\\'])
            .any(|p| p.eq_ignore_ascii_case(".git"))
    {
        return Err("Choose a file within this repository".into());
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    pub commit: String,
    pub author: String,
    pub time: i64,
    pub summary: String,
}

pub fn blame(file: &Path, content: &str) -> Result<Vec<BlameLine>, String> {
    if content.len() > 4 * 1024 * 1024 {
        return Err("Git blame is limited to files under 4 MB".into());
    }
    let parent = file.parent().ok_or("Choose a file in a Git repository")?;
    let name = file.file_name().and_then(|name| name.to_str()).ok_or("Invalid filename")?;
    let result = output_input(
        parent,
        &["blame", "--line-porcelain", "--encoding=UTF-8", "--contents", "-", "--", name],
        Some(content.as_bytes().to_vec()),
    )?;
    if !result.ok {
        return Err("Git blame is unavailable: this file must be committed in a Git repository".into());
    }
    let text = String::from_utf8(result.stdout).map_err(|_| "Invalid Git blame output")?;
    let mut lines = Vec::new();
    let mut current = BlameLine { commit: String::new(), author: String::new(), time: 0, summary: String::new() };
    for line in text.lines() {
        if line.starts_with('\t') {
            if current.commit.bytes().all(|byte| byte == b'0') {
                current.author = "Uncommitted".into();
                current.time = 0;
            }
            lines.push(current.clone());
        } else if let Some(author) = line.strip_prefix("author ") {
            current.author = author.into();
        } else if let Some(time) = line.strip_prefix("author-time ") {
            current.time = time.parse().unwrap_or(0);
        } else if let Some(summary) = line.strip_prefix("summary ") {
            current.summary = summary.into();
        } else if let Some(hash) = line.split_whitespace().next().filter(|hash| {
            [40, 64].contains(&hash.len()) && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
        }) {
            current = BlameLine { commit: hash.into(), author: String::new(), time: 0, summary: String::new() };
        }
    }
    Ok(lines)
}

pub fn diff(root: &Path, path: &str, staged: bool) -> Result<String, String> {
    path_argument(path)?;
    if snapshot(root)?
        .entries
        .iter()
        .any(|e| e.path == path && e.index == "?")
    {
        let target = crate::file_core::authorize_path(
            &[root.to_string_lossy().into_owned()],
            &root.join(path).to_string_lossy(),
        )?;
        if std::fs::symlink_metadata(root.join(path))
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err("Review symlink changes in the terminal".into());
        }
        return crate::file_core::read(&target).map(|text| format!("New file: {path}\n\n{text}"));
    }
    let mut args = vec!["diff", "--no-ext-diff", "--no-textconv", "--no-color"];
    if staged {
        args.push("--cached");
    }
    args.extend(["--", path]);
    string(root, &args)
}

#[derive(Serialize)]
pub struct Hunks {
    pub patch: String,
    pub header: String,
    pub hunks: Vec<String>,
    pub supported: bool,
}
pub fn hunks(root: &Path, path: &str, staged: bool) -> Result<Hunks, String> {
    path_argument(path)?;
    let state = snapshot(root)?;
    let entry = state
        .entries
        .iter()
        .find(|entry| entry.path == path)
        .ok_or("This file is no longer changed")?;
    let patch = diff(root, path, staged)?;
    let supported = !entry.conflict
        && entry.original_path.is_none()
        && entry.index != "?"
        && !patch.contains("GIT binary patch")
        && !patch.contains("Binary files ")
        && !patch.contains("new file mode")
        && !patch.contains("deleted file mode")
        && !patch.contains("old mode");
    let (header, hunks) = split_hunks(&patch);
    Ok(Hunks {
        patch,
        header,
        hunks,
        supported,
    })
}
fn split_hunks(patch: &str) -> (String, Vec<String>) {
    let mut header = String::new();
    let mut hunks = Vec::<String>::new();
    for line in patch.split_inclusive('\n') {
        if line.starts_with("@@ ") {
            hunks.push(String::new());
        }
        if let Some(hunk) = hunks.last_mut() {
            hunk.push_str(line);
        } else {
            header.push_str(line);
        }
    }
    (header, hunks)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HunkRequest {
    pub path: String,
    pub staged: bool,
    pub reviewed_patch: String,
    pub selected: Vec<usize>,
    pub expected_head: String,
    pub expected_staged: String,
}
pub fn apply_hunks(root: &Path, request: HunkRequest) -> Result<(), String> {
    let before = snapshot(root)?;
    if before.head != request.expected_head || before.staged_revision != request.expected_staged {
        return Err("HEAD or the index changed. Refresh and review the diff again.".into());
    }
    let current = hunks(root, &request.path, request.staged)?;
    if !current.supported || current.patch != request.reviewed_patch {
        return Err(
            "The diff changed or this file requires whole-file staging. Review it again.".into(),
        );
    }
    let selected = request
        .selected
        .into_iter()
        .collect::<std::collections::BTreeSet<_>>();
    if selected.is_empty()
        || selected.len() > 100
        || selected.iter().any(|index| *index >= current.hunks.len())
    {
        return Err("Choose valid hunks to apply".into());
    }
    let mut patch = current.header;
    for index in selected {
        patch.push_str(&current.hunks[index]);
    }
    let mut args = vec!["apply", "--cached", "--recount", "--whitespace=nowarn"];
    if request.staged {
        args.push("--reverse");
    }
    let mut check = args.clone();
    check.push("--check");
    let checked = output_input(root, &check, Some(patch.as_bytes().to_vec()))?;
    if !checked.ok {
        return Err("Selected hunks no longer apply cleanly. Refresh and review again.".into());
    }
    let applied = output_input(root, &args, Some(patch.into_bytes()))?;
    if !applied.ok {
        return Err(String::from_utf8_lossy(&applied.stderr).trim().into());
    }
    Ok(())
}
pub fn show_stash(root: &Path, hash: &str) -> Result<String, String> {
    if !is_commit_hash(hash) {
        return Err("Choose a full stash hash from the stash list".into());
    }
    // Resolve by immutable hash so a shifted reflog cannot select another stash.
    if !stashes(root)?.iter().any(|stash| stash.hash == hash) {
        return Err("This stash disappeared; refresh and select it again".into());
    }
    string(root, &[
        "stash", "show", "--patch", "--include-untracked", "--no-ext-diff",
        "--no-textconv", "--no-color", hash, "--",
    ])
}

pub fn show_commit(root: &Path, hash: &str) -> Result<String, String> {
    if !is_commit_hash(hash) {
        return Err("Choose a full commit hash from history".into());
    }
    string(
        root,
        &[
            "show",
            "--format=fuller",
            "--stat",
            "--patch",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            hash,
            "--",
        ],
    )
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub action: String,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub value: String,
    #[serde(default)]
    pub remote: String,
    #[serde(default)]
    pub expected_head: String,
    #[serde(default)]
    pub expected_branch: Option<String>,
    #[serde(default)]
    pub expected_staged: String,
    #[serde(default)]
    pub reviewed_diff: Option<String>,
    #[serde(default)]
    pub paths: Vec<String>,
}
fn branch_name(root: &Path, value: &str) -> Result<(), String> {
    if value.starts_with('-') || value.is_empty() {
        return Err("Enter a branch name".into());
    }
    run(root, &["check-ref-format", "--branch", value])?;
    Ok(())
}
pub fn action(root: &Path, request: Action) -> Result<String, String> {
    let before = snapshot(root)?;
    if before.head != request.expected_head {
        return Err("HEAD changed. Refresh Git and review before retrying.".into());
    }
    if request.expected_branch.as_ref().is_some_and(|branch| branch != &before.branch) {
        return Err("The active branch changed. Refresh Git and review before retrying.".into());
    }
    if (before.rebasing || before.cherry_picking)
        && !matches!(request.action.as_str(),
            "stage" | "stage-many" | "unstage" | "unstage-many" | "resolve" | "fetch" |
            "continue-rebase" | "abort-rebase" | "continue-cherry-pick" | "abort-cherry-pick")
    {
        return Err("Continue or abort the current Git operation first".into());
    }
    if request.action == "stage" {
        if let Some(reviewed) = &request.reviewed_diff {
            if &diff(root, &request.path, false)? != reviewed {
                return Err("This file changed since the diff was opened. Review its updated diff before staging.".into());
            }
        }
    }
    let result = match request.action.as_str() {
        "stage-many" | "unstage-many" => {
            if before.staged_revision != request.expected_staged {
                return Err("The index changed. Refresh Git before selecting files again.".into());
            }
            if request.paths.is_empty() {
                return Err("Choose files to stage or unstage".into());
            }
            let staging = request.action == "stage-many";
            let entries: HashMap<_, _> = before
                .entries
                .iter()
                .map(|entry| (entry.path.as_str(), entry))
                .collect();
            let mut paths = std::collections::BTreeSet::new();
            for path in &request.paths {
                path_argument(path)?;
                if path.contains('\0') {
                    return Err("Invalid file path".into());
                }
                let entry = entries
                    .get(path.as_str())
                    .ok_or("A selected file is no longer changed. Refresh Git and retry.")?;
                if entry.conflict {
                    return Err("Resolve and validate conflicts before staging files".into());
                }
                if (staging && entry.worktree == " " && entry.index != "?")
                    || (!staging && (entry.index == " " || entry.index == "?"))
                {
                    return Err("The selected files changed. Refresh Git and retry.".into());
                }
                paths.insert(path.as_str());
                if let Some(original) = entry
                    .original_path
                    .as_deref()
                    .filter(|_| !staging || entry.worktree == "R")
                {
                    path_argument(original)?;
                    paths.insert(original);
                }
            }
            let input = paths
                .iter()
                .flat_map(|path| path.bytes().chain(std::iter::once(0)))
                .collect();
            let args = if staging {
                vec!["add", "--pathspec-from-file=-", "--pathspec-file-nul"]
            } else if before.head.is_empty() {
                vec![
                    "rm",
                    "--cached",
                    "--pathspec-from-file=-",
                    "--pathspec-file-nul",
                ]
            } else {
                vec![
                    "restore",
                    "--staged",
                    "--pathspec-from-file=-",
                    "--pathspec-file-nul",
                ]
            };
            let result = output_input(root, &args, Some(input))?;
            if !result.ok {
                return Err(String::from_utf8_lossy(&result.stderr)
                    .chars()
                    .take(2000)
                    .collect());
            }
            result.stdout
        }
        "rollback" => {
            if before.staged_revision != request.expected_staged {
                return Err("The index changed. Review the file before rolling it back.".into());
            }
            path_argument(&request.path)?;
            let entry = before
                .entries
                .iter()
                .find(|entry| entry.path == request.path)
                .ok_or("This file is no longer changed")?;
            if entry.conflict
                || entry.index == "?"
                || entry.worktree == " "
                || entry.worktree == "R"
            {
                return Err(
                    "Choose a tracked, unstaged file without merge conflicts or a worktree rename"
                        .into(),
                );
            }
            let reviewed = request
                .reviewed_diff
                .as_ref()
                .ok_or("Review the file before rolling it back")?;
            if &diff(root, &request.path, false)? != reviewed {
                return Err(
                    "This file changed since rollback was requested. Review it again.".into(),
                );
            }
            run(root, &["restore", "--worktree", "--", &request.path])?
        }
        "stage" => {
            path_argument(&request.path)?;
            let entry = before
                .entries
                .iter()
                .find(|e| e.path == request.path)
                .ok_or("This path is no longer changed")?;
            if entry.conflict {
                return Err(
                    "Resolve and validate conflict markers before staging this file".into(),
                );
            }
            let mut args = vec!["add", "--", request.path.as_str()];
            if let Some(original) = &entry
                .original_path
                .as_ref()
                .filter(|_| entry.worktree == "R")
            {
                path_argument(original)?;
                args.push(original);
            }
            run(root, &args)?
        }
        "resolve" => {
            path_argument(&request.path)?;
            if !before
                .entries
                .iter()
                .any(|e| e.path == request.path && e.conflict)
            {
                return Err("This file is not conflicted".into());
            }
            let text = crate::file_core::read(&root.join(&request.path))?;
            if text.lines().any(|line| {
                ["<<<<<<<", "=======", ">>>>>>>", "|||||||"]
                    .iter()
                    .any(|marker| line.starts_with(marker))
            }) {
                return Err("Conflict markers remain in the file".into());
            }
            run(root, &["add", "--", &request.path])?
        }
        "unstage" => {
            path_argument(&request.path)?;
            if before.head.is_empty() {
                run(root, &["rm", "--cached", "--", &request.path])?
            } else {
                let mut args = vec!["restore", "--staged", "--", request.path.as_str()];
                if let Some(original) = before
                    .entries
                    .iter()
                    .find(|entry| entry.path == request.path)
                    .and_then(|entry| entry.original_path.as_deref())
                {
                    path_argument(original)?;
                    args.push(original);
                }
                run(root, &args)?
            }
        }
        "commit" => {
            if before.staged_revision != request.expected_staged {
                return Err(
                    "The index changed. Review the staged changes before committing.".into(),
                );
            }
            if before.entries.iter().any(|e| e.conflict) {
                return Err("Resolve all conflicts before committing".into());
            }
            if request.value.trim().is_empty() || request.value.len() > 16000 {
                return Err("Enter a commit message (up to 16 KB)".into());
            }
            if before.staged_revision.is_empty() && !before.merging {
                return Err("Stage changes before committing".into());
            }
            run(root, &["commit", "-m", &request.value])?
        }
        "switch" | "track-branch" | "create-branch" | "merge" => {
            if before.merging
                || before.reverting
                || (request.action != "switch" && !before.entries.is_empty())
            {
                return Err(
                    "Commit or explicitly stash local changes before switching or merging branches"
                        .into(),
                );
            }
            branch_name(root, &request.value)?;
            match request.action.as_str() {
                "switch" => {
                    if !before.branches.contains(&request.value) {
                        return Err("Choose a local branch".into());
                    }
                    run(root, &["switch", "--", &request.value])?
                }
                "track-branch" => {
                    let branch = before.remote_branches.iter()
                        .find(|branch| branch.name == request.value)
                        .ok_or("Remote branch no longer exists. Fetch and refresh Git before retrying.")?;
                    branch_name(root, &branch.local_name)?;
                    if before.branches.contains(&branch.local_name) {
                        return Err(format!(
                            "Local branch “{}” already exists. Select it from the branch list.",
                            branch.local_name
                        ));
                    }
                    run(
                        root,
                        &[
                            "switch",
                            "--track=direct",
                            "-c",
                            &branch.local_name,
                            "--",
                            &format!("refs/remotes/{}", branch.name),
                        ],
                    )?
                }
                "create-branch" => run(root, &["switch", "-c", &request.value])?,
                _ => {
                    if !before.branches.contains(&request.value) {
                        return Err("Choose a local branch to merge".into());
                    }
                    let result = output(
                        root,
                        &["merge", "--no-ff", "--no-commit", "--", &request.value],
                    )?;
                    if !result.ok && !snapshot(root)?.merging {
                        return Err(String::from_utf8_lossy(&result.stderr).into());
                    }
                    result.stdout
                }
            }
        }
        "fetch" | "pull" | "push" => {
            if request.action == "fetch" {
                if !before.remotes.contains(&request.remote) {
                    return Err("Choose a configured remote".into());
                }
                run(root, &["fetch", "--", &request.remote])?
            } else {
                if before.branch == "Detached HEAD" {
                    return Err("Switch to a branch first".into());
                }
                if request.action == "pull"
                    && (!before.entries.is_empty() || before.merging || before.reverting)
                {
                    return Err("Commit or stash local changes before pulling".into());
                }
                let fallback = format!("refs/heads/{}", before.branch);
                let (remote, remote_ref) = if let Some(tracking) = &before.tracking {
                    if request.path == "sync-destination"
                        && (request.value != tracking.remote_ref
                            || request.remote != tracking.remote)
                    {
                        return Err(
                            "The upstream changed. Review the destination and try again.".into(),
                        );
                    }
                    if tracking.remote.is_empty() || !tracking.remote_ref.starts_with("refs/heads/")
                    {
                        return Err("Configure a branch as the upstream before syncing".into());
                    }
                    (tracking.remote.as_str(), tracking.remote_ref.as_str())
                } else {
                    if !request.value.is_empty() {
                        return Err(
                            "The upstream changed. Review the destination and try again.".into(),
                        );
                    }
                    if !before.remotes.contains(&request.remote) {
                        return Err("Choose a configured remote".into());
                    }
                    (request.remote.as_str(), fallback.as_str())
                };
                if request.action == "pull" {
                    run(root, &["pull", "--ff-only", "--", remote, remote_ref])?
                } else {
                    let destination = format!("HEAD:{remote_ref}");
                    if before.tracking.is_some() {
                        run(root, &["push", "--", remote, &destination])?
                    } else {
                        run(
                            root,
                            &[
                                "push",
                                "--set-upstream",
                                "--",
                                remote,
                                &format!("{fallback}:{remote_ref}"),
                            ],
                        )?
                    }
                }
            }
        }
        "merge-upstream" | "rebase-upstream" => {
            if !before.entries.is_empty() || before.merging || before.reverting {
                return Err(
                    "Start with a clean working tree before integrating the upstream".into(),
                );
            }
            let tracking = before
                .tracking
                .as_ref()
                .ok_or("This branch has no upstream")?;
            let target = commit_at(root, &tracking.reference)?;
            if request.path != tracking.reference || request.value != target {
                return Err("The upstream changed. Review the comparison again.".into());
            }
            if !matches!((tracking.ahead, tracking.behind), (Some(a), Some(b)) if a > 0 && b > 0) {
                return Err(
                    "The branches no longer diverge. Refresh and review the comparison.".into(),
                );
            }
            if request.action == "merge-upstream" {
                let result = output(root, &["merge", "--no-ff", "--no-commit", "--", &target])?;
                if !result.ok
                    && !output(root, &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])?.ok
                {
                    return Err(String::from_utf8_lossy(&result.stderr).trim().into());
                }
                b"Merge started. Review the changes before committing.".to_vec()
            } else {
                let result = output(
                    root,
                    &[
                        "-c",
                        "rebase.updateRefs=false",
                        "-c",
                        "core.editor=true",
                        "rebase",
                        "--rebase-merges",
                        "--no-autostash",
                        "--no-autosquash",
                        "--no-fork-point",
                        &target,
                    ],
                )?;
                if !result.ok {
                    return Err(String::from_utf8_lossy(&result.stderr).trim().into());
                }
                b"Rebased onto the upstream.".to_vec()
            }
        }
        "cherry-pick" => {
            if !before.entries.is_empty()
                || before.merging
                || before.reverting
                || before.branch == "Detached HEAD"
            {
                return Err(
                    "Switch to a branch with a clean working tree before cherry-picking".into(),
                );
            }
            if !is_commit_hash(&request.value) {
                return Err("Choose a full commit hash from history".into());
            }
            let parents = string(root, &["rev-list", "--parents", "-n", "1", &request.value])?;
            if parents.split_whitespace().count() > 2 {
                return Err("Cherry-picking a merge commit requires selecting a mainline parent. Use the terminal for that case.".into());
            }
            run(root, &["cherry-pick", &request.value])?
        }
        "continue-rebase" | "abort-rebase" | "continue-cherry-pick" | "abort-cherry-pick" => {
            let rebase = request.action.ends_with("rebase");
            if !(if rebase {
                before.rebasing
            } else {
                before.cherry_picking
            }) {
                return Err("That Git operation is no longer in progress".into());
            }
            if before.staged_revision != request.expected_staged {
                return Err("The index changed. Review the staged changes before retrying.".into());
            }
            let continuing = request.action.starts_with("continue");
            if continuing && before.entries.iter().any(|entry| entry.conflict) {
                return Err("Resolve and stage all conflicts before continuing".into());
            }
            run(
                root,
                &[
                    "-c",
                    "core.editor=true",
                    if rebase { "rebase" } else { "cherry-pick" },
                    if continuing { "--continue" } else { "--abort" },
                ],
            )?
        }
        "abort-merge" => {
            if !before.merging {
                return Err("No merge is in progress".into());
            }
            if before.staged_revision != request.expected_staged {
                return Err("The index changed. Review the current merge before aborting.".into());
            }
            run(root, &["merge", "--abort"])?
        }
        "stash" | "stash-selected" => {
            if before.merging || before.reverting || before.entries.iter().any(|e| e.conflict) {
                return Err("Finish the current operation and resolve conflicts before stashing".into());
            }
            if before.head.is_empty() {
                return Err("Git requires an initial commit before it can stash changes. After that, staged, unstaged, and new untracked files can be stashed without committing them.".into());
            }
            let message = if request.value.trim().is_empty() { "Octode explicit stash" } else { request.value.trim() };
            let mut args = vec!["stash", "push", "-m", message];
            let mut deleted_paths = Vec::new();
            let mut literal_paths = Vec::new();
            if request.action == "stash-selected" {
                if before.staged_revision != request.expected_staged {
                    return Err("The index changed. Refresh Git before stashing checked files.".into());
                }
                let selected: std::collections::BTreeSet<_> = request.paths.iter().map(String::as_str).collect();
                let staged: std::collections::BTreeSet<_> = before.entries.iter()
                    .filter(|entry| entry.index != " " && entry.index != "?")
                    .map(|entry| entry.path.as_str()).collect();
                // Git's stash includes the entire index even with a pathspec. Require
                // every staged file so unchecked files cannot leak into this stash.
                if selected.is_empty() || selected != staged {
                    return Err("The checked files changed. Refresh Git before stashing.".into());
                }
                let mut paths = std::collections::BTreeSet::new();
                for entry in before.entries.iter().filter(|entry| selected.contains(entry.path.as_str())) {
                    path_argument(&entry.path)?;
                    if entry.index == "D" {
                        deleted_paths.push(entry.path.as_str());
                    } else {
                        paths.insert(entry.path.as_str());
                    }
                    if entry.index == "R" {
                        if let Some(original) = entry.original_path.as_deref() {
                            path_argument(original)?;
                            deleted_paths.push(original);
                        }
                    }
                }
                literal_paths.extend(paths.into_iter().map(|path| format!(":(literal){path}")));
                // Git stash pathspec cleanup rejects paths already deleted from
                // the index. Those deletions are saved with the entire index;
                // restore them separately after the stash succeeds.
                if literal_paths.is_empty() {
                    args.push("--staged");
                } else {
                    args.push("--");
                    args.extend(literal_paths.iter().map(String::as_str));
                }
            } else {
                args.push("--include-untracked");
            }
            let result = run(root, &args)?;
            if !deleted_paths.is_empty() {
                let missing: Vec<_> = deleted_paths.iter().copied()
                    .filter(|path| std::fs::symlink_metadata(root.join(path)).is_err()).collect();
                let mut restore = vec!["restore", "--source=HEAD", "--staged", "--"];
                restore.extend(deleted_paths);
                run(root, &restore)?;
                if !missing.is_empty() {
                    let mut restore = vec!["restore", "--source=HEAD", "--worktree", "--"];
                    restore.extend(missing);
                    run(root, &restore)?;
                }
            }
            result
        }
        "rename-branch" | "delete-branch" => {
            if before.merging || before.reverting {
                return Err("Finish the merge/revert before changing branches".into());
            }
            if !before.branches.contains(&request.path) {
                return Err("Choose an existing local branch".into());
            }
            branch_name(root, &request.path)?;
            if request.action == "rename-branch" {
                branch_name(root, &request.value)?;
                run(root, &["branch", "-m", "--", &request.path, &request.value])?
            } else {
                if request.path == before.branch {
                    return Err("Switch away from this branch before deleting it".into());
                }
                run(root, &["branch", "-d", "--", &request.path])?
            }
        }
        "revert" => {
            if !before.entries.is_empty() || before.merging || before.reverting {
                return Err("Start with a clean working tree before reverting a commit".into());
            }
            if !(40..=64).contains(&request.value.len())
                || !request.value.chars().all(|c| c.is_ascii_hexdigit())
            {
                return Err("Choose a full commit hash from history".into());
            }
            let parents = string(root, &["rev-list", "--parents", "-n", "1", &request.value])?;
            if parents.split_whitespace().count() > 2 {
                return Err("Reverting a merge commit requires choosing a mainline parent; use the terminal for this case".into());
            }
            let result = output(root, &["revert", "--no-commit", &request.value])?;
            if !result.ok && !snapshot(root)?.entries.iter().any(|entry| entry.conflict) {
                return Err(String::from_utf8_lossy(&result.stderr).into());
            }
            b"Revert applied without committing. Review the changes and commit when ready.".to_vec()
        }
        "abort-revert" => {
            if !before.reverting {
                return Err("No revert is in progress".into());
            }
            if before.staged_revision != request.expected_staged {
                return Err("The index changed; review before aborting".into());
            }
            run(root, &["revert", "--abort"])?
        }
        "stash-apply" | "stash-pop" | "stash-drop" => {
            if before.merging || before.reverting {
                return Err("Finish the merge/revert first".into());
            }
            let stash = if request.path.is_empty() && request.action == "stash-apply" {
                before.stashes.first()
            } else {
                before
                    .stashes
                    .iter()
                    .find(|stash| stash.reference == request.path && stash.hash == request.value)
            }
            .ok_or("This stash changed or disappeared; refresh and select it again")?;
            if request.action == "stash-apply" || request.action == "stash-pop" {
                if before.entries.iter().any(|entry| entry.conflict) {
                    return Err("Resolve existing conflicts before applying another stash".into());
                }
                let applied = run(root, &["stash", "apply", &stash.hash])?;
                if request.action == "stash-pop" {
                    // Applying by immutable hash keeps failures/conflicts from dropping anything.
                    // Recheck the reference before deleting in case another Git client shifted it.
                    if !stashes(root)?.iter().any(|current| current.reference == stash.reference && current.hash == stash.hash) {
                        return Err("Stash applied, but its reference changed. The stash was kept; refresh before dropping it.".into());
                    }
                    run(root, &["stash", "drop", &stash.reference])
                        .map_err(|error| format!("Stash applied, but could not be dropped: {error}"))?;
                }
                applied
            } else {
                run(root, &["stash", "drop", &stash.reference])?
            }
        }
        _ => return Err("Unsupported Git action".into()),
    };
    Ok(String::from_utf8_lossy(&result)
        .chars()
        .take(3000)
        .collect())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub base: String,
    pub ours: String,
    pub theirs: String,
    pub current: String,
    pub rebasing: bool,
    pub cherry_picking: bool,
}
pub fn conflict(root: &Path, path: &str) -> Result<Conflict, String> {
    path_argument(path)?;
    let state = snapshot(root)?;
    if !state
        .entries
        .iter()
        .any(|entry| entry.path == path && entry.conflict)
    {
        return Err("Choose a conflicted file".into());
    }
    let stages = run(root, &["ls-files", "--unmerged", "-z", "--", path])?;
    let stage = |n: u8| {
        let exists = stages.split(|byte| *byte == 0).any(|record| {
            record
                .splitn(2, |byte| *byte == b'\t')
                .next()
                .is_some_and(|metadata| metadata.ends_with(&[b' ', b'0' + n]))
        });
        if !exists {
            return if n == 1 {
                Ok(String::new())
            } else {
                Err("This is a deletion or rename conflict. Choose the intended file state in Git’s terminal.".into())
            };
        }
        String::from_utf8(run(root, &["show", &format!(":{n}:{path}")])?)
            .map_err(|_| "Binary conflicts must be resolved outside the text editor".to_string())
    };
    Ok(Conflict {
        base: stage(1)?,
        ours: stage(2)?,
        theirs: stage(3)?,
        current: crate::file_core::read(&root.join(path))?,
        rebasing: state.rebasing,
        cherry_picking: state.cherry_picking,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    struct Repo(PathBuf);
    impl Repo {
        fn new() -> Self {
            let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
            std::fs::create_dir(&path).unwrap();
            run(&path, &["init", "-b", "main"]).unwrap();
            run(&path, &["config", "user.name", "Octode Test"]).unwrap();
            run(&path, &["config", "user.email", "test@example.invalid"]).unwrap();
            Self(path.canonicalize().unwrap())
        }
    }
    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn clone_uses_a_new_child_folder_and_can_retry_after_failure() {
        let source = Repo::new();
        let parent = Repo::new();
        let from = source.0.to_str().unwrap();
        std::fs::write(source.0.join("README.md"), "clone fixture").unwrap();
        run(&source.0, &["add", "."]).unwrap();
        run(&source.0, &["commit", "-m", "Initial commit"]).unwrap();

        assert!(clone_repository(from, &parent.0, "../escaped").is_err());
        let missing = parent.0.join("missing.git");
        assert!(clone_repository(missing.to_str().unwrap(), &parent.0, "my repo").is_err());
        assert!(!parent.0.join("my repo").exists());

        let path = clone_repository(from, &parent.0, "my repo").unwrap();
        assert_eq!(Path::new(&path), parent.0.join("my repo"));
        assert_eq!(
            std::fs::read_to_string(Path::new(&path).join("README.md")).unwrap(),
            "clone fixture"
        );
        assert!(clone_repository(from, &parent.0, "my repo")
            .unwrap_err()
            .contains("already exists"));
    }

    #[test]
    fn display_cache_keeps_status_fresh_and_invalidates_refs_config_and_head() {
        let repo = Repo::new();
        let cache = GitLocks::default();
        std::fs::write(repo.0.join("file"), "first").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "first"]).unwrap();
        let check = || {
            let expected = serde_json::to_value(snapshot(&repo.0).unwrap()).unwrap();
            let actual = serde_json::to_value(cache.display_snapshot(&repo.0).unwrap()).unwrap();
            assert_eq!(actual, expected);
        };
        check();
        // A warm display read must use fewer subprocesses, without skipping status.
        GIT_COMMANDS.with(|count| count.set(0));
        let started = Instant::now();
        cache.display_snapshot(&repo.0).unwrap();
        let warm_time = started.elapsed();
        let warm = GIT_COMMANDS.with(|count| count.get());
        GIT_COMMANDS.with(|count| count.set(0));
        let started = Instant::now();
        snapshot(&repo.0).unwrap();
        let fresh_time = started.elapsed();
        let fresh = GIT_COMMANDS.with(|count| count.get());
        eprintln!("Git fixture: warm {warm} commands / {warm_time:?}; uncached {fresh} commands / {fresh_time:?}");
        assert!(warm < fresh);
        std::fs::write(repo.0.join("file"), "changed").unwrap();
        check();
        run(&repo.0, &["add", "."]).unwrap();
        check();
        run(&repo.0, &["branch", "feature"]).unwrap();
        check();
        run(&repo.0, &["tag", "v1"]).unwrap();
        check();
        run(
            &repo.0,
            &["remote", "add", "origin", "https://example.invalid/repo"],
        )
        .unwrap();
        check();
        run(&repo.0, &["config", "branch.main.remote", "."]).unwrap();
        run(
            &repo.0,
            &["config", "branch.main.merge", "refs/heads/feature"],
        )
        .unwrap();
        check();
        run(&repo.0, &["stash", "push", "-m", "fixture"]).unwrap();
        check();
        run(&repo.0, &["stash", "drop"]).unwrap();
        check();
        std::fs::write(repo.0.join("file"), "next commit").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "second"]).unwrap();
        check();
        run(&repo.0, &["checkout", "--detach"]).unwrap();
        check();
        run(&repo.0, &["checkout", "feature"]).unwrap();
        check();
    }

    #[test]
    fn display_cache_is_repository_scoped_and_handles_unborn_and_shallow_history() {
        let cache = GitLocks::default();
        let first = Repo::new();
        let second = Repo::new();
        assert!(cache.display_snapshot(&first.0).unwrap().head.is_empty());
        for repo in [&first, &second] {
            std::fs::write(repo.0.join("file"), "first").unwrap();
            run(&repo.0, &["add", "."]).unwrap();
            run(&repo.0, &["commit", "-m", &repo.0.to_string_lossy()]).unwrap();
            cache.display_snapshot(&repo.0).unwrap();
        }
        for repo in [&first, &second] {
            assert_eq!(
                serde_json::to_value(cache.display_snapshot(&repo.0).unwrap()).unwrap(),
                serde_json::to_value(snapshot(&repo.0).unwrap()).unwrap()
            );
        }
        std::fs::write(first.0.join("file"), "second").unwrap();
        run(&first.0, &["add", "."]).unwrap();
        run(&first.0, &["commit", "-m", "second"]).unwrap();
        let before = cache.display_snapshot(&first.0).unwrap();
        assert_eq!(before.history.len(), 2);
        std::fs::write(
            git_path(&first.0, "shallow").unwrap(),
            format!("{}\n", before.head),
        )
        .unwrap();
        let after = cache.display_snapshot(&first.0).unwrap();
        assert_eq!(after.history.len(), 1);
    }

    #[test]
    fn display_operation_markers_stay_fresh_in_linked_worktrees() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("file"), "first").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "first"]).unwrap();
        let linked = Repo(std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
        run(
            &repo.0,
            &["worktree", "add", "--detach", linked.0.to_str().unwrap()],
        )
        .unwrap();
        let cache = GitLocks::default();
        let head = cache.display_snapshot(&linked.0).unwrap().head;
        for marker in ["MERGE_HEAD", "REVERT_HEAD", "CHERRY_PICK_HEAD"] {
            let path = git_path(&linked.0, marker).unwrap();
            std::fs::write(&path, format!("{head}\n")).unwrap();
            assert_eq!(
                serde_json::to_value(cache.display_snapshot(&linked.0).unwrap()).unwrap(),
                serde_json::to_value(snapshot(&linked.0).unwrap()).unwrap()
            );
            std::fs::remove_file(path).unwrap();
            let state = cache.display_snapshot(&linked.0).unwrap();
            assert!(!state.merging && !state.reverting && !state.cherry_picking);
        }
        let rebase = git_path(&linked.0, "rebase-merge").unwrap();
        std::fs::create_dir(&rebase).unwrap();
        assert!(cache.display_snapshot(&linked.0).unwrap().rebasing);
        std::fs::remove_dir(rebase).unwrap();
        assert!(!cache.display_snapshot(&linked.0).unwrap().rebasing);
    }

    fn act(repo: &Path, kind: &str, path: &str, value: &str) -> Result<String, String> {
        let before = snapshot(repo)?;
        action(
            repo,
            Action {
                action: kind.into(),
                path: path.into(),
                value: value.into(),
                remote: String::new(),
                expected_head: before.head,
                expected_branch: None,
                expected_staged: before.staged_revision,
                paths: Vec::new(),
                reviewed_diff: None,
            },
        )
    }
    #[test]
    fn tracking_counts_follow_configured_upstream_and_handle_missing_refs() {
        let repo = Repo::new();
        assert!(snapshot(&repo.0).unwrap().tracking.is_none());
        std::fs::write(repo.0.join("file.txt"), "base\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "Base"]).unwrap();
        assert!(snapshot(&repo.0).unwrap().tracking.is_none());
        let base = snapshot(&repo.0).unwrap().head;
        run(&repo.0, &["remote", "add", "origin", "."]).unwrap();
        run(
            &repo.0,
            &["update-ref", "refs/remotes/origin/different-name", &base],
        )
        .unwrap();
        run(
            &repo.0,
            &["branch", "--set-upstream-to=origin/different-name"],
        )
        .unwrap();
        let check = |ahead, behind| {
            let tracking = snapshot(&repo.0).unwrap().tracking.unwrap();
            assert_eq!(tracking.name, "origin/different-name");
            assert!(!tracking.gone);
            assert_eq!(
                (tracking.ahead, tracking.behind),
                (Some(ahead), Some(behind))
            );
        };
        check(0, 0);
        run(&repo.0, &["commit", "--allow-empty", "-m", "Local"]).unwrap();
        check(1, 0);
        let local = snapshot(&repo.0).unwrap().head;
        run(&repo.0, &["switch", "--detach", &base]).unwrap();
        assert!(snapshot(&repo.0).unwrap().tracking.is_none());
        run(&repo.0, &["commit", "--allow-empty", "-m", "Remote"]).unwrap();
        let remote = snapshot(&repo.0).unwrap().head;
        run(
            &repo.0,
            &["update-ref", "refs/remotes/origin/different-name", &remote],
        )
        .unwrap();
        run(&repo.0, &["switch", "main"]).unwrap();
        check(1, 1);
        run(
            &repo.0,
            &["update-ref", "refs/remotes/origin/different-name", &local],
        )
        .unwrap();
        run(&repo.0, &["reset", "--hard", &base]).unwrap();
        check(0, 1);
        run(
            &repo.0,
            &["update-ref", "-d", "refs/remotes/origin/different-name"],
        )
        .unwrap();
        let missing = snapshot(&repo.0).unwrap().tracking.unwrap();
        assert!(missing.gone);
        assert_eq!((missing.ahead, missing.behind), (None, None));
    }

    #[test]
    fn remote_checkout_tracks_exact_remote_and_preserves_existing_work() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("file.txt"), "remote version\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "Remote version"]).unwrap();
        let remote_head = snapshot(&repo.0).unwrap().head;
        run(&repo.0, &["remote", "add", "origin", "."]).unwrap();
        for name in ["master", "feature/nested", "main"] {
            run(
                &repo.0,
                &[
                    "update-ref",
                    &format!("refs/remotes/origin/{name}"),
                    &remote_head,
                ],
            )
            .unwrap();
        }
        run(
            &repo.0,
            &[
                "symbolic-ref",
                "refs/remotes/origin/HEAD",
                "refs/remotes/origin/main",
            ],
        )
        .unwrap();
        std::fs::write(repo.0.join("file.txt"), "local version\n").unwrap();
        run(&repo.0, &["commit", "-am", "Local version"]).unwrap();
        let local_head = snapshot(&repo.0).unwrap().head;
        let before = snapshot(&repo.0).unwrap();
        assert_eq!(before.remote_branches.len(), 3);
        assert!(before
            .remote_branches
            .iter()
            .any(|b| b.name == "origin/feature/nested" && b.local_name == "feature/nested"));
        assert!(act(&repo.0, "track-branch", "", "origin/main")
            .unwrap_err()
            .contains("already exists"));
        assert_eq!(snapshot(&repo.0).unwrap().head, local_head);
        assert!(act(&repo.0, "track-branch", "", "origin/missing").is_err());
        std::fs::write(repo.0.join("file.txt"), "unsaved work\n").unwrap();
        assert!(act(&repo.0, "track-branch", "", "origin/master").is_err());
        assert_eq!(
            std::fs::read_to_string(repo.0.join("file.txt")).unwrap(),
            "unsaved work\n"
        );
        run(&repo.0, &["restore", "file.txt"]).unwrap();
        act(&repo.0, "track-branch", "", "origin/master").unwrap();
        let after = snapshot(&repo.0).unwrap();
        assert_eq!(after.branch, "master");
        assert_eq!(after.head, remote_head);
        assert_eq!(
            string(&repo.0, &["rev-parse", "--abbrev-ref", "@{upstream}"])
                .unwrap()
                .trim(),
            "origin/master"
        );
        act(&repo.0, "track-branch", "", "origin/feature/nested").unwrap();
        assert_eq!(snapshot(&repo.0).unwrap().branch, "feature/nested");
    }

    #[test]
    fn blame_uses_buffer_without_changing_disk_or_index() {
        let repo = Repo::new();
        let file = repo.0.join("file with spaces.txt");
        std::fs::write(&file, "first\nsecond\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "Initial lines"]).unwrap();
        let before = snapshot(&repo.0).unwrap();
        let lines = blame(&file, "first\nchanged\nnew\n").unwrap();
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].author, "Octode Test");
        assert_eq!(lines[0].summary, "Initial lines");
        assert!(lines[0].time > 0);
        assert_eq!(lines[1].author, "Uncommitted");
        assert_eq!(lines[2].author, "Uncommitted");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "first\nsecond\n");
        assert_eq!(snapshot(&repo.0).unwrap().staged_revision, before.staged_revision);
        assert!(blame(&repo.0.join("untracked.txt"), "new").is_err());
        assert!(blame(&file, &"x".repeat(4 * 1024 * 1024 + 1)).is_err());
    }

    #[test]
    fn batches_literal_paths_and_unstages_without_changing_worktree() {
        let repo = Repo::new();
        let names = [
            "first.php",
            "second file.php",
            ":(glob)*.php",
            "line\nbreak.php",
        ];
        let batch = |kind: &str, names: &[&str]| {
            let before = snapshot(&repo.0).unwrap();
            let request = serde_json::from_value(serde_json::json!({
                "action": kind, "paths": names,
                "expectedHead": before.head, "expectedStaged": before.staged_revision,
            }))
            .unwrap();
            action(&repo.0, request)
        };
        for name in names {
            std::fs::write(repo.0.join(name), "original\n").unwrap();
        }
        // Validate the entire batch before touching the index.
        assert!(batch("stage-many", &[names[0], "../outside"]).is_err());
        assert!(snapshot(&repo.0).unwrap().staged_revision.is_empty());
        batch("stage-many", &names).unwrap();
        assert!(snapshot(&repo.0)
            .unwrap()
            .entries
            .iter()
            .all(|entry| entry.index == "A"));
        // Unstage also works before the repository has its first commit.
        batch("unstage-many", &names).unwrap();
        assert!(snapshot(&repo.0).unwrap().staged_revision.is_empty());
        batch("stage-many", &names).unwrap();
        act(&repo.0, "commit", "", "initial").unwrap();
        std::fs::remove_file(repo.0.join(names[0])).unwrap();
        std::fs::write(repo.0.join(names[1]), "edited\n").unwrap();
        batch("stage-many", &names[..2]).unwrap();
        batch("unstage-many", &names[..2]).unwrap();
        assert!(!repo.0.join(names[0]).exists());
        assert_eq!(
            std::fs::read_to_string(repo.0.join(names[1])).unwrap(),
            "edited\n"
        );
        assert!(snapshot(&repo.0).unwrap().staged_revision.is_empty());
    }
    #[test]
    fn batch_unstage_includes_rename_source_and_rejects_stale_index() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("old"), "original\n").unwrap();
        act(&repo.0, "stage", "old", "").unwrap();
        act(&repo.0, "commit", "", "initial").unwrap();
        run(&repo.0, &["mv", "old", "renamed"]).unwrap();
        let before = snapshot(&repo.0).unwrap();
        let request = || {
            serde_json::from_value(serde_json::json!({
                "action": "unstage-many", "paths": ["renamed"],
                "expectedHead": before.head, "expectedStaged": before.staged_revision,
            }))
            .unwrap()
        };
        std::fs::write(repo.0.join("other"), "other\n").unwrap();
        act(&repo.0, "stage", "other", "").unwrap();
        assert!(action(&repo.0, request())
            .unwrap_err()
            .contains("index changed"));
        act(&repo.0, "unstage", "other", "").unwrap();
        action(&repo.0, request()).unwrap();
        assert!(snapshot(&repo.0).unwrap().staged_revision.is_empty());
        assert!(repo.0.join("renamed").exists());
        assert!(!repo.0.join("old").exists());
    }
    #[test]
    fn reads_branch_names_without_a_worktree_status_scan() {
        let repo = Repo::new();
        assert_eq!(current_branch(&repo.0).unwrap(), "main");
        std::fs::write(repo.0.join("one.txt"), "one").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "one"]).unwrap();
        run(&repo.0, &["checkout", "--detach"]).unwrap();
        assert!(current_branch(&repo.0).unwrap().starts_with("detached "));
        // A directory outside any Git worktree has no branch label.
        assert_eq!(current_branch(&std::env::temp_dir()).unwrap(), "");
    }
    #[test]
    fn handles_unusual_paths_staging_commits_branches_and_unstaging() {
        let repo = Repo::new();
        let name = "odd space →.php";
        std::fs::write(repo.0.join(name), "one\n").unwrap();
        assert_eq!(snapshot(&repo.0).unwrap().entries[0].path, name);
        act(&repo.0, "stage", name, "").unwrap();
        assert!(!snapshot(&repo.0).unwrap().staged_revision.is_empty());
        act(&repo.0, "unstage", name, "").unwrap();
        assert!(snapshot(&repo.0).unwrap().staged_revision.is_empty());
        act(&repo.0, "stage", name, "").unwrap();
        act(&repo.0, "commit", "", "First").unwrap();
        act(&repo.0, "create-branch", "", "feature").unwrap();
        std::fs::write(repo.0.join(name), "two\n").unwrap();
        // Git carries local changes when both branches have the same file.
        act(&repo.0, "switch", "", "main").unwrap();
        assert_eq!(snapshot(&repo.0).unwrap().branch, "main");
        assert!(diff(&repo.0, name, false).unwrap().contains("+two"));
        act(&repo.0, "stage", name, "").unwrap();
        act(&repo.0, "unstage", name, "").unwrap();
        assert_eq!(std::fs::read_to_string(repo.0.join(name)).unwrap(), "two\n");
    }
    #[test]
    fn branch_switch_preserves_local_work_and_refuses_overwrites() {
        let repo = Repo::new();
        let file = repo.0.join("shared.php");
        std::fs::write(&file, "base\n").unwrap();
        act(&repo.0, "stage", "shared.php", "").unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        act(&repo.0, "create-branch", "", "feature").unwrap();
        std::fs::write(&file, "feature\n").unwrap();
        act(&repo.0, "stage", "shared.php", "").unwrap();
        act(&repo.0, "commit", "", "Feature").unwrap();
        act(&repo.0, "switch", "", "main").unwrap();
        std::fs::write(repo.0.join("untracked.txt"), "keep me\n").unwrap();
        act(&repo.0, "switch", "", "feature").unwrap();
        assert_eq!(
            std::fs::read_to_string(repo.0.join("untracked.txt")).unwrap(),
            "keep me\n"
        );
        std::fs::write(&file, "unsaved work\n").unwrap();
        assert!(act(&repo.0, "switch", "", "main")
            .unwrap_err()
            .contains("overwritten"));
        assert_eq!(snapshot(&repo.0).unwrap().branch, "feature");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "unsaved work\n");
    }
    #[test]
    fn rollback_restores_only_unstaged_work_and_rejects_stale_reviews() {
        let repo = Repo::new();
        let file = repo.0.join("file.php");
        std::fs::write(&file, "base\n").unwrap();
        act(&repo.0, "stage", "file.php", "").unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        std::fs::write(&file, "staged\n").unwrap();
        act(&repo.0, "stage", "file.php", "").unwrap();
        std::fs::write(&file, "unstaged\n").unwrap();
        let reviewed = diff(&repo.0, "file.php", false).unwrap();
        let before = snapshot(&repo.0).unwrap();
        let request = |patch: String| Action {
            action: "rollback".into(),
            path: "file.php".into(),
            value: String::new(),
            remote: String::new(),
            expected_head: before.head.clone(),
            expected_branch: None,
            expected_staged: before.staged_revision.clone(),
            paths: Vec::new(),
            reviewed_diff: Some(patch),
        };
        std::fs::write(&file, "new work\n").unwrap();
        assert!(action(&repo.0, request(reviewed))
            .unwrap_err()
            .contains("changed"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "new work\n");
        action(&repo.0, request(diff(&repo.0, "file.php", false).unwrap())).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "staged\n");
        assert!(!snapshot(&repo.0).unwrap().staged_revision.is_empty());
    }
    #[test]
    fn tree_status_includes_nested_untracked_files_and_scopes_subfolders() {
        let repo = Repo::new();
        let folder = repo.0.join("nested");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("tracked.php"), "base\n").unwrap();
        act(&repo.0, "stage", "nested/tracked.php", "").unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        std::fs::write(folder.join("tracked.php"), "edited\n").unwrap();
        std::fs::create_dir(folder.join("new folder")).unwrap();
        std::fs::write(folder.join("new folder/ž line\nname.php"), "new\n").unwrap();
        std::fs::write(repo.0.join("outside.php"), "outside\n").unwrap();
        let entries = file_status(&folder).unwrap();
        assert_eq!(entries.len(), 2);
        assert!(entries
            .iter()
            .any(|entry| entry.path == "tracked.php" && entry.worktree == "M"));
        assert!(entries
            .iter()
            .any(|entry| entry.path == "new folder/ž line\nname.php" && entry.index == "?"));
        assert!(file_status(&repo.0)
            .unwrap()
            .iter()
            .any(|entry| entry.path == "nested/tracked.php"));
    }

    #[test]
    fn decodes_renames_and_conflicts() {
        let entries =
            parse_status(b"R  new name\0old name\0UU conflict.php\0?? line\nname\0").unwrap();
        assert_eq!(entries[0].original_path.as_deref(), Some("old name"));
        assert!(entries[1].conflict);
        assert_eq!(entries[2].path, "line\nname");
        assert!(path_argument("../escape").is_err());
    }
    #[test]
    fn merge_conflicts_require_marker_free_result_before_commit() {
        let repo = Repo::new();
        let file = repo.0.join("conflict.php");
        std::fs::write(&file, "base\n").unwrap();
        act(&repo.0, "stage", "conflict.php", "").unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        act(&repo.0, "create-branch", "", "incoming").unwrap();
        std::fs::write(&file, "incoming\n").unwrap();
        act(&repo.0, "stage", "conflict.php", "").unwrap();
        act(&repo.0, "commit", "", "Incoming").unwrap();
        act(&repo.0, "switch", "", "main").unwrap();
        std::fs::write(&file, "ours\n").unwrap();
        act(&repo.0, "stage", "conflict.php", "").unwrap();
        act(&repo.0, "commit", "", "Ours").unwrap();
        act(&repo.0, "merge", "", "incoming").unwrap();
        let status = snapshot(&repo.0).unwrap();
        assert!(status.merging);
        assert!(status.entries[0].conflict);
        let versions = conflict(&repo.0, "conflict.php").unwrap();
        assert_eq!(versions.base, "base\n");
        assert_eq!(versions.ours, "ours\n");
        assert_eq!(versions.theirs, "incoming\n");
        assert!(act(&repo.0, "stage", "conflict.php", "").is_err());
        assert!(act(&repo.0, "resolve", "conflict.php", "").is_err());
        std::fs::write(&file, "ours + incoming\n").unwrap();
        act(&repo.0, "resolve", "conflict.php", "").unwrap();
        act(&repo.0, "commit", "", "Resolve merge").unwrap();
        assert!(!snapshot(&repo.0).unwrap().merging);
        assert_eq!(snapshot(&repo.0).unwrap().history.len(), 4);
    }
    #[test]
    fn rename_unstage_restores_both_paths_and_literal_pathspecs() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("old name"), "original").unwrap();
        act(&repo.0, "stage", "old name", "").unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        std::fs::rename(repo.0.join("old name"), repo.0.join("new name")).unwrap();
        run(&repo.0, &["add", "--all"]).unwrap();
        let state = snapshot(&repo.0).unwrap();
        assert_eq!(state.entries[0].original_path.as_deref(), Some("old name"));
        act(&repo.0, "unstage", "new name", "").unwrap();
        assert!(snapshot(&repo.0).unwrap().staged_revision.is_empty());
        std::fs::write(repo.0.join(":(glob)*"), "literal").unwrap();
        act(&repo.0, "stage", ":(glob)*", "").unwrap();
        let state = snapshot(&repo.0).unwrap();
        assert!(state.staged_revision.contains(":(glob)*"));
        assert!(!state.staged_revision.contains("new name"));
    }
    #[test]
    fn rejects_stale_index_before_commit_and_stale_diff_before_stage() {
        let repo = Repo::new();
        let file = repo.0.join("file");
        std::fs::write(&file, "one").unwrap();
        let reviewed = diff(&repo.0, "file", false).unwrap();
        std::fs::write(&file, "two").unwrap();
        assert!(action(
            &repo.0,
            Action {
                action: "stage".into(),
                path: "file".into(),
                value: String::new(),
                remote: String::new(),
                expected_head: String::new(),
                expected_branch: None,
                expected_staged: String::new(),
                paths: Vec::new(),
                reviewed_diff: Some(reviewed),
            }
        )
        .is_err());
        act(&repo.0, "stage", "file", "").unwrap();
        let before = snapshot(&repo.0).unwrap();
        std::fs::write(&file, "three").unwrap();
        act(&repo.0, "stage", "file", "").unwrap();
        assert!(action(
            &repo.0,
            Action {
                action: "commit".into(),
                path: String::new(),
                value: "stale".into(),
                remote: String::new(),
                expected_head: before.head,
                expected_branch: None,
                expected_staged: before.staged_revision,
                paths: Vec::new(),
                reviewed_diff: None,
            }
        )
        .is_err());
        assert!(snapshot(&repo.0).unwrap().head.is_empty());
    }
    #[test]
    fn pushes_fetches_and_fast_forward_pulls_from_disposable_local_remote() {
        let repo = Repo::new();
        let remote = Repo::new();
        run(
            &remote.0,
            &["config", "receive.denyCurrentBranch", "ignore"],
        )
        .unwrap();
        std::fs::write(repo.0.join("file"), "one").unwrap();
        act(&repo.0, "stage", "file", "").unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        run(
            &repo.0,
            &["remote", "add", "origin", &remote.0.to_string_lossy()],
        )
        .unwrap();
        let network = |action_name: &str| {
            let before = snapshot(&repo.0).unwrap();
            action(
                &repo.0,
                Action {
                    action: action_name.into(),
                    path: String::new(),
                    value: String::new(),
                    remote: "origin".into(),
                    expected_head: before.head,
                    expected_branch: None,
                    expected_staged: before.staged_revision,
                    paths: Vec::new(),
                    reviewed_diff: None,
                },
            )
        };
        network("push").unwrap();
        let first = snapshot(&repo.0).unwrap().head;
        assert_eq!(snapshot(&remote.0).unwrap().head, first);
        // Update the remote index/worktree to its pushed HEAD, then create a second commit there.
        run(&remote.0, &["reset", "--hard", "HEAD"]).unwrap();
        std::fs::write(remote.0.join("file"), "two").unwrap();
        act(&remote.0, "stage", "file", "").unwrap();
        act(&remote.0, "commit", "", "Remote update").unwrap();
        network("fetch").unwrap();
        assert_eq!(snapshot(&repo.0).unwrap().head, first);
        network("pull").unwrap();
        assert_eq!(std::fs::read_to_string(repo.0.join("file")).unwrap(), "two");
    }
    #[test]
    fn sync_uses_the_configured_upstream_even_when_its_branch_name_differs() {
        let repo = Repo::new();
        let remote = Repo::new();
        run(&remote.0, &["commit", "--allow-empty", "-m", "Base"]).unwrap();
        run(&remote.0, &["switch", "-c", "team"]).unwrap();
        run(&remote.0, &["commit", "--allow-empty", "-m", "Team work"]).unwrap();
        run(&remote.0, &["switch", "main"]).unwrap();
        let untouched = commit_at(&remote.0, "HEAD").unwrap();

        run(
            &repo.0,
            &["remote", "add", "origin", &remote.0.to_string_lossy()],
        )
        .unwrap();
        run(&repo.0, &["fetch", "origin"]).unwrap();
        run(
            &repo.0,
            &["switch", "--create", "personal", "--track", "origin/team"],
        )
        .unwrap();
        run(&remote.0, &["switch", "team"]).unwrap();
        run(
            &remote.0,
            &["commit", "--allow-empty", "-m", "More team work"],
        )
        .unwrap();
        run(&remote.0, &["switch", "main"]).unwrap();

        let sync = |verb: &str, remote_ref: &str| {
            let before = snapshot(&repo.0).unwrap();
            action(
                &repo.0,
                Action {
                    action: verb.into(),
                    path: "sync-destination".into(),
                    value: remote_ref.into(),
                    remote: "origin".into(),
                    expected_head: before.head,
                    expected_branch: None,
                    expected_staged: before.staged_revision,
                    paths: Vec::new(),
                    reviewed_diff: None,
                },
            )
        };
        assert!(sync("pull", "refs/heads/wrong")
            .unwrap_err()
            .contains("upstream changed"));
        sync("pull", "refs/heads/team").unwrap();
        assert_eq!(
            commit_at(&repo.0, "HEAD").unwrap(),
            commit_at(&remote.0, "team").unwrap()
        );
        run(&repo.0, &["commit", "--allow-empty", "-m", "Personal work"]).unwrap();
        sync("push", "refs/heads/team").unwrap();
        assert_eq!(
            commit_at(&repo.0, "HEAD").unwrap(),
            commit_at(&remote.0, "team").unwrap()
        );
        assert_eq!(commit_at(&remote.0, "main").unwrap(), untouched);
        assert!(commit_at(&remote.0, "refs/heads/personal").is_err());
    }

    #[test]
    fn history_pages_and_searches_an_immutable_commit_range() {
        let repo = Repo::new();
        for number in 0..=HISTORY_PAGE {
            let label = if number == 0 {
                "[Release] initial"
            } else {
                "Later"
            };
            run(&repo.0, &["commit", "--allow-empty", "-m", label]).unwrap();
        }
        let snapshot = snapshot(&repo.0).unwrap();
        assert_eq!(snapshot.history.len(), HISTORY_PAGE);
        assert_eq!(snapshot.history[0].parents, vec![snapshot.history[1].hash.clone()]);
        assert!(snapshot.history[0].references.contains("HEAD -> main"));
        assert!(snapshot.history_has_more);
        let older = history(&repo.0, &snapshot.head, None, HISTORY_PAGE, "").unwrap();
        assert_eq!(older.commits.len(), 1);
        assert!(!older.has_more);
        let first = &older.commits[0];
        assert_eq!(first.subject, "[Release] initial");
        assert!(first.parents.is_empty());
        let matches = history(&repo.0, &snapshot.head, None, 0, "[release]").unwrap();
        assert_eq!(matches.commits.len(), 1);
        assert_eq!(matches.commits[0].hash, first.hash);
        let matches = history(
            &repo.0,
            &snapshot.head,
            None,
            0,
            &first.hash[..10].to_uppercase(),
        )
        .unwrap();
        assert_eq!(matches.commits.len(), 1);
        assert_eq!(matches.commits[0].hash, first.hash);
        assert!(
            history(&repo.0, &snapshot.head, Some(&first.hash), 0, "[release]")
                .unwrap()
                .commits
                .is_empty()
        );
    }

    #[test]
    fn divergent_comparison_rebase_and_cherry_pick_can_recover_from_conflicts() {
        let repo = Repo::new();
        let file = repo.0.join("shared.txt");
        std::fs::write(&file, "base\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "Base"]).unwrap();
        run(&repo.0, &["switch", "-c", "team"]).unwrap();
        std::fs::write(&file, "team\n").unwrap();
        run(&repo.0, &["commit", "-am", "Team work"]).unwrap();
        let target = commit_at(&repo.0, "HEAD").unwrap();
        run(&repo.0, &["switch", "main"]).unwrap();
        std::fs::write(&file, "local\n").unwrap();
        run(&repo.0, &["commit", "-am", "Local work"]).unwrap();
        let local = commit_at(&repo.0, "HEAD").unwrap();
        run(&repo.0, &["branch", "--set-upstream-to=team"]).unwrap();

        let comparison = compare(&repo.0, "upstream", "").unwrap();
        assert_eq!((comparison.ahead, comparison.behind), (1, 1));
        assert!(comparison.stat.contains("shared.txt"));
        assert!(
            compare_diff(&repo.0, &comparison.base_head, &comparison.target_head)
                .unwrap()
                .contains("+team")
        );
        let incoming = history(
            &repo.0,
            &comparison.target_head,
            Some(&comparison.base_head),
            0,
            "",
        )
        .unwrap();
        assert_eq!(incoming.commits[0].hash, target);
        assert!(act(&repo.0, "rebase-upstream", &comparison.reference, &local).is_err());
        assert!(!snapshot(&repo.0).unwrap().rebasing);
        act(&repo.0, "merge-upstream", &comparison.reference, &target).unwrap();
        assert!(snapshot(&repo.0).unwrap().merging);
        act(&repo.0, "abort-merge", "", "").unwrap();

        for (operation, abort) in [
            ("rebase", true),
            ("rebase", false),
            ("cherry-pick", true),
            ("cherry-pick", false),
        ] {
            let starting_head = commit_at(&repo.0, "HEAD").unwrap();
            let failure = if operation == "rebase" {
                act(&repo.0, "rebase-upstream", &comparison.reference, &target)
            } else {
                // Replay the original local commit onto the other side of the conflict.
                run(&repo.0, &["switch", "team"]).unwrap();
                act(&repo.0, "cherry-pick", "", &local)
            };
            failure.unwrap_err();
            let paused = snapshot(&repo.0).unwrap();
            assert_eq!(paused.rebasing, operation == "rebase");
            assert_eq!(paused.cherry_picking, operation == "cherry-pick");
            assert!(paused.entries.iter().any(|entry| entry.conflict));
            assert!(act(&repo.0, &format!("continue-{operation}"), "", "").is_err());
            assert!(act(&repo.0, "commit", "", "Premature commit").is_err());
            if abort {
                act(&repo.0, &format!("abort-{operation}"), "", "").unwrap();
                let expected = if operation == "rebase" {
                    &starting_head
                } else {
                    &target
                };
                assert_eq!(&commit_at(&repo.0, "HEAD").unwrap(), expected);
            } else {
                let data = conflict(&repo.0, "shared.txt").unwrap();
                assert_eq!(data.theirs, "local\n");
                std::fs::write(&file, "resolved\n").unwrap();
                act(&repo.0, "resolve", "shared.txt", "").unwrap();
                act(&repo.0, &format!("continue-{operation}"), "", "").unwrap();
                assert_eq!(std::fs::read_to_string(&file).unwrap(), "resolved\n");
            }
            let after = snapshot(&repo.0).unwrap();
            assert!(!after.rebasing && !after.cherry_picking && after.entries.is_empty());
        }
    }

    #[test]
    fn explicit_merge_abort_restores_pre_merge_files() {
        let repo = Repo::new();
        let file = repo.0.join("file");
        std::fs::write(&file, "base").unwrap();
        act(&repo.0, "stage", "file", "").unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        act(&repo.0, "create-branch", "", "incoming").unwrap();
        std::fs::write(&file, "incoming").unwrap();
        act(&repo.0, "stage", "file", "").unwrap();
        act(&repo.0, "commit", "", "Incoming").unwrap();
        act(&repo.0, "switch", "", "main").unwrap();
        std::fs::write(&file, "ours").unwrap();
        act(&repo.0, "stage", "file", "").unwrap();
        act(&repo.0, "commit", "", "Ours").unwrap();
        act(&repo.0, "merge", "", "incoming").unwrap();
        assert!(snapshot(&repo.0).unwrap().merging);
        act(&repo.0, "abort-merge", "", "").unwrap();
        assert!(!snapshot(&repo.0).unwrap().merging);
        assert_eq!(std::fs::read_to_string(file).unwrap(), "ours");
    }
    #[test]
    fn selected_hunks_stage_and_unstage_without_touching_working_tree() {
        let repo = Repo::new();
        let original = (1..=40)
            .map(|line| format!("line {line}\n"))
            .collect::<String>();
        std::fs::write(repo.0.join("file"), &original).unwrap();
        act(&repo.0, "stage", "file", "").unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        let edited = original
            .replace("line 2\n", "first change\n")
            .replace("line 35\n", "second change\n");
        std::fs::write(repo.0.join("file"), &edited).unwrap();
        let patch = hunks(&repo.0, "file", false).unwrap();
        assert!(patch.supported);
        assert_eq!(patch.hunks.len(), 2);
        let state = snapshot(&repo.0).unwrap();
        apply_hunks(
            &repo.0,
            HunkRequest {
                path: "file".into(),
                staged: false,
                reviewed_patch: patch.patch,
                selected: vec![0],
                expected_head: state.head,
                expected_staged: state.staged_revision,
            },
        )
        .unwrap();
        let staged = diff(&repo.0, "file", true).unwrap();
        assert!(staged.contains("+first change"));
        assert!(!staged.contains("+second change"));
        assert_eq!(
            std::fs::read_to_string(repo.0.join("file")).unwrap(),
            edited
        );
        let patch = hunks(&repo.0, "file", true).unwrap();
        let state = snapshot(&repo.0).unwrap();
        apply_hunks(
            &repo.0,
            HunkRequest {
                path: "file".into(),
                staged: true,
                reviewed_patch: patch.patch,
                selected: vec![0],
                expected_head: state.head,
                expected_staged: state.staged_revision,
            },
        )
        .unwrap();
        assert!(snapshot(&repo.0).unwrap().staged_revision.is_empty());
        assert_eq!(
            std::fs::read_to_string(repo.0.join("file")).unwrap(),
            edited
        );
        assert!(show_commit(&repo.0, &snapshot(&repo.0).unwrap().head)
            .unwrap()
            .contains("Base"));
        assert!(show_commit(&repo.0, "HEAD;echo bad").is_err());
    }
    #[test]
    fn stash_preview_includes_staged_unstaged_deleted_and_untracked_files_without_applying() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("tracked.txt"), "base\n").unwrap();
        std::fs::write(repo.0.join("deleted.txt"), "remove me\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "Base"]).unwrap();
        std::fs::write(repo.0.join("tracked.txt"), "staged\n").unwrap();
        run(&repo.0, &["add", "tracked.txt"]).unwrap();
        std::fs::write(repo.0.join("tracked.txt"), "saved work\n").unwrap();
        std::fs::remove_file(repo.0.join("deleted.txt")).unwrap();
        std::fs::write(repo.0.join("new file.txt"), "untracked\n").unwrap();
        run(&repo.0, &["stash", "push", "--include-untracked"]).unwrap();
        let stash = stashes(&repo.0).unwrap().remove(0);
        // Moving the reflog does not change which saved contents the hash opens.
        std::fs::write(repo.0.join("tracked.txt"), "newer work\n").unwrap();
        run(&repo.0, &["stash", "push"]).unwrap();
        let before = string(&repo.0, &["status", "--porcelain=v1", "-z"]).unwrap();
        let patch = show_stash(&repo.0, &stash.hash).unwrap();
        assert!(patch.contains("+saved work"));
        assert!(patch.contains("-remove me"));
        assert!(patch.contains("+untracked"));
        assert!(!patch.contains("+newer work"));
        assert_eq!(std::fs::read_to_string(repo.0.join("tracked.txt")).unwrap(), "base\n");
        assert_eq!(string(&repo.0, &["status", "--porcelain=v1", "-z"]).unwrap(), before);
        assert_eq!(stashes(&repo.0).unwrap().len(), 2);
        assert!(show_stash(&repo.0, "--all").is_err());
        run(&repo.0, &["stash", "drop", "stash@{1}"]).unwrap();
        assert!(show_stash(&repo.0, &stash.hash).is_err());
    }

    #[test]
    fn stash_checked_files_preserves_unchecked_files_and_literal_paths() {
        let repo = Repo::new();
        for name in ["checked[1].txt", "unchecked.txt", "partial.txt", "deleted.txt", "rename.txt"] {
            std::fs::write(repo.0.join(name), "base\n").unwrap();
        }
        run(&repo.0, &["add", "."]).unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        std::fs::write(repo.0.join("checked[1].txt"), "checked\n").unwrap();
        std::fs::write(repo.0.join("partial.txt"), "staged\n").unwrap();
        std::fs::remove_file(repo.0.join("deleted.txt")).unwrap();
        run(&repo.0, &["mv", "rename.txt", "renamed.txt"]).unwrap();
        std::fs::write(repo.0.join("new.txt"), "new\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        std::fs::write(repo.0.join("partial.txt"), "unstaged\n").unwrap();
        std::fs::write(repo.0.join("unchecked.txt"), "keep\n").unwrap();
        std::fs::write(repo.0.join("untracked.txt"), "keep new\n").unwrap();
        let before = snapshot(&repo.0).unwrap();
        let paths: Vec<String> = before.entries.iter().filter(|entry| entry.index != " " && entry.index != "?")
            .map(|entry| entry.path.clone()).collect();
        let request = |paths: Vec<String>, revision: String| Action {
            action: "stash-selected".into(), path: String::new(), value: "Checked work".into(), remote: String::new(),
            expected_head: before.head.clone(), expected_branch: Some(before.branch.clone()),
            expected_staged: revision, paths, reviewed_diff: None,
        };
        assert!(action(&repo.0, request(Vec::new(), before.staged_revision.clone())).is_err());
        assert!(action(&repo.0, request(paths.clone(), "stale".into())).is_err());
        action(&repo.0, request(paths, before.staged_revision.clone())).unwrap();
        assert_eq!(std::fs::read_to_string(repo.0.join("unchecked.txt")).unwrap(), "keep\n");
        assert_eq!(std::fs::read_to_string(repo.0.join("untracked.txt")).unwrap(), "keep new\n");
        assert!(!repo.0.join("new.txt").exists());
        assert!(repo.0.join("deleted.txt").exists());
        assert!(repo.0.join("rename.txt").exists());
        assert!(!repo.0.join("renamed.txt").exists());
        let stash = stashes(&repo.0).unwrap().remove(0);
        assert!(stash.subject.contains("Checked work"));
        let patch = show_stash(&repo.0, &stash.hash).unwrap();
        assert!(!patch.contains("unchecked.txt"));
        assert!(!patch.contains("untracked.txt"));
        act(&repo.0, "stash-apply", &stash.reference, &stash.hash).unwrap();
        assert_eq!(std::fs::read_to_string(repo.0.join("checked[1].txt")).unwrap(), "checked\n");
        assert_eq!(std::fs::read_to_string(repo.0.join("partial.txt")).unwrap(), "unstaged\n");
        assert_eq!(std::fs::read_to_string(repo.0.join("new.txt")).unwrap(), "new\n");
    }
    #[test]
    fn stash_checked_deletions_without_other_checked_files() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("deleted.txt"), "base\n").unwrap();
        std::fs::write(repo.0.join("unchecked.txt"), "base\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        act(&repo.0, "commit", "", "Base").unwrap();
        std::fs::remove_file(repo.0.join("deleted.txt")).unwrap();
        run(&repo.0, &["add", "deleted.txt"]).unwrap();
        std::fs::write(repo.0.join("unchecked.txt"), "keep\n").unwrap();
        let before = snapshot(&repo.0).unwrap();
        action(&repo.0, Action {
            action: "stash-selected".into(), path: String::new(), value: "Deletion only".into(), remote: String::new(),
            expected_head: before.head, expected_branch: None, expected_staged: before.staged_revision,
            paths: vec!["deleted.txt".into()], reviewed_diff: None,
        }).unwrap();
        assert!(repo.0.join("deleted.txt").exists());
        assert_eq!(std::fs::read_to_string(repo.0.join("unchecked.txt")).unwrap(), "keep\n");
        let stash = stashes(&repo.0).unwrap().remove(0);
        assert!(stash.subject.contains("Deletion only"));
        assert!(!show_stash(&repo.0, &stash.hash).unwrap().contains("unchecked.txt"));
    }
    #[test]
    fn stash_saves_staged_unstaged_and_untracked_files_together() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("tracked.txt"), "base\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "base"]).unwrap();
        std::fs::write(repo.0.join("tracked.txt"), "staged\n").unwrap();
        run(&repo.0, &["add", "tracked.txt"]).unwrap();
        std::fs::write(repo.0.join("tracked.txt"), "staged and unstaged\n").unwrap();
        std::fs::create_dir(repo.0.join("local")).unwrap();
        std::fs::write(repo.0.join("local/new.txt"), "new local file\n").unwrap();
        act(&repo.0, "stash", "", "").unwrap();
        let saved = snapshot(&repo.0).unwrap();
        assert!(saved.entries.is_empty(), "Remaining paths: {:?}", saved.entries.iter().map(|entry| (&entry.path, &entry.index, &entry.worktree)).collect::<Vec<_>>());
        assert_eq!(saved.stashes.len(), 1);
        assert!(!repo.0.join("local/new.txt").exists());
        assert_eq!(std::fs::read_to_string(repo.0.join("tracked.txt")).unwrap(), "base\n");
        let stash = &saved.stashes[0];
        act(&repo.0, "stash-apply", &stash.reference, &stash.hash).unwrap();
        assert_eq!(std::fs::read_to_string(repo.0.join("tracked.txt")).unwrap(), "staged and unstaged\n");
        assert_eq!(std::fs::read_to_string(repo.0.join("local/new.txt")).unwrap(), "new local file\n");
    }

    #[test]
    fn stash_pop_drops_only_the_selected_stash_after_success() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("file.txt"), "base\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "base"]).unwrap();
        std::fs::write(repo.0.join("file.txt"), "older\n").unwrap();
        act(&repo.0, "stash", "", "").unwrap();
        let stale = stashes(&repo.0).unwrap().remove(0);
        std::fs::write(repo.0.join("file.txt"), "newer\n").unwrap();
        act(&repo.0, "stash", "", "").unwrap();
        assert!(act(&repo.0, "stash-pop", &stale.reference, &stale.hash).is_err());
        let list = stashes(&repo.0).unwrap();
        act(&repo.0, "stash-pop", &list[1].reference, &list[1].hash).unwrap();
        assert_eq!(std::fs::read_to_string(repo.0.join("file.txt")).unwrap(), "older\n");
        assert_eq!(stashes(&repo.0).unwrap()[0].hash, list[0].hash);
        assert_eq!(stashes(&repo.0).unwrap().len(), 1);
    }

    #[test]
    fn stash_pop_keeps_stash_on_overlapping_edits_and_conflicts() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("file.txt"), "base\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "base"]).unwrap();
        std::fs::write(repo.0.join("file.txt"), "stashed\n").unwrap();
        act(&repo.0, "stash", "", "").unwrap();
        let stash = stashes(&repo.0).unwrap().remove(0);
        std::fs::write(repo.0.join("file.txt"), "local\n").unwrap();
        assert!(act(&repo.0, "stash-pop", &stash.reference, &stash.hash).is_err());
        assert_eq!(std::fs::read_to_string(repo.0.join("file.txt")).unwrap(), "local\n");
        assert_eq!(stashes(&repo.0).unwrap()[0].hash, stash.hash);
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "overlapping change"]).unwrap();
        assert!(act(&repo.0, "stash-pop", &stash.reference, &stash.hash).is_err());
        assert!(snapshot(&repo.0).unwrap().entries.iter().any(|entry| entry.conflict));
        assert_eq!(stashes(&repo.0).unwrap()[0].hash, stash.hash);
    }

    #[test]
    fn stash_apply_combines_two_stashes_and_preserves_other_local_edits() {
        let repo = Repo::new();
        for name in ["first.txt", "second.txt", "local.txt"] {
            std::fs::write(repo.0.join(name), "base\n").unwrap();
        }
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "base"]).unwrap();
        std::fs::write(repo.0.join("first.txt"), "first stash\n").unwrap();
        act(&repo.0, "stash", "", "").unwrap();
        std::fs::write(repo.0.join("second.txt"), "second stash\n").unwrap();
        act(&repo.0, "stash", "", "").unwrap();
        let list = stashes(&repo.0).unwrap();
        std::fs::write(repo.0.join("local.txt"), "keep local edits\n").unwrap();
        for stash in &list {
            act(&repo.0, "stash-apply", &stash.reference, &stash.hash).unwrap();
        }
        assert_eq!(std::fs::read_to_string(repo.0.join("first.txt")).unwrap(), "first stash\n");
        assert_eq!(std::fs::read_to_string(repo.0.join("second.txt")).unwrap(), "second stash\n");
        assert_eq!(std::fs::read_to_string(repo.0.join("local.txt")).unwrap(), "keep local edits\n");
        assert_eq!(stashes(&repo.0).unwrap().len(), 2);
        assert!(act(&repo.0, "stash-apply", &list[0].reference, &list[0].hash).is_err());
        assert_eq!(std::fs::read_to_string(repo.0.join("local.txt")).unwrap(), "keep local edits\n");
    }

    #[test]
    fn branch_management_stash_selection_and_revert_leave_reviewable_state() {
        let repo = Repo::new();
        std::fs::write(repo.0.join("file.txt"), "base\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "base"]).unwrap();
        run(&repo.0, &["branch", "old-name"]).unwrap();
        act(&repo.0, "rename-branch", "old-name", "new-name").unwrap();
        assert!(snapshot(&repo.0)
            .unwrap()
            .branches
            .contains(&"new-name".into()));
        assert!(act(&repo.0, "delete-branch", "main", "").is_err());
        act(&repo.0, "delete-branch", "new-name", "").unwrap();
        std::fs::write(repo.0.join("file.txt"), "first stash\n").unwrap();
        act(&repo.0, "stash", "", "").unwrap();
        let first = stashes(&repo.0).unwrap().remove(0);
        std::fs::write(repo.0.join("file.txt"), "second stash\n").unwrap();
        act(&repo.0, "stash", "", "").unwrap();
        assert!(act(&repo.0, "stash-drop", &first.reference, &first.hash).is_err());
        let list = stashes(&repo.0).unwrap();
        assert_eq!(list.len(), 2);
        act(&repo.0, "stash-apply", &list[1].reference, &list[1].hash).unwrap();
        assert_eq!(
            std::fs::read_to_string(repo.0.join("file.txt")).unwrap(),
            "first stash\n"
        );
        assert_eq!(stashes(&repo.0).unwrap().len(), 2);
        run(&repo.0, &["restore", "file.txt"]).unwrap();
        act(&repo.0, "stash-drop", &list[0].reference, &list[0].hash).unwrap();
        assert_eq!(stashes(&repo.0).unwrap().len(), 1);
        std::fs::write(repo.0.join("file.txt"), "updated\n").unwrap();
        run(&repo.0, &["add", "."]).unwrap();
        run(&repo.0, &["commit", "-m", "update"]).unwrap();
        let head = snapshot(&repo.0).unwrap().head;
        act(&repo.0, "revert", "", &head).unwrap();
        let after = snapshot(&repo.0).unwrap();
        assert_eq!(after.head, head);
        assert!(!after.staged_revision.is_empty());
        assert_eq!(
            std::fs::read_to_string(repo.0.join("file.txt")).unwrap(),
            "base\n"
        );
        assert!(act(&repo.0, "revert", "", &head).is_err());
    }
    #[test]
    fn unmerged_branches_are_not_deleted() {
        let repo = Repo::new();
        run(&repo.0, &["commit", "--allow-empty", "-m", "base"]).unwrap();
        run(&repo.0, &["switch", "-c", "feature"]).unwrap();
        run(&repo.0, &["commit", "--allow-empty", "-m", "feature"]).unwrap();
        run(&repo.0, &["switch", "main"]).unwrap();
        assert!(act(&repo.0, "delete-branch", "feature", "").is_err());
        assert!(snapshot(&repo.0)
            .unwrap()
            .branches
            .contains(&"feature".into()));
    }
    #[test]
    fn conflicted_reverts_offer_abort_without_losing_the_pre_revert_commit() {
        let repo = Repo::new();
        for (text, message) in [
            ("base\n", "base"),
            ("updated\n", "update"),
            ("later\n", "later"),
        ] {
            std::fs::write(repo.0.join("file.txt"), text).unwrap();
            run(&repo.0, &["add", "."]).unwrap();
            run(&repo.0, &["commit", "-m", message]).unwrap();
        }
        let head = snapshot(&repo.0).unwrap().head;
        let older = string(&repo.0, &["rev-parse", "HEAD~1"])
            .unwrap()
            .trim()
            .to_owned();
        act(&repo.0, "revert", "", &older).unwrap();
        let status = snapshot(&repo.0).unwrap();
        assert!(status.reverting);
        assert!(status.entries.iter().any(|entry| entry.conflict));
        assert!(act(&repo.0, "create-branch", "", "blocked").is_err());
        act(&repo.0, "abort-revert", "", "").unwrap();
        assert!(!snapshot(&repo.0).unwrap().reverting);
        assert_eq!(snapshot(&repo.0).unwrap().head, head);
        assert_eq!(
            std::fs::read_to_string(repo.0.join("file.txt")).unwrap(),
            "later\n"
        );
    }
}
