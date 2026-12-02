//! The server: lifecycle, document synchronisation, and dispatch of
//! requests and notifications.

use std::collections::BTreeMap;
use std::io::{self, BufRead, Write};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use typemark::{Range, Severity};

use crate::actions::{self, QUICK_FIXES};
use crate::completion;
use crate::document::{range_json, read_position, read_range, Document};
use crate::position::{Encoding, Lines, Position};
use crate::protocol::{self, Incoming};
use crate::root;
use crate::uri;

/// How the server stopped, which decides its exit status.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Exit {
    /// `exit` after `shutdown`, or the input ended after `shutdown`.
    Clean,
    /// `exit` without `shutdown`, or the input ended before `shutdown`.
    Unclean,
}

impl Exit {
    /// The exit status the protocol prescribes: 0 after `shutdown`, 1
    /// otherwise.
    pub fn code(self) -> u8 {
        match self {
            Exit::Clean => 0,
            Exit::Unclean => 1,
        }
    }
}

/// Runs the server on a message stream, normally standard input and output,
/// until `exit` or the end of the input. An error is an I/O error of the
/// streams or framing that cannot be read (spec'd by the base protocol);
/// invalid JSON and invalid messages are answered and the server goes on.
pub fn serve(mut input: impl BufRead, mut output: impl Write) -> io::Result<Exit> {
    let mut server = Server::default();
    loop {
        let Some(content) = protocol::read(&mut input)? else {
            return Ok(server.exit_status());
        };
        let outcome = server.handle(&content);
        for message in &outcome.messages {
            protocol::write(&mut output, message)?;
        }
        if let Some(exit) = outcome.exit {
            return Ok(exit);
        }
    }
}

#[derive(Default, PartialEq, Eq)]
enum State {
    #[default]
    Uninitialized,
    Running,
    ShutDown,
}

#[derive(Default)]
struct Outcome {
    messages: Vec<Value>,
    exit: Option<Exit>,
}

/// The client's capabilities that change what the server sends.
struct Client {
    encoding: Encoding,
    snippets: bool,
    related_information: bool,
    code_action_literals: bool,
}

impl Default for Client {
    fn default() -> Client {
        Client {
            encoding: Encoding::Utf16,
            snippets: false,
            related_information: false,
            code_action_literals: false,
        }
    }
}

#[derive(Default)]
struct Server {
    state: State,
    client: Client,
    /// Workspace folders by URI.
    folders: BTreeMap<String, PathBuf>,
    /// Open Typemark documents by URI.
    documents: BTreeMap<String, Document>,
}

/// A request failed: an error response with this code and message.
type Failure = (i64, String);

fn invalid_params(what: &str) -> Failure {
    (protocol::INVALID_PARAMS, format!("invalid params: {what}"))
}

fn text_at<'a>(value: &'a Value, path: &[&str]) -> Option<&'a str> {
    path.iter().try_fold(value, |v, key| v.get(key))?.as_str()
}

impl Server {
    fn exit_status(&self) -> Exit {
        if self.state == State::ShutDown {
            Exit::Clean
        } else {
            Exit::Unclean
        }
    }

    fn handle(&mut self, content: &[u8]) -> Outcome {
        let mut outcome = Outcome::default();
        match protocol::classify(content) {
            Incoming::Invalid { id, code, message } => {
                outcome.messages.push(protocol::error(id, code, &message));
            }
            Incoming::Response => {}
            Incoming::Request { id, method, params } => {
                let result = catch_unwind(AssertUnwindSafe(|| {
                    self.request(&method, &params, &mut outcome.messages)
                }))
                .unwrap_or_else(|panic| {
                    Err((protocol::INTERNAL_ERROR, internal_error(&method, &*panic)))
                });
                // The response comes before anything the request produced.
                let response = match result {
                    Ok(value) => protocol::response(id, value),
                    Err((code, message)) => protocol::error(id, code, &message),
                };
                outcome.messages.insert(0, response);
            }
            Incoming::Notification { method, params } => {
                if method == "exit" {
                    outcome.exit = Some(self.exit_status());
                    return outcome;
                }
                let handled = catch_unwind(AssertUnwindSafe(|| {
                    self.notification(&method, &params, &mut outcome.messages)
                }));
                let problem = match handled {
                    Ok(Ok(())) => None,
                    Ok(Err(message)) => Some(message),
                    Err(panic) => Some(internal_error(&method, &*panic)),
                };
                if let Some(message) = problem {
                    outcome.messages.push(log(&message));
                }
            }
        }
        outcome
    }

    fn request(
        &mut self,
        method: &str,
        params: &Value,
        out: &mut Vec<Value>,
    ) -> Result<Value, Failure> {
        match (&self.state, method) {
            (State::Uninitialized, "initialize") => self.initialize(params, out),
            (State::Uninitialized, _) => Err((
                protocol::SERVER_NOT_INITIALIZED,
                "the server is not initialized".to_string(),
            )),
            (State::ShutDown, _) => Err((
                protocol::INVALID_REQUEST,
                "the server is shut down".to_string(),
            )),
            (State::Running, "initialize") => Err((
                protocol::INVALID_REQUEST,
                "the server is already initialized".to_string(),
            )),
            (State::Running, "shutdown") => {
                self.state = State::ShutDown;
                Ok(Value::Null)
            }
            (State::Running, "textDocument/completion") => self.completion(params),
            (State::Running, "textDocument/codeAction") => self.code_action(params),
            #[cfg(test)]
            (State::Running, tests::PANIC) => panic!("a handler failed"),
            (State::Running, _) => Err((
                protocol::METHOD_NOT_FOUND,
                format!("unknown method '{method}'"),
            )),
        }
    }

    fn notification(
        &mut self,
        method: &str,
        params: &Value,
        out: &mut Vec<Value>,
    ) -> Result<(), String> {
        if self.state != State::Running {
            // Before `initialize` and after `shutdown`, only `exit` counts.
            return Ok(());
        }
        match method {
            "textDocument/didOpen" => self.did_open(params, out),
            "textDocument/didChange" => self.did_change(params, out),
            "textDocument/didClose" => self.did_close(params, out),
            "workspace/didChangeWorkspaceFolders" => self.did_change_folders(params, out),
            #[cfg(test)]
            tests::PANIC => panic!("a handler failed"),
            _ => Ok(()),
        }
    }

    fn initialize(&mut self, params: &Value, _out: &mut Vec<Value>) -> Result<Value, Failure> {
        if !params.is_object() {
            return Err(invalid_params("initialize needs an object"));
        }
        let capabilities = &params["capabilities"];
        self.client.encoding = capabilities["general"]["positionEncodings"]
            .as_array()
            .and_then(|list| {
                list.iter()
                    .filter_map(Value::as_str)
                    .find_map(Encoding::from_name)
            })
            .unwrap_or(Encoding::Utf16);
        let text_document = &capabilities["textDocument"];
        self.client.snippets =
            text_document["completion"]["completionItem"]["snippetSupport"] == json!(true);
        self.client.related_information =
            text_document["publishDiagnostics"]["relatedInformation"] == json!(true);
        self.client.code_action_literals =
            text_document["codeAction"]["codeActionLiteralSupport"].is_object();
        match params["workspaceFolders"].as_array() {
            Some(folders) => {
                for f in folders {
                    if let Some(u) = f["uri"].as_str() {
                        self.add_folder(u);
                    }
                }
            }
            None => {
                if let Some(u) = params["rootUri"].as_str() {
                    self.add_folder(u);
                } else if let Some(p) = params["rootPath"].as_str() {
                    self.folders.insert(p.to_string(), PathBuf::from(p));
                }
            }
        }
        self.state = State::Running;
        let code_actions = if self.client.code_action_literals {
            json!({ "codeActionKinds": ["quickfix"] })
        } else {
            json!(false)
        };
        Ok(json!({
            "capabilities": {
                "positionEncoding": self.client.encoding.name(),
                "textDocumentSync": { "openClose": true, "change": 2 },
                "completionProvider": { "triggerCharacters": ["@", ":", "(", " "] },
                "codeActionProvider": code_actions,
                "workspace": {
                    "workspaceFolders": { "supported": true, "changeNotifications": true }
                }
            },
            "serverInfo": { "name": "typemark", "version": env!("CARGO_PKG_VERSION") }
        }))
    }

    fn add_folder(&mut self, folder_uri: &str) {
        if let Some(path) = uri::to_path(folder_uri) {
            self.folders.insert(folder_uri.to_string(), path);
        }
    }

    /// The reference root of a file: the innermost workspace folder that
    /// contains it, or its own directory (REF-3). Containment is decided by
    /// the same root logic as `typemark --root`: lexically, then with
    /// symbolic links resolved.
    fn locate(&self, path: &Path) -> Result<root::Located, root::RootError> {
        let mut folders: Vec<&PathBuf> = self.folders.values().collect();
        folders.sort_by_key(|f| std::cmp::Reverse(f.components().count()));
        folders
            .into_iter()
            .find_map(|folder| root::locate(path, Some(folder)).ok())
            .map_or_else(|| root::locate(path, None), Ok)
    }

    fn did_open(&mut self, params: &Value, out: &mut Vec<Value>) -> Result<(), String> {
        let item = &params["textDocument"];
        let (Some(document_uri), Some(text)) = (item["uri"].as_str(), item["text"].as_str()) else {
            return Err("didOpen: missing uri or text".to_string());
        };
        let path = uri::to_path(document_uri);
        // `.tmd` files only; a document without a path counts when the
        // client says it is Typemark.
        let typemark = match &path {
            Some(p) => p.extension().is_some_and(|e| e == "tmd"),
            None => item["languageId"].as_str() == Some("typemark"),
        };
        if !typemark {
            return Ok(());
        }
        let root = match &path {
            Some(p) => match self.locate(p) {
                Ok(located) => Some(located),
                Err(e) => {
                    out.push(log(&format!(
                        "{document_uri}: references are not checked: {e}"
                    )));
                    None
                }
            },
            None => None,
        };
        let document = Document::new(
            document_uri.to_string(),
            item["version"].as_i64(),
            text.to_string(),
            path,
            root,
        );
        out.push(self.publish(&document));
        self.documents.insert(document_uri.to_string(), document);
        Ok(())
    }

    /// Applies a notification's changes in order. If any change cannot be
    /// applied (no text, or a range that cannot be read or ends before it
    /// starts), the server can no longer know the client's text: it applies
    /// none of the changes, stops tracking the document, clears its
    /// diagnostics, and asks for the document to be reopened, rather than
    /// diverging silently.
    fn did_change(&mut self, params: &Value, out: &mut Vec<Value>) -> Result<(), String> {
        let Some(document_uri) = text_at(params, &["textDocument", "uri"]) else {
            return Err("didChange: missing uri".to_string());
        };
        let encoding = self.client.encoding;
        let Some(document) = self.documents.get_mut(document_uri) else {
            return Ok(());
        };
        let changes = params["contentChanges"].as_array();
        let mut text = document.text.clone();
        let mut problem = changes
            .is_none()
            .then(|| "missing contentChanges".to_string());
        for change in changes.into_iter().flatten() {
            let Some(new) = change["text"].as_str() else {
                problem = Some("a change has no text".to_string());
                break;
            };
            match change.get("range") {
                None => text = new.to_string(),
                Some(range) => match read_range(range) {
                    Some((start, end)) if start <= end => {
                        let lines = Lines::new(&text, encoding);
                        let (a, b) = (lines.offset(start), lines.offset(end));
                        text.replace_range(a..b, new);
                    }
                    _ => {
                        problem = Some("a change has an invalid range".to_string());
                        break;
                    }
                },
            }
        }
        if let Some(problem) = problem {
            self.documents.remove(document_uri);
            out.push(protocol::notification(
                "textDocument/publishDiagnostics",
                json!({ "uri": document_uri, "diagnostics": [] }),
            ));
            return Err(format!(
                "didChange: {problem}; {document_uri} is out of sync and no longer checked until it is reopened"
            ));
        }
        document.text = text;
        document.version = params["textDocument"]["version"].as_i64();
        document.reparse();
        let message = self.publish(&self.documents[document_uri]);
        out.push(message);
        Ok(())
    }

    fn did_close(&mut self, params: &Value, out: &mut Vec<Value>) -> Result<(), String> {
        let Some(document_uri) = text_at(params, &["textDocument", "uri"]) else {
            return Err("didClose: missing uri".to_string());
        };
        if self.documents.remove(document_uri).is_some() {
            out.push(protocol::notification(
                "textDocument/publishDiagnostics",
                json!({ "uri": document_uri, "diagnostics": [] }),
            ));
        }
        Ok(())
    }

    fn did_change_folders(&mut self, params: &Value, out: &mut Vec<Value>) -> Result<(), String> {
        let event = &params["event"];
        if !event.is_object() {
            return Err("didChangeWorkspaceFolders: missing event".to_string());
        }
        for f in event["removed"].as_array().into_iter().flatten() {
            if let Some(u) = f["uri"].as_str() {
                self.folders.remove(u);
            }
        }
        for f in event["added"].as_array().into_iter().flatten() {
            if let Some(u) = f["uri"].as_str() {
                self.add_folder(u);
            }
        }
        let uris: Vec<String> = self.documents.keys().cloned().collect();
        for u in uris {
            let root = self.documents[&u]
                .path
                .as_deref()
                .and_then(|p| self.locate(p).ok());
            let document = self.documents.get_mut(&u).expect("listed above");
            document.root = root;
            document.reparse();
            out.push(self.publish(&self.documents[&u]));
        }
        Ok(())
    }

    /// The diagnostics of a document as protocol diagnostics, with their
    /// protocol ranges. All ranges are converted together, so the work is
    /// linear in the document's length plus the number of diagnostics.
    fn diagnostics<'a>(&self, document: &'a Document) -> Vec<Converted<'a>> {
        let view = document.view(self.client.encoding);
        let found = &document.parsed.diagnostics;
        let all: Vec<Range> = found
            .iter()
            .flat_map(|d| std::iter::once(d.range).chain(d.related.iter().copied()))
            .collect();
        let mut positions = view.ranges(&all).into_iter();
        found
            .iter()
            .map(|d| {
                let (start, end) = positions.next().expect("one range per diagnostic");
                let related: Vec<(Position, Position)> =
                    positions.by_ref().take(d.related.len()).collect();
                let mut value = json!({
                    "range": range_json(start, end),
                    "severity": match d.severity { Severity::Error => 1, Severity::Warning => 2 },
                    "code": d.code.as_str(),
                    "source": "typemark",
                    "message": d.message,
                });
                if self.client.related_information && !related.is_empty() {
                    value["relatedInformation"] = related
                        .into_iter()
                        .map(|(s, e)| {
                            json!({
                                "location": { "uri": document.uri, "range": range_json(s, e) },
                                "message": "First occurrence",
                            })
                        })
                        .collect();
                }
                Converted {
                    diagnostic: d,
                    value,
                    start,
                    end,
                }
            })
            .collect()
    }

    fn publish(&self, document: &Document) -> Value {
        let diagnostics: Vec<Value> = self
            .diagnostics(document)
            .into_iter()
            .map(|c| c.value)
            .collect();
        let mut params = json!({ "uri": document.uri, "diagnostics": diagnostics });
        if let Some(version) = document.version {
            params["version"] = json!(version);
        }
        protocol::notification("textDocument/publishDiagnostics", params)
    }

    fn document(&self, params: &Value) -> Result<Option<&Document>, Failure> {
        let document_uri = text_at(params, &["textDocument", "uri"])
            .ok_or_else(|| invalid_params("missing textDocument.uri"))?;
        Ok(self.documents.get(document_uri))
    }

    fn completion(&self, params: &Value) -> Result<Value, Failure> {
        let position = params
            .get("position")
            .and_then(read_position)
            .ok_or_else(|| invalid_params("missing position"))?;
        let Some(document) = self.document(params)? else {
            return Ok(json!([]));
        };
        let view = document.view(self.client.encoding);
        let offset = view.source_offset(position);
        let items: Vec<Value> = completion::complete(document, offset, self.client.snippets)
            .into_iter()
            .enumerate()
            .map(|(i, item)| {
                json!({
                    "label": item.label,
                    "kind": item.kind as i64,
                    "detail": item.detail,
                    "sortText": format!("{i:04}"),
                    "insertTextFormat": if item.snippet { 2 } else { 1 },
                    "textEdit": { "range": view.range(item.range), "newText": item.text },
                })
            })
            .collect();
        Ok(Value::Array(items))
    }

    fn code_action(&self, params: &Value) -> Result<Value, Failure> {
        let (start, end) = params
            .get("range")
            .and_then(read_range)
            .ok_or_else(|| invalid_params("missing range"))?;
        let Some(document) = self.document(params)? else {
            return Ok(json!([]));
        };
        let wanted = match params["context"]["only"].as_array() {
            None => true,
            Some(kinds) => kinds.iter().filter_map(Value::as_str).any(|k| {
                k == "quickfix" || k.is_empty() || "quickfix".starts_with(&format!("{k}."))
            }),
        };
        if !wanted || !self.client.code_action_literals {
            return Ok(json!([]));
        }
        let view = document.view(self.client.encoding);
        let mut actions = Vec::new();
        let mut attempts = 0;
        for c in self.diagnostics(document) {
            if c.start > end || start > c.end || !QUICK_FIXES.contains(&c.diagnostic.code) {
                continue;
            }
            // Finding a fix and checking it each take time linear in the
            // document's size, so at most MAX_VERIFIED_FIXES diagnostics with
            // a fixable code are tried per request, whether or not a fix is
            // found for them; the request stays linear in the document.
            if attempts == MAX_VERIFIED_FIXES {
                break;
            }
            attempts += 1;
            let Some(fix) = actions::candidate(document, c.diagnostic) else {
                continue;
            };
            if !actions::verified(document, c.diagnostic, &fix) {
                continue;
            }
            let edit_range =
                range_json(view.position(fix.range.start), view.position(fix.range.end));
            actions.push(json!({
                "title": fix.title,
                "kind": "quickfix",
                "diagnostics": [c.value],
                "isPreferred": true,
                "edit": { "changes": { document.uri.clone(): [ { "range": edit_range, "newText": fix.text } ] } },
            }));
        }
        Ok(Value::Array(actions))
    }
}

/// The most diagnostics with a fixable code tried for one
/// `textDocument/codeAction` request. Editors ask for the diagnostics at the
/// cursor or selection, which are far fewer; past the cap, a request offers
/// no more fixes.
pub(crate) const MAX_VERIFIED_FIXES: usize = 16;

/// A diagnostic with its protocol form and range.
struct Converted<'a> {
    diagnostic: &'a typemark::Diagnostic,
    value: Value,
    start: Position,
    end: Position,
}

/// The message for a handler that panicked. The panic itself has already
/// been printed to standard error by the panic hook; the client gets an
/// `InternalError` response (for a request) or a log message (for a
/// notification), and the server goes on.
fn internal_error(method: &str, panic: &(dyn std::any::Any + Send)) -> String {
    let reason = panic
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| panic.downcast_ref::<String>().cloned())
        .unwrap_or_default();
    format!("internal error handling '{method}': {reason}")
}

/// A `window/logMessage` warning, for problems with notifications, which
/// have no response to carry an error.
fn log(message: &str) -> Value {
    protocol::notification(
        "window/logMessage",
        json!({ "type": 2, "message": format!("typemark: {message}") }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A method only the unit tests' build has, whose handler panics.
    pub(super) const PANIC: &str = "$/typemark/test/panic";

    fn message(method: &str, id: Option<i64>) -> Vec<u8> {
        let mut m = json!({ "jsonrpc": "2.0", "method": method, "params": { "capabilities": {} } });
        if let Some(id) = id {
            m["id"] = json!(id);
        }
        m.to_string().into_bytes()
    }

    /// A whole-document request over many diagnostics with a fixable code
    /// but no fix tries only a bounded number of them.
    #[test]
    fn code_actions_try_a_bounded_number_of_fixes() {
        let mut server = Server::default();
        let init = json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "capabilities": { "textDocument": { "codeAction": { "codeActionLiteralSupport": {} } } }
        } });
        server.handle(init.to_string().as_bytes());
        // Property lines without a colon: `invalid-property`, a fixable code,
        // with no fix.
        let mut text = String::from("# Doc\n");
        for i in 0..2000 {
            text.push_str(&format!("@p{i}\n"));
        }
        let open = json!({ "jsonrpc": "2.0", "method": "textDocument/didOpen", "params": {
            "textDocument": { "uri": "untitled:n", "languageId": "typemark", "version": 1, "text": text }
        } });
        server.handle(open.to_string().as_bytes());
        assert_eq!(
            server.documents["untitled:n"].parsed.diagnostics.len(),
            2000
        );
        actions::CANDIDATES.with(|n| n.set(0));
        let request = json!({ "jsonrpc": "2.0", "id": 2, "method": "textDocument/codeAction", "params": {
            "textDocument": { "uri": "untitled:n" },
            "range": { "start": { "line": 0, "character": 0 }, "end": { "line": 3000, "character": 0 } },
            "context": { "diagnostics": [] }
        } });
        let outcome = server.handle(request.to_string().as_bytes());
        assert_eq!(outcome.messages[0]["result"], json!([]));
        assert_eq!(actions::CANDIDATES.with(|n| n.get()), MAX_VERIFIED_FIXES);
    }

    #[test]
    fn a_panicking_handler_is_an_internal_error() {
        let mut server = Server::default();
        server.handle(&message("initialize", Some(1)));
        // A request gets an InternalError response that says why.
        let outcome = server.handle(&message(PANIC, Some(2)));
        assert_eq!(outcome.messages.len(), 1);
        let error = &outcome.messages[0]["error"];
        assert_eq!(error["code"], protocol::INTERNAL_ERROR);
        assert!(error["message"]
            .as_str()
            .unwrap()
            .contains("a handler failed"));
        // A notification gets a log message.
        let outcome = server.handle(&message(PANIC, None));
        assert_eq!(outcome.messages[0]["method"], "window/logMessage");
        // The server goes on.
        let outcome = server.handle(&message("shutdown", Some(3)));
        assert_eq!(outcome.messages[0]["result"], Value::Null);
        assert_eq!(server.exit_status(), Exit::Clean);
    }
}
