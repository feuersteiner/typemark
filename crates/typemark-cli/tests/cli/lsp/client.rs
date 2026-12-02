//! A minimal Language Server Protocol client that runs `typemark lsp` as a
//! child process and speaks the base protocol over its standard input and
//! output.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::time::Duration;

use serde_json::{json, Value};

/// How long to wait for any one message before failing the test.
const TIMEOUT: Duration = Duration::from_secs(20);

/// A running `typemark lsp`.
pub struct Server {
    child: Child,
    stdin: Option<ChildStdin>,
    messages: Receiver<Value>,
    /// Messages received but not yet asked for.
    pending: Vec<Value>,
    next_id: i64,
}

impl Server {
    /// Starts `typemark lsp --stdio` without initializing it.
    pub fn spawn() -> Server {
        let mut child = Command::new(env!("CARGO_BIN_EXE_typemark"))
            .args(["lsp", "--stdio"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("typemark lsp starts");
        let stdout = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            while let Some(message) = read_message(&mut reader) {
                if tx.send(message).is_err() {
                    break;
                }
            }
        });
        Server {
            stdin: child.stdin.take(),
            child,
            messages: rx,
            pending: Vec::new(),
            next_id: 1,
        }
    }

    /// Starts and initializes a server with the given client capabilities
    /// and workspace folders.
    pub fn start(capabilities: Value, folders: &[&Path]) -> Server {
        let mut server = Server::spawn();
        let folders: Vec<Value> = folders
            .iter()
            .map(|f| json!({ "uri": file_uri(f), "name": "workspace" }))
            .collect();
        let response = server.request(
            "initialize",
            json!({
                "processId": null,
                "rootUri": null,
                "capabilities": capabilities,
                "workspaceFolders": if folders.is_empty() { Value::Null } else { json!(folders) },
            }),
        );
        assert!(response.get("result").is_some(), "{response}");
        server.notify("initialized", json!({}));
        server
    }

    /// A server whose client supports everything the server uses, with
    /// UTF-16 positions.
    pub fn full(folders: &[&Path]) -> Server {
        Server::start(full_capabilities(), folders)
    }

    /// Sends raw bytes.
    pub fn send_raw(&mut self, bytes: &[u8]) {
        let stdin = self.stdin.as_mut().expect("standard input is open");
        stdin.write_all(bytes).unwrap();
        stdin.flush().unwrap();
    }

    /// Sends a message with its header.
    pub fn send(&mut self, message: &Value) {
        let content = message.to_string();
        let framed = format!("Content-Length: {}\r\n\r\n{content}", content.len());
        self.send_raw(framed.as_bytes());
    }

    pub fn notify(&mut self, method: &str, params: Value) {
        self.send(&json!({ "jsonrpc": "2.0", "method": method, "params": params }));
    }

    /// Sends a request and returns its whole response message.
    pub fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        self.wait_for(|m| m.get("method").is_none() && m["id"] == json!(id))
    }

    /// The `result` of a request, which must succeed.
    pub fn result(&mut self, method: &str, params: Value) -> Value {
        let response = self.request(method, params);
        assert!(response.get("error").is_none(), "{method}: {response}");
        response["result"].clone()
    }

    /// The next received message that matches, keeping the others.
    pub fn wait_for(&mut self, matches: impl Fn(&Value) -> bool) -> Value {
        if let Some(i) = self.pending.iter().position(&matches) {
            return self.pending.remove(i);
        }
        loop {
            let message = self
                .messages
                .recv_timeout(TIMEOUT)
                .expect("the server sends the expected message in time");
            if matches(&message) {
                return message;
            }
            self.pending.push(message);
        }
    }

    /// The messages received but not asked for so far.
    pub fn take_pending(&mut self) -> Vec<Value> {
        while let Ok(message) = self.messages.try_recv() {
            self.pending.push(message);
        }
        std::mem::take(&mut self.pending)
    }

    /// The next published diagnostics for a URI.
    pub fn diagnostics(&mut self, uri: &str) -> Vec<Value> {
        let message = self.wait_for(|m| {
            m["method"] == "textDocument/publishDiagnostics" && m["params"]["uri"] == uri
        });
        message["params"]["diagnostics"]
            .as_array()
            .expect("diagnostics")
            .clone()
    }

    /// Opens a document and returns its published diagnostics.
    pub fn open(&mut self, uri: &str, text: &str) -> Vec<Value> {
        self.notify(
            "textDocument/didOpen",
            json!({ "textDocument": { "uri": uri, "languageId": "typemark", "version": 1, "text": text } }),
        );
        self.diagnostics(uri)
    }

    /// Replaces a document's whole text and returns its diagnostics.
    pub fn replace(&mut self, uri: &str, version: i64, text: &str) -> Vec<Value> {
        self.notify(
            "textDocument/didChange",
            json!({ "textDocument": { "uri": uri, "version": version }, "contentChanges": [ { "text": text } ] }),
        );
        self.diagnostics(uri)
    }

    /// Closes a document; its diagnostics must be cleared.
    pub fn close(&mut self, uri: &str) {
        self.notify(
            "textDocument/didClose",
            json!({ "textDocument": { "uri": uri } }),
        );
        assert_eq!(self.diagnostics(uri), Vec::<Value>::new(), "{uri}");
    }

    /// Closes standard input without a message.
    pub fn close_input(&mut self) {
        self.stdin = None;
    }

    /// Waits for the process and returns its exit status.
    pub fn wait(mut self) -> i32 {
        self.stdin = None;
        let deadline = std::time::Instant::now() + TIMEOUT;
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status.code().expect("exited with a status");
            }
            assert!(
                std::time::Instant::now() < deadline,
                "the server exits in time"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// `shutdown`, then `exit`; returns the exit status.
    pub fn shutdown(mut self) -> i32 {
        assert_eq!(self.result("shutdown", Value::Null), Value::Null);
        self.notify("exit", Value::Null);
        self.wait()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn read_message(reader: &mut impl BufRead) -> Option<Value> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':')?;
        assert_eq!(
            name, "Content-Length",
            "the server sends only Content-Length"
        );
        length = Some(value.trim().parse::<usize>().ok()?);
    }
    let mut content = vec![0; length?];
    reader.read_exact(&mut content).ok()?;
    Some(serde_json::from_slice(&content).expect("the server sends JSON"))
}

/// Client capabilities with everything the server reads switched on.
pub fn full_capabilities() -> Value {
    json!({
        "textDocument": {
            "completion": { "completionItem": { "snippetSupport": true } },
            "publishDiagnostics": { "relatedInformation": true },
            "codeAction": { "codeActionLiteralSupport": {
                "codeActionKind": { "valueSet": ["quickfix"] }
            } }
        }
    })
}

/// The `file:` URI of an absolute path.
pub fn file_uri(path: &Path) -> String {
    let path = path.to_str().expect("test paths are UTF-8");
    let mut out = String::from("file://");
    if !path.starts_with('/') {
        out.push('/');
    }
    for b in path.replace('\\', "/").bytes() {
        if b.is_ascii_alphanumeric() || b"/-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A directory under the system's temporary directory, removed on drop.
pub struct TempDir(PathBuf);

impl TempDir {
    pub fn new() -> TempDir {
        static COUNT: AtomicUsize = AtomicUsize::new(0);
        let n = COUNT.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("typemark-lsp-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        TempDir(dir)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    /// Writes a file below the directory, creating its parents.
    pub fn write(&self, relative: &str, content: &str) -> PathBuf {
        let path = self.0.join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A protocol position.
pub fn pos(line: usize, character: usize) -> Value {
    json!({ "line": line, "character": character })
}

/// A protocol range.
pub fn range(start: (usize, usize), end: (usize, usize)) -> Value {
    json!({ "start": pos(start.0, start.1), "end": pos(end.0, end.1) })
}

/// The UTF-16 position of a byte offset of a text, with LF, CR and CRLF
/// ending lines, computed independently of the server.
pub fn utf16_position(text: &str, offset: usize) -> (usize, usize) {
    let (mut line, mut character) = (0, 0);
    let mut chars = text[..offset].chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                line += 1;
                character = 0;
            }
            '\n' => {
                line += 1;
                character = 0;
            }
            c => character += c.len_utf16(),
        }
    }
    (line, character)
}

/// Applies protocol text edits (UTF-16 positions) to a text.
pub fn apply_edits(text: &str, edits: &[Value]) -> String {
    let offset = |p: &Value| -> usize {
        let (line, character) = (
            p["line"].as_u64().unwrap() as usize,
            p["character"].as_u64().unwrap() as usize,
        );
        let mut i = 0;
        let mut l = 0;
        let b = text.as_bytes();
        while l < line && i < b.len() {
            match b[i] {
                b'\r' if b.get(i + 1) == Some(&b'\n') => i += 2,
                b'\r' | b'\n' => i += 1,
                _ => {
                    i += 1;
                    continue;
                }
            }
            l += 1;
        }
        let mut units = 0;
        for (j, c) in text[i..].char_indices() {
            if units >= character || c == '\n' || c == '\r' {
                return i + j;
            }
            units += c.len_utf16();
        }
        text.len()
    };
    let mut sorted: Vec<(usize, usize, &str)> = edits
        .iter()
        .map(|e| {
            (
                offset(&e["range"]["start"]),
                offset(&e["range"]["end"]),
                e["newText"].as_str().unwrap(),
            )
        })
        .collect();
    sorted.sort_by_key(|e| std::cmp::Reverse(e.0));
    let mut out = text.to_string();
    for (start, end, new) in sorted {
        out.replace_range(start..end, new);
    }
    out
}
