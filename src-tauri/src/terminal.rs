use crate::terminal_core::{OrderedInput, OutputFlow, OUTPUT_CAPACITY};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::ipc::{Channel, Response};

/// One ordered binary stream: tag 0 = PTY bytes, tag 1 = UTF-8 exit status.
/// Keeping status on this channel prevents it overtaking terminal output.
pub struct Output(Channel<Response>);
impl Output {
    pub fn new(channel: Channel<Response>) -> Self { Self(channel) }
    pub fn data(&self, bytes: &[u8]) -> tauri::Result<()> { self.send(0, bytes) }
    pub fn exit(&self, status: &str) -> tauri::Result<()> { self.send(1, status.as_bytes()) }
    fn send(&self, tag: u8, bytes: &[u8]) -> tauri::Result<()> {
        let mut frame = Vec::with_capacity(bytes.len() + 1);
        frame.push(tag);
        frame.extend_from_slice(bytes);
        self.0.send(Response::new(frame))
    }
}

struct Session {
    owner: String,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: OrderedInput,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    flow: OutputFlow,
}

#[derive(Default)]
pub struct Terminals(Mutex<HashMap<String, Arc<Session>>>);

// A projectless terminal may start only at the resolved user home directory.
pub fn home_root(home: &Path, requested: &str) -> Result<std::path::PathBuf, String> {
    let home = home.canonicalize().map_err(|error| error.to_string())?;
    let requested = Path::new(requested)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if requested != home || !home.is_dir() {
        return Err("A terminal without a project must start in your home folder".into());
    }
    Ok(home)
}

impl Terminals {
    pub fn create(
        &self,
        owner: &str,
        root: &Path,
        rows: u16,
        cols: u16,
        output: Output,
    ) -> Result<String, String> {
        let pair = native_pty_system()
            .openpty(size(rows, cols))
            .map_err(|e| e.to_string())?;
        let shell =
            std::env::var(if cfg!(windows) { "COMSPEC" } else { "SHELL" }).unwrap_or_else(|_| {
                if cfg!(windows) {
                    "cmd.exe".into()
                } else {
                    "/bin/sh".into()
                }
            });
        let mut command = CommandBuilder::new(shell);
        if !cfg!(windows) {
            command.arg("-l");
        }
        command.cwd(root);
        command.env("TERM", "xterm-256color");
        // Prepare fallible I/O resources before starting the child process.
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = OrderedInput::new(pair.master.take_writer().map_err(|e| e.to_string())?, 32)?;
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| e.to_string())?;
        drop(pair.slave);
        let session = Arc::new(Session {
            owner: owner.into(),
            master: Mutex::new(pair.master),
            writer,
            killer: Mutex::new(child.clone_killer()),
            flow: OutputFlow::new(OUTPUT_CAPACITY),
        });
        let id = uuid::Uuid::new_v4().to_string();
        match self.0.lock() {
            Ok(mut sessions) => {
                sessions.insert(id.clone(), session.clone());
            }
            Err(error) => {
                session.flow.close();
                session.writer.close();
                let _ = child.kill();
                let _ = child.wait();
                return Err(error.to_string());
            }
        }
        let reader_thread = std::thread::Builder::new()
            .name("octode-terminal-output".into())
            .spawn(move || {
                let mut buffer = [0_u8; 8192];
                loop {
                    if session.flow.is_closed() {
                        break;
                    }
                    let count = match reader.read(&mut buffer) {
                        Ok(0) => break,
                        Err(_) => {
                            if let Ok(mut killer) = session.killer.lock() {
                                let _ = killer.kill();
                            }
                            break;
                        }
                        Ok(count) => count,
                    };
                    if !session.flow.reserve(count) {
                        break;
                    }
                    if output.data(&buffer[..count]).is_err() {
                        if let Ok(mut killer) = session.killer.lock() {
                            let _ = killer.kill();
                        }
                        break;
                    }
                }
                let status = child
                    .wait()
                    .map(|status| status.to_string())
                    .unwrap_or_else(|e| e.to_string());
                session.flow.close();
                session.writer.close();
                let _ = output.exit(&status);
            });
        if let Err(error) = reader_thread {
            let _ = self.close(owner, &id);
            return Err(error.to_string());
        }
        Ok(id)
    }

    fn session(&self, owner: &str, id: &str) -> Result<Arc<Session>, String> {
        let sessions = self.0.lock().map_err(|e| e.to_string())?;
        let session = sessions.get(id).ok_or("Terminal session has ended")?;
        if session.owner != owner {
            return Err("Terminal belongs to another window".into());
        }
        Ok(session.clone())
    }

    pub fn write(&self, owner: &str, id: &str, data: &str) -> Result<(), String> {
        let session = self.session(owner, id)?;
        if session.flow.is_closed() {
            return Err("Terminal session has ended".into());
        }
        session.writer.send(data.as_bytes())
    }

    pub fn resize(&self, owner: &str, id: &str, rows: u16, cols: u16) -> Result<(), String> {
        let session = self.session(owner, id)?;
        let result = session
            .master
            .lock()
            .map_err(|e| e.to_string())?
            .resize(size(rows, cols))
            .map_err(|e| e.to_string());
        result
    }

    pub fn ack(&self, owner: &str, id: &str, bytes: usize) -> Result<(), String> {
        let session = self.session(owner, id)?;
        session.flow.acknowledge(bytes);
        Ok(())
    }

    pub fn close(&self, owner: &str, id: &str) -> Result<(), String> {
        let session = self.session(owner, id)?;
        self.0.lock().map_err(|e| e.to_string())?.remove(id);
        let exited = session.flow.is_closed();
        session.flow.close();
        session.writer.close();
        if exited {
            return Ok(());
        }
        let result = session
            .killer
            .lock()
            .map_err(|e| e.to_string())?
            .kill()
            .map_err(|e| e.to_string());
        result
    }

    pub fn close_window(&self, owner: &str) {
        let ids: Vec<String> = self
            .0
            .lock()
            .map(|sessions| {
                sessions
                    .iter()
                    .filter(|(_, session)| session.owner == owner)
                    .map(|(id, _)| id.clone())
                    .collect()
            })
            .unwrap_or_default();
        for id in ids {
            let _ = self.close(owner, &id);
        }
    }
}

fn size(rows: u16, cols: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

#[cfg(test)]
mod home_tests {
    use super::*;
    #[test]
    fn real_pty_streams_binary_output_past_backpressure_limit_in_order() {
        use tauri::ipc::InvokeResponseBody;
        let terminals = Terminals::default();
        let (sender, receiver) = std::sync::mpsc::channel();
        let output = Output::new(Channel::new(move |body| {
            if let InvokeResponseBody::Raw(bytes) = body { let _ = sender.send(bytes); }
            else { panic!("PTY output was not binary"); }
            Ok(())
        }));
        let root = std::env::temp_dir().canonicalize().unwrap();
        let id = terminals.create("binary-test", &root, 24, 80, output).unwrap();
        terminals.write("binary-test", &id, "printf 'BINARY-START\\n'; /usr/bin/yes 'raw € output' | /usr/bin/head -n 40000; printf 'BINARY-END\\n'\r").unwrap();
        let mut received = Vec::new();
        let mut large_frame = false;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
        loop {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            let frame = receiver.recv_timeout(remaining).expect("PTY stopped before completing output");
            assert_eq!(frame[0], 0);
            large_frame |= frame.len() >= 1024;
            terminals.ack("binary-test", &id, frame.len() - 1).unwrap();
            received.extend_from_slice(&frame[1..]);
            if received.windows(b"BINARY-END\r\n".len()).any(|bytes| bytes == b"BINARY-END\r\n") { break; }
        }
        assert!(large_frame);
        assert!(received.len() > OUTPUT_CAPACITY);
        assert_eq!(received.windows("raw € output\r\n".len()).filter(|bytes| *bytes == "raw € output\r\n".as_bytes()).count(), 40000);
        terminals.close("binary-test", &id).unwrap();
    }

    #[test]
    fn output_is_raw_binary_and_exit_follows_data_on_the_same_channel() {
        use tauri::ipc::InvokeResponseBody;
        let frames = Arc::new(Mutex::new(Vec::new()));
        let captured = frames.clone();
        let output = Output::new(Channel::new(move |body| {
            match body {
                InvokeResponseBody::Raw(bytes) => captured.lock().unwrap().push(bytes),
                InvokeResponseBody::Json(_) => panic!("Terminal bytes were serialized as JSON"),
            }
            Ok(())
        }));
        output.data(&[0, 255, 0xe2, 0x82]).unwrap();
        output.data(&[0xac]).unwrap();
        output.exit("Done — finished").unwrap();
        let frames = frames.lock().unwrap();
        assert_eq!(frames[0], [0, 0, 255, 0xe2, 0x82]);
        assert_eq!(frames[1], [0, 0xac]);
        assert_eq!(frames[2][0], 1);
        assert_eq!(std::str::from_utf8(&frames[2][1..]).unwrap(), "Done — finished");
        let bytes: Vec<u8> = (0..8192).map(|index| (index % 256) as u8).collect();
        let json_bytes = serde_json::to_vec(&bytes).unwrap().len();
        assert!(json_bytes > (bytes.len() + 1) * 3);
    }

    #[test]
    fn projectless_terminal_only_starts_in_the_home_directory() {
        let root =
            std::env::temp_dir().join(format!("octode-home-terminal-{}", uuid::Uuid::new_v4()));
        let home = root.join("home");
        let other = root.join("other");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        assert_eq!(
            home_root(&home, home.to_str().unwrap()).unwrap(),
            home.canonicalize().unwrap()
        );
        assert!(home_root(&home, other.to_str().unwrap()).is_err());
        assert!(home_root(&home, home.join("missing").to_str().unwrap()).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
