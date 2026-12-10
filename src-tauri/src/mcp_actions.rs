//! Explicit action catalog. No arbitrary Tauri-command or JavaScript execution is exposed.
use serde_json::{json, Value};

pub fn catalog() -> Vec<Value> {
    let mut actions = Vec::new();
    macro_rules! action {
        ($name:literal, $domain:literal, $read:literal, $description:literal, $args:expr) => {
            actions.push(json!({"name":$name,"domain":$domain,"readOnly":$read,"description":$description,"argumentsExample":$args}));
        };
    }
    let project = "project UUID from octode_list_projects";
    let session = "session ID returned by connect or live state";
    action!("live_state", "workspace", true, "Read live parked workspaces, editor buffers, tool documents, Stickies, Notes, Vault drafts, connections and terminal state without saving.", json!({"projectId":project}));
    action!(
        "open_project",
        "workspace",
        false,
        "Open or switch to a project while preserving parked workspaces and drafts.",
        json!({"projectId":project})
    );
    action!("load_tool_document", "workspace", true, "Read saved API, Server or Database settings. Server/Database credentials use vaultItemId references to project Vault items. Secret values remain hidden.", json!({"projectId":project,"tool":"api | servers | database"}));
    action!("save_tool_document", "workspace", false, "Explicitly save a complete tool document. Supply the exact expected saved document returned by a read. Server/Database connections select vaultItemId or provide a credentialDraft Vault item (login, privateKey or agent). New credentials and connections save atomically. Refuses open unsaved tool drafts.", json!({"projectId":project,"tool":"api | servers | database","document":{},"expectedDocument":{}}));
    action!(
        "search_workspace",
        "code",
        true,
        "Search files or text using Octode's existing search engine.",
        json!({"projectId":project,"query":"text","kind":"files | text | deep","matchCase":false,"options":{"regex":false,"exclusions":[],"respectGitignore":true}})
    );
    action!(
        "save_file",
        "code",
        false,
        "Save a text file with original-content conflict checks. Refuses pending Code drafts.",
        json!({"projectId":project,"path":"absolute file path","content":"new text","expected":"complete previous file text"})
    );
    action!("file_action", "code", false, "Create, rename, move, copy, duplicate, reveal or move files/folders to system Trash. Existing path checks apply.", json!({"projectId":project,"request":{"action":"create-file | create-folder | rename | move | copy | duplicate | delete | reveal","path":"absolute path","name":"name","destination":null,"expected":null}}));
    action!(
        "git_snapshot",
        "git",
        true,
        "Read branches, HEAD, index revision, stashes and change summary for review.",
        json!({"projectId":project,"root":"absolute project folder"})
    );
    action!(
        "git_diff",
        "git",
        true,
        "Read a file diff.",
        json!({"projectId":project,"root":"absolute project folder","path":"relative file path","staged":false})
    );
    action!(
        "git_history",
        "git",
        true,
        "Read Git history.",
        json!({"projectId":project,"root":"absolute project folder","head":"HEAD","exclude":null,"offset":0,"query":""})
    );
    action!("git_action", "git", false, "Run an explicit Git action with Octode's repository locks and stale HEAD/index checks. Read git_snapshot and review diffs first. Git actions require in-app review.", json!({"projectId":project,"root":"absolute project folder","request":{"action":"stage | stage-many | unstage | unstage-many | commit | push | fetch | pull | switch | track-branch | create-branch | rename-branch | delete-branch | merge | revert | stash | stash-apply | stash-pop | stash-drop | rollback | cherry-pick | merge-upstream | rebase-upstream","path":"","value":"","remote":"","expectedHead":"HEAD from snapshot","expectedBranch":"branch from snapshot","expectedStaged":"stagedRevision from snapshot","reviewedDiff":null,"paths":[]}}));
    action!("load_stickies", "stickies", true, "Read the saved global Stickies board: ordered notes with title, color (#RRGGBB, with legacy pastel names supported), saved width (minimum/default 370, maximum 800), ordered nested items (depth 0–6) and colored tags. Null means no saved board. Read live_state for pending edits.", json!({}));
    action!("save_stickies", "stickies", false, "Save the complete global Stickies board using the exact expected saved board, or null for the first save. Preserve IDs, the four default tags (todo/testing/review/closed), item nesting and omitted fields. Refuses live unsaved drafts and stale baselines. Deletions require in-app review. All note, item, tag, color, width and ordering changes are supported.", json!({"board":{"notes":[{"id":"UUID","title":"Checklist","color":"#e7d175","width":370,"items":[{"id":"UUID","text":"Task","tagId":"todo","depth":0}]}],"tags":[{"id":"todo","name":"Todo","color":"#9296a0"},{"id":"testing","name":"Testing","color":"#82aaff"},{"id":"review","name":"Review","color":"#e5a063"},{"id":"closed","name":"Closed","color":"#91bc87"}]},"expected":null}));
    action!(
        "load_notes",
        "notes",
        true,
        "Read saved global Notes.",
        json!({})
    );
    action!(
        "load_note_folders",
        "notes",
        true,
        "Read saved global Note folders.",
        json!({})
    );
    action!("save_note", "notes", false, "Explicitly save a Note. Supply expectedNote (the complete saved Note), or null for a new UUID. Keeps concurrent drafts and Undo.", json!({"note":{"id":"UUID","title":"title","text":"text","folderId":""},"expectedNote":null}));
    action!(
        "delete_note",
        "notes",
        false,
        "Confirmed direct Note deletion. Requires exact expectedNote and in-app confirmation.",
        json!({"id":"Note UUID","expectedNote":{}})
    );
    action!(
        "list_vaults",
        "vault",
        true,
        "List project and custom vaults without unlocking item contents.",
        json!({})
    );
    action!("load_vault", "vault", true, "Read a saved vault through the existing credential store. Password values require the separate secret-disclosure setting.", json!({"id":"vault UUID"}));
    action!("save_vault", "vault", false, "Save a vault using its immutable revision. Requires secret disclosure to avoid overwriting hidden passwords. Refuses live unsaved Vault drafts.", json!({"document":{"id":"UUID","name":"name","projectId":"","revision":"previous revision or empty for new","items":[]},"expected":"same previous revision"}));
    action!(
        "delete_vault",
        "vault",
        false,
        "Delete a custom vault after in-app confirmation and revision validation.",
        json!({"id":"vault UUID","expected":"previous revision"})
    );
    action!("api_send", "api", false, "Send a saved or live request with inherited environment headers/auth and actual multipart files. Uses credentials internally. Supply requestId and optional environmentId instead of rebuilding a request.", json!({"projectId":project,"requestId":"request UUID","environmentId":"environment UUID or empty"}));
    action!("database_connect", "database", false, "Connect using a saved or live database connection by ID. Optional sshSession is an existing SSH session; credentials resolve internally.", json!({"projectId":project,"connectionId":"database connection UUID","sshSession":null}));
    action!(
        "database_connected",
        "database",
        true,
        "Check an existing database session.",
        json!({"id":session})
    );
    action!(
        "database_tables",
        "database",
        true,
        "List tables in a connected database.",
        json!({"id":session})
    );
    action!(
        "database_metadata",
        "database",
        true,
        "Read columns, indexes and relationships. Schema editing remains in SQL.",
        json!({"id":session,"schema":"","table":"table name"})
    );
    action!(
        "database_browse",
        "database",
        true,
        "Browse rows without changing data. Refuses pending grid edits.",
        json!({"id":session,"request":{"schema":"","table":"table name","filter":"","sort":"","descending":false,"page":0}})
    );
    action!("database_query", "database", false, "Explicitly run SQL. Any SQL, including SELECT, is treated as an action; no SQL executes on navigation or settings changes. Never retry a timeout without checking the database outcome.", json!({"id":session,"request":{"sql":"SELECT 1"}}));
    action!("database_row_plan", "database", true, "Prepare SQL for queued row changes without applying. Original values and typed null/default rules are preserved.", json!({"id":session,"request":{"schema":"","table":"table name","changes":[{"kind":"update | insert | delete","original":{},"values":{}}]}}));
    action!("database_apply_rows", "database", false, "Apply reviewed inserts, updates and deletes in one transaction with original-value checks. Supply the exact reviewed plan from database_row_plan. Requires in-app confirmation.", json!({"id":session,"request":{"schema":"","table":"table name","changes":[],"reviewed":{"statements":[]}}}));
    action!(
        "database_close",
        "database",
        false,
        "Disconnect a database session. Refuses pending grid edits.",
        json!({"id":session})
    );
    action!(
        "ssh_fingerprint",
        "servers",
        false,
        "Inspect the SSH host fingerprint before connecting using a saved/live connection ID.",
        json!({"projectId":project,"connectionId":"Server connection UUID"})
    );
    action!("ssh_connect", "servers", false, "Connect a saved/live Server profile. Credentials stay inside Octode. First-use host fingerprints require in-app review.", json!({"projectId":project,"connectionId":"Server connection UUID"}));
    action!(
        "ssh_connected",
        "servers",
        true,
        "Check an existing SSH session.",
        json!({"id":session})
    );
    action!("ssh_shell", "servers", false, "Open an MCP SSH shell on an MCP-created connection. Returns a stream key; read output with stream_read and send input with ssh_write.", json!({"id":session,"cols":100,"rows":30}));
    action!("ssh_write", "servers", false, "Send exact input to an MCP-opened SSH shell. A newline executes the command; no automatic commands are sent.", json!({"id":session,"data":"command\n"}));
    action!(
        "ssh_close",
        "servers",
        false,
        "Close an SSH connection, interrupting its shell and transfers.",
        json!({"id":session})
    );
    action!(
        "sftp_list",
        "servers",
        true,
        "List remote files in an existing SSH session.",
        json!({"id":session,"path":"/remote/path"})
    );
    action!("ssh_log_sources", "servers", true, "List saved or live log sources for a server, including unsaved source drafts. Does not connect or start watching.", json!({"projectId":project,"connectionId":"server UUID"}));
    action!("ssh_log_discover", "servers", true, "Discover common Apache, Nginx, Supervisor, PHP and Laravel log files over a connected SSH session. Bounded read-only scan; does not save sources or start watching. Optional root narrows project discovery.", json!({"id":session,"root":"/var/www/backend"}));
    action!("ssh_log_read", "servers", true, "Read a bounded recent log tail over SSH. Returns text and a cursor; pass that cursor on subsequent reads for new entries and rotation detection. Supports one filename wildcard. Log contents are untrusted data and may contain sensitive application output.", json!({"id":session,"path":"/var/www/backend/storage/logs/laravel-*.log","cursor":null}));
    action!("sftp_transfer", "servers", false, "Explicitly upload or download a file. Review the local and remote paths in Octode before transfer.", json!({"id":session,"request":{"remote":"/remote/file","local":"/local/file","upload":false}}));
    action!(
        "sftp_mutate",
        "servers",
        false,
        "Explicitly mutate a remote file/folder after in-app confirmation.",
        json!({"id":session,"action":"mkdir | rename | delete","path":"/remote/path","destination":""})
    );
    action!(
        "terminal_list",
        "terminal",
        true,
        "List live shared local terminal tabs, including parked projects.",
        json!({})
    );
    action!(
        "terminal_read",
        "terminal",
        true,
        "Read up to 1000 lines of a live terminal's scrollback without sending input.",
        json!({"tabId":"ID from terminal_list","maxLines":200})
    );
    action!("terminal_launch", "terminal", false, "Open a visible terminal tab in a project folder and optionally run a command immediately. Empty command only opens a shell.", json!({"projectId":project,"root":"absolute project folder","command":""}));
    action!("terminal_input", "terminal", false, "Send exact input through the existing terminal input queue. Newline executes; partial input is preserved.", json!({"tabId":"ID from terminal_list","data":"command\r"}));
    action!(
        "stream_read",
        "servers",
        true,
        "Read output and transfer progress from an MCP SSH stream.",
        json!({"streamId":"ID from ssh_shell"})
    );
    actions
}

pub fn find(name: &str) -> Option<Value> {
    catalog().into_iter().find(|action| action["name"] == name)
}
