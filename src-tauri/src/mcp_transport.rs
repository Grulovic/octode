//! Private authenticated loopback bridge; only the child process speaks MCP stdio.
use crate::mcp_protocol::{Session, MAX_REQUEST, MAX_RESPONSE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    net::{Shutdown, SocketAddr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

type Handler = Arc<dyn Fn(&str, &Value) -> Result<Value, String> + Send + Sync>;

#[derive(Serialize, Deserialize)]
struct Endpoint {
    address: SocketAddr,
    token: String,
}

struct Shared {
    stopped: AtomicBool,
    peers: Mutex<HashMap<String, TcpStream>>,
}

pub struct DesktopServer {
    shared: Arc<Shared>,
    descriptor: PathBuf,
    token: String,
}

/// Atomic profile-local files. Tokens never appear in Codex configuration or logs.
pub fn private_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let temporary = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut file, value).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        fs::rename(&temporary, path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

pub fn frame(reader: &mut impl BufRead, limit: usize) -> Result<Option<String>, String> {
    let mut bytes = Vec::new();
    let count = (&mut *reader)
        .take((limit + 1) as u64)
        .read_until(b'\n', &mut bytes)
        .map_err(|e| e.to_string())?;
    if count == 0 {
        return Ok(None);
    }
    if count > limit || bytes.last() != Some(&b'\n') {
        return Err("MCP message is too large or incomplete".into());
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|_| "MCP messages must be UTF-8".into())
}

fn send(writer: &mut impl Write, value: &impl Serialize) -> Result<(), String> {
    serde_json::to_writer(&mut *writer, value).map_err(|e| e.to_string())?;
    writer.write_all(b"\n").map_err(|e| e.to_string())?;
    writer.flush().map_err(|e| e.to_string())
}

impl DesktopServer {
    pub fn start(descriptor: PathBuf, handler: Handler) -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let token = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let endpoint = Endpoint {
            address: listener.local_addr().map_err(|e| e.to_string())?,
            token: token.clone(),
        };
        private_json(&descriptor, &endpoint)?;
        let shared = Arc::new(Shared {
            stopped: AtomicBool::new(false),
            peers: Mutex::new(HashMap::new()),
        });
        let server = Self {
            shared: shared.clone(),
            descriptor,
            token: token.clone(),
        };
        std::thread::spawn(move || {
            while !shared.stopped.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        let id = uuid::Uuid::new_v4().to_string();
                        let Ok(mut peers) = shared.peers.lock() else {
                            break;
                        };
                        if peers.len() >= 8 {
                            continue;
                        }
                        let Ok(copy) = stream.try_clone() else {
                            continue;
                        };
                        peers.insert(id.clone(), copy);
                        drop(peers);
                        let shared = shared.clone();
                        let token = token.clone();
                        let handler = handler.clone();
                        std::thread::spawn(move || {
                            let _ = serve(stream, &token, &shared, &handler);
                            if let Ok(mut peers) = shared.peers.lock() {
                                peers.remove(&id);
                            }
                        });
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(40))
                    }
                    Err(_) => break,
                }
            }
        });
        Ok(server)
    }

    pub fn clients(&self) -> usize {
        self.shared
            .peers
            .lock()
            .map(|peers| peers.len())
            .unwrap_or_default()
    }
}

impl Drop for DesktopServer {
    fn drop(&mut self) {
        self.shared.stopped.store(true, Ordering::Release);
        if let Ok(peers) = self.shared.peers.lock() {
            for stream in peers.values() {
                let _ = stream.shutdown(Shutdown::Both);
            }
        }
        // Another instance of the same profile may have published a newer endpoint.
        if fs::read(&self.descriptor)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Endpoint>(&bytes).ok())
            .is_some_and(|endpoint| endpoint.token == self.token)
        {
            let _ = fs::remove_file(&self.descriptor);
        }
    }
}

fn serve(
    mut stream: TcpStream,
    token: &str,
    shared: &Shared,
    handler: &Handler,
) -> Result<(), String> {
    // macOS can inherit nonblocking mode from the listener; sessions use blocking reads.
    stream.set_nonblocking(false).map_err(|e| e.to_string())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(10)))
        .map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let auth = frame(&mut reader, 128)?.ok_or("Missing MCP authentication")?;
    if auth.trim_end() != token || shared.stopped.load(Ordering::Acquire) {
        return Err("MCP authentication failed".into());
    }
    stream.write_all(b"ok\n").map_err(|e| e.to_string())?;
    stream.set_read_timeout(None).map_err(|e| e.to_string())?;
    let mut session = Session::default();
    while let Some(line) = frame(&mut reader, MAX_REQUEST)? {
        if shared.stopped.load(Ordering::Acquire) {
            break;
        }
        let response = session.handle(&line, |name, args| handler(name, args));
        send(&mut stream, &response)?;
    }
    Ok(())
}

fn connect(descriptor: &Path) -> Result<TcpStream, String> {
    let bytes = fs::read(descriptor).map_err(|_| {
        "Octode MCP is unavailable. Open Octode and connect Codex in Settings → MCP.".to_string()
    })?;
    let endpoint: Endpoint =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid Octode MCP endpoint".to_string())?;
    if !endpoint.address.ip().is_loopback() || endpoint.token.len() != 64 {
        return Err("Invalid local MCP endpoint".into());
    }
    let mut stream = TcpStream::connect_timeout(&endpoint.address, Duration::from_secs(3))
        .map_err(|_| {
            "Octode is not running. Open the connected Octode app and try again.".to_string()
        })?;
    stream
        .set_read_timeout(Some(Duration::from_secs(60)))
        .map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(10)))
        .map_err(|e| e.to_string())?;
    stream
        .write_all(format!("{}\n", endpoint.token).as_bytes())
        .map_err(|e| e.to_string())?;
    // Read the exact authentication response without buffering future protocol bytes.
    let mut ack = [0; 3];
    stream
        .read_exact(&mut ack)
        .map_err(|_| "Octode MCP authentication failed".to_string())?;
    if &ack != b"ok\n" {
        return Err("Octode MCP authentication failed".into());
    }
    Ok(stream)
}

/// Executed before Tauri initialization: no extra window, credential unlock, or metadata writes.
pub fn stdio(descriptor: &Path) -> Result<(), String> {
    let mut stream = connect(descriptor)?;
    let mut remote = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut input = stdin.lock();
    let mut output = stdout.lock();
    while let Some(line) = frame(&mut input, MAX_REQUEST)? {
        stream
            .write_all(line.as_bytes())
            .map_err(|e| e.to_string())?;
        let response = frame(&mut remote, MAX_RESPONSE)?.ok_or("Octode MCP disconnected")?;
        let value: Value =
            serde_json::from_str(&response).map_err(|_| "Invalid MCP response".to_string())?;
        if !value.is_null() {
            send(&mut output, &value)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_oversized_and_incomplete_frames() {
        assert!(frame(&mut &b"12345\n"[..], 5).is_err());
        assert!(frame(&mut &b"123"[..], 5).is_err());
        assert_eq!(
            frame(&mut &b"123\n"[..], 5).unwrap().as_deref(),
            Some("123\n")
        );
    }

    #[test]
    fn authenticated_bridge_revokes_open_connections() {
        let directory = std::env::temp_dir().join(format!("octode-mcp-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&directory).unwrap();
        let path = directory.join("endpoint.json");
        let server = DesktopServer::start(
            path.clone(),
            Arc::new(|_, _| Ok(serde_json::json!({"fixture":true}))),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        let endpoint: Endpoint = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let mut intruder = TcpStream::connect(endpoint.address).unwrap();
        intruder
            .set_read_timeout(Some(Duration::from_secs(4)))
            .unwrap();
        intruder.write_all(b"wrong-token\n").unwrap();
        assert_eq!(intruder.read(&mut [0]).unwrap(), 0);
        let mut stream = connect(&path).unwrap();
        stream
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n")
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let response: Value =
            serde_json::from_str(&frame(&mut reader, MAX_RESPONSE).unwrap().unwrap()).unwrap();
        assert_eq!(response["id"], 1);
        drop(server);
        assert!(!path.exists());
        assert_eq!(reader.read(&mut [0]).unwrap(), 0);
        fs::remove_dir_all(directory).unwrap();
    }
}
