use crate::{
    mcp_protocol,
    mcp_transport::{self, DesktopServer},
    projects::Store,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State, WebviewWindow};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    enabled: bool,
    allow_actions: bool,
    allow_secrets: bool,
}

struct Runtime {
    server: Option<DesktopServer>,
    error: Option<String>,
    settings: Settings,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeRequest {
    id: String,
    action: String,
    arguments: Value,
    allow_secrets: bool,
    expires_at: u64,
}
struct Pending {
    request: BridgeRequest,
    claimed: bool,
    sender: std::sync::mpsc::Sender<Result<Value, String>>,
}

pub struct McpService {
    directory: PathBuf,
    name: String,
    runtime: Mutex<Runtime>,
    operations: Mutex<()>,
    pending: Mutex<std::collections::HashMap<String, Pending>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    enabled: bool,
    codex_available: bool,
    registered: bool,
    other_registration: bool,
    active_clients: usize,
    server_name: String,
    error: Option<String>,
    allow_actions: bool,
    allow_secrets: bool,
}

impl McpService {
    pub fn new(directory: PathBuf, identifier: &str) -> Self {
        // QA and development profiles must not take over the user's main registration.
        let name = if identifier == "dev.octode.searchcheck" {
            "octode-search-check"
        } else if identifier == "dev.octode.autosavecheck" {
            "octode-check"
        } else {
            "octode"
        };
        Self {
            directory,
            name: name.into(),
            runtime: Mutex::new(Runtime {
                server: None,
                error: None,
                settings: Settings::default(),
            }),
            operations: Mutex::new(()),
            pending: Mutex::new(std::collections::HashMap::new()),
        }
    }

    fn descriptor(&self) -> PathBuf {
        self.directory.join("mcp-endpoint.json")
    }
    fn settings(&self) -> PathBuf {
        self.directory.join("mcp-settings.json")
    }
    fn arguments(&self) -> Vec<String> {
        vec![
            "--octode-mcp".into(),
            self.descriptor().to_string_lossy().into_owned(),
        ]
    }

    pub fn restore(&self, app: tauri::AppHandle) {
        let result = match fs::read(self.settings()) {
            Ok(bytes) => serde_json::from_slice::<Settings>(&bytes)
                .map_err(|_| "Could not read MCP settings".to_string())
                .and_then(|settings| {
                    if let Ok(mut runtime) = self.runtime.lock() {
                        runtime.settings = settings.clone();
                    }
                    if settings.enabled {
                        self.enable(app)
                    } else {
                        Ok(())
                    }
                }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("Could not read MCP settings".into()),
        };
        if let Err(error) = result {
            if let Ok(mut runtime) = self.runtime.lock() {
                runtime.error = Some(error);
            }
        }
    }

    fn enable(&self, app: tauri::AppHandle) -> Result<(), String> {
        let mut runtime = self.runtime.lock().map_err(|e| e.to_string())?;
        if runtime.server.is_some() {
            return Ok(());
        }
        let handler = Arc::new(move |name: &str, args: &Value| match name {
            "octode_list_actions" => Ok(json!(crate::mcp_actions::catalog()
                .into_iter()
                .filter(|action| args["domain"]
                    .as_str()
                    .is_none_or(|domain| action["domain"] == domain))
                .collect::<Vec<_>>())),
            "octode_invoke" => app.state::<McpService>().dispatch(&app, args),
            "octode_status" => {
                let service = app.state::<McpService>();
                let runtime = service.runtime.lock().map_err(|e| e.to_string())?;
                Ok(
                    json!({"profile":app.config().identifier,"allowActions":runtime.settings.allow_actions,"allowSecrets":runtime.settings.allow_secrets,"domains":["workspace","code","git","stickies","notes","vault","api","database","servers","terminal"]}),
                )
            }
            _ => call(&app.state::<Store>(), &app.config().identifier, name, args),
        });
        let server = DesktopServer::start(self.descriptor(), handler)?;
        let settings = Settings {
            enabled: true,
            ..runtime.settings.clone()
        };
        mcp_transport::private_json(&self.settings(), &settings)?;
        runtime.settings = settings;
        runtime.server = Some(server);
        runtime.error = None;
        Ok(())
    }

    fn disable(&self) -> Result<(), String> {
        let mut runtime = self.runtime.lock().map_err(|e| e.to_string())?;
        // Revoke access even if persisting the disabled state fails.
        runtime.server = None;
        runtime.error = None;
        runtime.settings.enabled = false;
        if let Ok(mut pending) = self.pending.lock() {
            for (_, job) in pending.drain() {
                let _ = job.sender.send(Err("Octode MCP disconnected. A started action may still finish; verify its outcome before retrying.".into()));
            }
        }
        mcp_transport::private_json(&self.settings(), &runtime.settings)
    }

    fn registration(&self, cli: &Path) -> Result<Option<Value>, String> {
        let output = codex(cli, &["mcp".into(), "list".into(), "--json".into()])?;
        let list: Vec<Value> = serde_json::from_slice(&output)
            .map_err(|_| "Codex returned an invalid MCP configuration".to_string())?;
        Ok(list.into_iter().find(|entry| entry["name"] == self.name))
    }

    fn owns(&self, registration: &Value) -> bool {
        owns_registration(registration, &self.arguments())
    }

    fn status(&self) -> Result<Status, String> {
        let cli = find_codex();
        let registration = cli.as_ref().map(|cli| self.registration(cli)).transpose();
        let (entry, config_error) = match registration {
            Ok(entry) => (entry.flatten(), None),
            Err(error) => (None, Some(error)),
        };
        let executable = std::env::current_exe().map_err(|e| e.to_string())?;
        let registered = entry.as_ref().is_some_and(|entry| {
            self.owns(entry)
                && entry["transport"]["command"].as_str() == executable.to_str()
                && entry["enabled"] != false
        });
        let other_registration = entry.as_ref().is_some_and(|entry| !self.owns(entry));
        let runtime = self.runtime.lock().map_err(|e| e.to_string())?;
        Ok(Status {
            enabled: runtime.server.is_some(),
            codex_available: cli.is_some(),
            registered,
            other_registration,
            active_clients: runtime
                .server
                .as_ref()
                .map(DesktopServer::clients)
                .unwrap_or_default(),
            server_name: self.name.clone(),
            error: config_error.or_else(|| runtime.error.clone()),
            allow_actions: runtime.settings.allow_actions,
            allow_secrets: runtime.settings.allow_secrets,
        })
    }

    fn connect(&self, app: tauri::AppHandle) -> Result<Status, String> {
        let cli = find_codex()
            .ok_or("Codex CLI was not found. Install Codex CLI, then refresh this panel.")?;
        if self
            .registration(&cli)?
            .as_ref()
            .is_some_and(|entry| !self.owns(entry))
        {
            return Err(format!("Codex already has a different '{}' server. Remove or rename it in Codex before connecting this profile. Your existing configuration was preserved.", self.name));
        }
        let was_enabled = self
            .runtime
            .lock()
            .map_err(|e| e.to_string())?
            .server
            .is_some();
        self.enable(app)?;
        let result = (|| {
            self.test_bridge()?;
            let mut args = vec![
                "mcp".into(),
                "add".into(),
                self.name.clone(),
                "--".into(),
                std::env::current_exe()
                    .map_err(|e| e.to_string())?
                    .to_string_lossy()
                    .into_owned(),
            ];
            args.extend(self.arguments());
            codex(&cli, &args)?;
            let status = self.status()?;
            if !status.registered {
                return Err(
                    "Codex registration could not be verified. Refresh and reconnect.".into(),
                );
            }
            Ok(status)
        })();
        if result.is_err() && !was_enabled {
            let _ = self.disable();
        }
        result
    }

    fn disconnect(&self) -> Result<Status, String> {
        // Disable first, including existing clients. CLI errors cannot leave access open.
        self.disable()?;
        if let Some(cli) = find_codex() {
            if self
                .registration(&cli)?
                .as_ref()
                .is_some_and(|entry| self.owns(entry))
            {
                codex(&cli, &["mcp".into(), "remove".into(), self.name.clone()])?;
            }
        }
        self.status()
    }

    fn test_bridge(&self) -> Result<(), String> {
        if self
            .runtime
            .lock()
            .map_err(|e| e.to_string())?
            .server
            .is_none()
        {
            return Err("Connect Codex first".into());
        }
        let mut child = Command::new(std::env::current_exe().map_err(|e| e.to_string())?)
            .args(self.arguments())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Could not start the Octode MCP helper".to_string())?;
        let result = (|| {
            let mut input = child.stdin.take().ok_or("MCP helper input unavailable")?;
            let mut output =
                BufReader::new(child.stdout.take().ok_or("MCP helper output unavailable")?);
            let (sender, receiver) = std::sync::mpsc::channel();
            std::thread::spawn(move || {
                let result = (|| {
                    writeln!(input, "{}", json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":mcp_protocol::VERSION,"capabilities":{},"clientInfo":{"name":"octode-connection-test","version":"1"}}})).map_err(|e| e.to_string())?;
                    let initialized: Value = serde_json::from_str(
                        &mcp_transport::frame(&mut output, mcp_protocol::MAX_RESPONSE)?
                            .ok_or("MCP helper stopped")?,
                    )
                    .map_err(|e| e.to_string())?;
                    if initialized["result"]["serverInfo"]["name"] != "octode" {
                        return Err("MCP initialization failed".to_string());
                    }
                    writeln!(
                        input,
                        "{}",
                        json!({"jsonrpc":"2.0","method":"notifications/initialized"})
                    )
                    .map_err(|e| e.to_string())?;
                    writeln!(
                        input,
                        "{}",
                        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"})
                    )
                    .map_err(|e| e.to_string())?;
                    let catalog: Value = serde_json::from_str(
                        &mcp_transport::frame(&mut output, mcp_protocol::MAX_RESPONSE)?
                            .ok_or("MCP helper stopped")?,
                    )
                    .map_err(|e| e.to_string())?;
                    if catalog["result"]["tools"].as_array().map(Vec::len)
                        != Some(mcp_protocol::tools().len())
                    {
                        return Err("MCP tool discovery failed".to_string());
                    }
                    writeln!(input, "{}", json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"octode_status","arguments":{}}})).map_err(|e| e.to_string())?;
                    let response: Value = serde_json::from_str(
                        &mcp_transport::frame(&mut output, mcp_protocol::MAX_RESPONSE)?
                            .ok_or("MCP helper stopped")?,
                    )
                    .map_err(|e| e.to_string())?;
                    if response["result"]["isError"] != false {
                        return Err("MCP tool call failed".to_string());
                    }
                    writeln!(input, "{}", json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"octode_invoke","arguments":{"action":"terminal_list","arguments":{}}}})).map_err(|e| e.to_string())?;
                    let live: Value = serde_json::from_str(
                        &mcp_transport::frame(&mut output, mcp_protocol::MAX_RESPONSE)?
                            .ok_or("MCP helper stopped")?,
                    )
                    .map_err(|e| e.to_string())?;
                    if live["result"]["isError"] != false {
                        return Err("The live workspace bridge did not respond. Reopen Octode and try again.".to_string());
                    }
                    Ok(())
                })();
                let _ = sender.send(result);
            });
            receiver
                .recv_timeout(Duration::from_secs(10))
                .map_err(|_| {
                    "MCP connection test timed out. Keep Octode open and try again.".to_string()
                })?
        })();
        let _ = child.kill();
        let _ = child.wait();
        result
    }
}

impl McpService {
    fn dispatch(&self, app: &tauri::AppHandle, args: &Value) -> Result<Value, String> {
        let name = args["action"].as_str().ok_or("Choose an Octode action")?;
        let definition = crate::mcp_actions::find(name)
            .ok_or("Unknown Octode action. Call octode_list_actions first.")?;
        let runtime = self.runtime.lock().map_err(|e| e.to_string())?;
        if runtime.server.is_none() {
            return Err("Octode MCP is disabled".into());
        }
        if definition["readOnly"] != true && !runtime.settings.allow_actions {
            return Err(
                "Enable Allow actions in Octode Settings → MCP to run this operation.".into(),
            );
        }
        let arguments = args["arguments"].clone();
        if !arguments.is_object() {
            return Err("Action arguments must be an object".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_millis() as u64;
        let request = BridgeRequest {
            id: id.clone(),
            action: name.into(),
            arguments,
            allow_secrets: runtime.settings.allow_secrets,
            expires_at: now + 55_000,
        };
        let (sender, receiver) = std::sync::mpsc::channel();
        self.pending.lock().map_err(|e| e.to_string())?.insert(
            id.clone(),
            Pending {
                request,
                claimed: false,
                sender,
            },
        );
        drop(runtime);
        let result = app.emit_to("main", "octode-mcp-request", json!({"id":id})).map_err(|e| e.to_string()).and_then(|_| receiver.recv_timeout(Duration::from_secs(55)).map_err(|_| "Octode operation timed out. A started action may still finish. Check its outcome before retrying.".to_string())?);
        self.pending.lock().map_err(|e| e.to_string())?.remove(&id);
        result
    }
}

#[tauri::command]
pub fn mcp_claim_request(
    window: WebviewWindow,
    service: State<'_, McpService>,
    id: String,
) -> Result<BridgeRequest, String> {
    if window.label() != "main" {
        return Err("Use the main workspace".into());
    }
    let runtime = service.runtime.lock().map_err(|e| e.to_string())?;
    if runtime.server.is_none() {
        return Err("MCP is disconnected".into());
    }
    let mut pending = service.pending.lock().map_err(|e| e.to_string())?;
    let job = pending.get_mut(&id).ok_or("MCP request expired")?;
    let definition = crate::mcp_actions::find(&job.request.action).ok_or("Unknown action")?;
    if job.claimed || (definition["readOnly"] != true && !runtime.settings.allow_actions) {
        return Err("MCP request is no longer authorized".into());
    }
    job.claimed = true;
    job.request.allow_secrets = runtime.settings.allow_secrets;
    Ok(job.request.clone())
}

#[tauri::command]
pub fn mcp_validate_request(
    window: WebviewWindow,
    service: State<'_, McpService>,
    id: String,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Use the main workspace".into());
    }
    let runtime = service.runtime.lock().map_err(|e| e.to_string())?;
    let pending = service.pending.lock().map_err(|e| e.to_string())?;
    let job = pending
        .get(&id)
        .ok_or("MCP request expired or disconnected. No further steps were started.")?;
    let definition = crate::mcp_actions::find(&job.request.action).ok_or("Unknown action")?;
    if !job.claimed
        || runtime.server.is_none()
        || (definition["readOnly"] != true && !runtime.settings.allow_actions)
    {
        return Err("MCP access was revoked. No further steps were started.".into());
    }
    Ok(runtime.settings.allow_secrets)
}

#[tauri::command]
pub fn mcp_complete_request(
    window: WebviewWindow,
    service: State<'_, McpService>,
    id: String,
    result: Option<Value>,
    error: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Use the main workspace".into());
    }
    let mut pending = service.pending.lock().map_err(|e| e.to_string())?;
    if let Some(job) = pending.remove(&id) {
        if !job.claimed {
            return Err("MCP request was not claimed".into());
        }
        let _ = job.sender.send(match error {
            Some(error) => Err(error),
            None => Ok(result.unwrap_or(Value::Null)),
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn mcp_set_access(
    window: WebviewWindow,
    app: tauri::AppHandle,
    allow_actions: bool,
    allow_secrets: bool,
) -> Result<Status, String> {
    if window.label() != "main" {
        return Err("Manage MCP from the main window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let service = app.state::<McpService>();
        let _guard = service.operations.lock().map_err(|e| e.to_string())?;
        {
            let mut runtime = service.runtime.lock().map_err(|e| e.to_string())?;
            let settings = Settings {
                enabled: runtime.server.is_some(),
                allow_actions,
                allow_secrets,
            };
            mcp_transport::private_json(&service.settings(), &settings)?;
            runtime.settings = settings;
        }
        service.status()
    })
    .await
    .map_err(|_| "Could not update MCP access".to_string())?
}

fn owns_registration(entry: &Value, arguments: &[String]) -> bool {
    entry["transport"]["type"] == "stdio" && entry["transport"]["args"] == json!(arguments)
}

fn find_codex() -> Option<PathBuf> {
    let binary = if cfg!(windows) { "codex.exe" } else { "codex" };
    let mut directories: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        directories.extend([
            home.join(".local/bin"),
            home.join(".cargo/bin"),
            home.join(".npm-global/bin"),
        ]);
        if let Ok(versions) = fs::read_dir(home.join(".nvm/versions/node")) {
            let mut versions: Vec<_> = versions
                .filter_map(Result::ok)
                .map(|entry| entry.path().join("bin"))
                .collect();
            versions.sort();
            versions.reverse();
            directories.extend(versions);
        }
    }
    directories.extend([
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ]);
    directories
        .into_iter()
        .map(|directory| directory.join(binary))
        .find(|path| {
            if !path.is_file() {
                return false;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::metadata(path).is_ok_and(|metadata| metadata.permissions().mode() & 0o111 != 0)
            }
            #[cfg(not(unix))]
            {
                true
            }
        })
}

fn codex(cli: &Path, args: &[String]) -> Result<Vec<u8>, String> {
    let mut child = Command::new(cli)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Could not run Codex CLI. Check your Codex installation.".to_string())?;
    let output = child.stdout.take().ok_or("Codex output unavailable")?;
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = output.take(1024 * 1024 + 1).read_to_end(&mut bytes);
        let _ = sender.send(result.map(|_| bytes));
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return Err("Codex could not update or read its MCP configuration. Check Codex's configuration permissions and refresh.".into());
                }
                let bytes = receiver
                    .recv_timeout(Duration::from_secs(2))
                    .map_err(|_| "Codex output timed out".to_string())?
                    .map_err(|_| "Could not read Codex output".to_string())?;
                if bytes.len() > 1024 * 1024 {
                    return Err("Codex configuration exceeds the MCP setup limit".into());
                }
                return Ok(bytes);
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Could not inspect Codex setup".into());
            }
            Ok(None) if started.elapsed() < Duration::from_secs(10) => {
                std::thread::sleep(Duration::from_millis(25))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(
                    "Codex setup timed out. Try again after checking your Codex installation."
                        .into(),
                );
            }
        }
    }
}

fn call(store: &Store, identifier: &str, name: &str, args: &Value) -> Result<Value, String> {
    let string = |key: &str| args[key].as_str().ok_or_else(|| format!("Missing {key}"));
    let value = match name {
        "octode_status" => {
            json!({"profile":identifier,"access":"read-only","sources":"Files on disk and saved workspace/Notes. Live unsaved drafts are not exposed.","tools":mcp_protocol::tools().iter().map(|tool| tool["name"].clone()).collect::<Vec<_>>()})
        }
        "octode_list_projects" => serde_json::to_value(store.list()?).map_err(|e| e.to_string())?,
        "octode_project_context" => {
            let id = string("projectId")?;
            json!({"project":store.get(id)?,"savedWorkspace":store.load_session(id)?})
        }
        "octode_list_directory" => {
            let path = store.authorize_path(string("projectId")?, string("path")?)?;
            serde_json::to_value(crate::files::list(&path)?).map_err(|e| e.to_string())?
        }
        "octode_read_file" => {
            let path = store.authorize_path(string("projectId")?, string("path")?)?;
            let text = crate::files::read(&path)?;
            let start = args["startLine"].as_u64().unwrap_or(1) as usize;
            let count = args["maxLines"].as_u64().unwrap_or(200) as usize;
            let lines: Vec<_> = text.lines().collect();
            let content = lines
                .iter()
                .skip(start - 1)
                .take(count)
                .copied()
                .collect::<Vec<_>>()
                .join("\n");
            json!({"path":path,"startLine":start,"totalLines":lines.len(),"content":content,"hasMore":start.saturating_sub(1).saturating_add(count) < lines.len()})
        }
        "octode_git_status" => {
            let path = store.authorize_path(string("projectId")?, string("path")?)?;
            json!({"branch":crate::git_tools::current_branch(&path)?,"files":crate::git_tools::file_status(&path)?})
        }
        "octode_list_notes" => json!(crate::notes::load(store)?
            .iter()
            .map(|note| json!({"id":note.id,"title":note.title,"folderId":note.folder_id}))
            .collect::<Vec<_>>()),
        "octode_read_note" => {
            let id = string("noteId")?;
            serde_json::to_value(
                crate::notes::load(store)?
                    .into_iter()
                    .find(|note| note.id == id)
                    .ok_or("Saved Note not found")?,
            )
            .map_err(|e| e.to_string())?
        }
        _ => return Err("Unknown Octode tool".into()),
    };
    Ok(value)
}

#[tauri::command]
pub async fn mcp_status(window: WebviewWindow, app: tauri::AppHandle) -> Result<Status, String> {
    action(window, app, "status").await
}
#[tauri::command]
pub async fn mcp_connect_codex(
    window: WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Status, String> {
    action(window, app, "connect").await
}
#[tauri::command]
pub async fn mcp_disconnect_codex(
    window: WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Status, String> {
    action(window, app, "disconnect").await
}
#[tauri::command]
pub async fn mcp_test_codex(
    window: WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Status, String> {
    action(window, app, "test").await
}

async fn action(
    window: WebviewWindow,
    app: tauri::AppHandle,
    operation: &'static str,
) -> Result<Status, String> {
    if window.label() != "main" {
        return Err("Manage MCP from the main window".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let service: State<'_, McpService> = app.state();
        let _guard = service.operations.lock().map_err(|e| e.to_string())?;
        match operation {
            "connect" => service.connect(app.clone()),
            "disconnect" => service.disconnect(),
            "test" => {
                let status = service.status()?;
                if !status.registered {
                    return Err("Connect this Octode profile to Codex first".into());
                }
                service.test_bridge()?;
                service.status()
            }
            _ => service.status(),
        }
    })
    .await
    .map_err(|_| "MCP setup task failed".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registration_is_owned_only_by_its_exact_profile() {
        let args = vec!["--octode-mcp".into(), "/fixture/mcp-endpoint.json".into()];
        assert!(owns_registration(
            &json!({"transport":{"type":"stdio","command":"/old/Octode","args":args}}),
            &args
        ));
        assert!(!owns_registration(
            &json!({"transport":{"type":"stdio","args":["--octode-mcp","/other/mcp-endpoint.json"]}}),
            &args
        ));
        assert!(!owns_registration(
            &json!({"transport":{"type":"http","args":args}}),
            &args
        ));
    }

    #[test]
    fn tools_use_saved_data_and_enforce_project_paths() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let directory =
            std::env::temp_dir().join(format!("octode-mcp-tools-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join("fixture.txt"), "one\ntwo\nthree\n").unwrap();
        let project = store
            .create(
                "MCP fixture".into(),
                vec![directory.to_string_lossy().into_owned()],
            )
            .unwrap();
        let args = json!({"projectId":project.id,"path":directory.join("fixture.txt"),"startLine":2,"maxLines":1});
        let result = call(&store, "fixture", "octode_read_file", &args).unwrap();
        assert_eq!(result["content"], "two");
        assert_eq!(result["hasMore"], true);
        assert!(call(
            &store,
            "fixture",
            "octode_read_file",
            &json!({"projectId":project.id,"path":directory.parent().unwrap()})
        )
        .is_err());
        assert!(call(
            &store,
            "fixture",
            "octode_read_file",
            &json!({"projectId":"missing","path":directory.join("fixture.txt")})
        )
        .is_err());
        assert!(call(&store, "fixture", "octode_list_notes", &json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .is_empty());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(directory.parent().unwrap(), directory.join("outside"))
                .unwrap();
            assert!(call(
                &store,
                "fixture",
                "octode_list_directory",
                &json!({"projectId":project.id,"path":directory.join("outside")})
            )
            .is_err());
        }
        fs::remove_dir_all(directory).unwrap();
    }
}
