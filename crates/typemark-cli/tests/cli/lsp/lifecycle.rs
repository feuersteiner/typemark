//! The lifecycle (initialize, initialized, shutdown, exit and their exit
//! statuses), capability negotiation, and robustness against malformed and
//! unexpected messages.

use serde_json::{json, Value};

use super::client::{full_capabilities, Server};

fn error_code(response: &Value) -> i64 {
    response["error"]["code"]
        .as_i64()
        .unwrap_or_else(|| panic!("an error response: {response}"))
}

#[test]
fn initialize_shutdown_exit() {
    let mut server = Server::spawn();
    let result = server.result(
        "initialize",
        json!({ "processId": null, "rootUri": null, "capabilities": full_capabilities() }),
    );
    let caps = &result["capabilities"];
    assert_eq!(caps["positionEncoding"], "utf-16");
    assert_eq!(caps["textDocumentSync"]["openClose"], true);
    assert_eq!(caps["textDocumentSync"]["change"], 2);
    assert_eq!(
        caps["completionProvider"]["triggerCharacters"],
        json!(["@", ":", "(", " "])
    );
    assert_eq!(
        caps["workspace"]["workspaceFolders"],
        json!({ "supported": true, "changeNotifications": true })
    );
    assert_eq!(
        caps["codeActionProvider"]["codeActionKinds"],
        json!(["quickfix"])
    );
    assert_eq!(result["serverInfo"]["name"], "typemark");
    server.notify("initialized", json!({}));
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn negotiates_the_position_encoding() {
    for (offered, chosen) in [
        (json!(["utf-8", "utf-16"]), "utf-8"),
        (json!(["utf-32"]), "utf-32"),
        (json!(["latin-1", "utf-16"]), "utf-16"),
        (json!(["latin-1"]), "utf-16"),
    ] {
        let mut server = Server::spawn();
        let result = server.result(
            "initialize",
            json!({ "capabilities": { "general": { "positionEncodings": offered } } }),
        );
        assert_eq!(result["capabilities"]["positionEncoding"], chosen);
        // Without code action literal support, no code action provider.
        assert_eq!(result["capabilities"]["codeActionProvider"], false);
        assert_eq!(server.shutdown(), 0);
    }
}

#[test]
fn exit_without_shutdown_is_status_1() {
    let mut server = Server::full(&[]);
    server.notify("exit", Value::Null);
    assert_eq!(server.wait(), 1);
}

#[test]
fn closed_input_ends_the_server() {
    let mut server = Server::full(&[]);
    server.close_input();
    assert_eq!(server.wait(), 1);

    let mut server = Server::full(&[]);
    assert_eq!(server.result("shutdown", Value::Null), Value::Null);
    server.close_input();
    assert_eq!(server.wait(), 0);

    // Exit before initialize is allowed too.
    let mut server = Server::spawn();
    server.notify("exit", Value::Null);
    assert_eq!(server.wait(), 1);
}

#[test]
fn request_errors_by_state() {
    let mut server = Server::spawn();
    let r = server.request("textDocument/completion", json!({}));
    assert_eq!(error_code(&r), -32002, "before initialize");
    // Notifications before initialize are dropped.
    server.notify(
        "textDocument/didOpen",
        json!({ "textDocument": { "uri": "untitled:x", "languageId": "typemark", "version": 1, "text": "x" } }),
    );
    server.result("initialize", json!({ "capabilities": {} }));
    assert!(
        server
            .take_pending()
            .iter()
            .all(|m| m["method"] != "textDocument/publishDiagnostics"),
        "nothing was opened before initialize"
    );
    let r = server.request("initialize", json!({ "capabilities": {} }));
    assert_eq!(error_code(&r), -32600, "second initialize");
    let r = server.request("textDocument/hover", json!({}));
    assert_eq!(error_code(&r), -32601, "unknown method");
    let r = server.request("$/somethingNew", json!({}));
    assert_eq!(error_code(&r), -32601, "unknown $/ request");
    let r = server.request("textDocument/completion", json!({ "textDocument": {} }));
    assert_eq!(error_code(&r), -32602, "invalid params");
    let r = server.request("textDocument/codeAction", json!(null));
    assert_eq!(error_code(&r), -32602, "invalid params");
    // A request for a document that is not open has an empty result.
    let r = server.result(
        "textDocument/completion",
        json!({ "textDocument": { "uri": "untitled:none" }, "position": { "line": 0, "character": 0 } }),
    );
    assert_eq!(r, json!([]));
    assert_eq!(server.result("shutdown", Value::Null), Value::Null);
    let r = server.request("textDocument/completion", json!({}));
    assert_eq!(error_code(&r), -32600, "after shutdown");
    // Notifications after shutdown are ignored too.
    server.notify(
        "textDocument/didOpen",
        json!({ "textDocument": { "uri": "untitled:late", "languageId": "typemark", "version": 1, "text": "x" } }),
    );
    let r = server.request("shutdown", Value::Null);
    assert_eq!(error_code(&r), -32600);
    assert!(server
        .take_pending()
        .iter()
        .all(|m| m["method"] != "textDocument/publishDiagnostics"));
    server.notify("exit", Value::Null);
    assert_eq!(server.wait(), 0);
}

#[test]
fn survives_malformed_messages() {
    let mut server = Server::full(&[]);
    // Invalid JSON, a non-object, a missing method, a bad id, a wrong
    // version: each answered with an error, and the server goes on.
    for (content, code) in [
        (&b"{not json"[..], -32700),
        (b"[1, 2]", -32600),
        (b"{\"jsonrpc\":\"2.0\",\"id\":5}", -32600),
        (b"{\"jsonrpc\":\"2.0\",\"id\":{},\"method\":\"x\"}", -32600),
        // Ids are integers or strings, never fractions.
        (
            b"{\"jsonrpc\":\"2.0\",\"id\":1.5,\"method\":\"shutdown\"}",
            -32600,
        ),
        (
            b"{\"jsonrpc\":\"1.0\",\"id\":6,\"method\":\"shutdown\"}",
            -32600,
        ),
        (b"\xff\xfe", -32700),
    ] {
        let mut framed = format!("Content-Length: {}\r\n\r\n", content.len()).into_bytes();
        framed.extend_from_slice(content);
        server.send_raw(&framed);
        let response = server.wait_for(|m| m.get("error").is_some());
        assert_eq!(error_code(&response), code, "{content:?}");
    }
    // Deeply nested JSON is still answered.
    let deep = format!("{}{}", "[".repeat(10_000), "]".repeat(10_000));
    server.send_raw(format!("Content-Length: {}\r\n\r\n{deep}", deep.len()).as_bytes());
    let response = server.wait_for(|m| m.get("error").is_some());
    assert!(error_code(&response) < 0);
    // Notifications with wrong params, unknown notifications, and responses
    // to requests the server never sent are not errors.
    server.notify("textDocument/didOpen", json!(42));
    server.notify("textDocument/didChange", json!({ "textDocument": {} }));
    server.notify("textDocument/didClose", json!(null));
    server.notify("workspace/didChangeWorkspaceFolders", json!([]));
    server.notify("$/cancelRequest", json!({ "id": 1 }));
    server.notify("custom/notification", json!({}));
    server.send(&json!({ "jsonrpc": "2.0", "id": 99, "result": null }));
    let log = server.wait_for(|m| m["method"] == "window/logMessage");
    assert!(log["params"]["message"]
        .as_str()
        .unwrap()
        .contains("didOpen"));
    // Extra headers are allowed.
    let content = json!({ "jsonrpc": "2.0", "id": 100, "method": "shutdown" }).to_string();
    server.send_raw(
        format!(
            "Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: {}\r\n\r\n{content}",
            content.len()
        )
        .as_bytes(),
    );
    let response = server.wait_for(|m| m["id"] == 100);
    assert_eq!(response["result"], Value::Null);
    server.notify("exit", Value::Null);
    assert_eq!(server.wait(), 0);
}

#[test]
fn broken_framing_is_status_2() {
    let mut server = Server::full(&[]);
    server.send_raw(b"Content-Type: text/plain\r\n\r\n{}");
    assert_eq!(server.wait(), 2);

    let mut server = Server::full(&[]);
    server.send_raw(b"Content-Length: 100\r\n\r\n{}");
    server.close_input();
    assert_eq!(server.wait(), 2);
}
