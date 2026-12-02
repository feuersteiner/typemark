//! Diagnostics: published on open and on change, cleared on close, with
//! exact ranges in the negotiated encoding, and references checked against
//! the workspace folder.

use serde_json::{json, Value};

use super::client::{file_uri, range, utf16_position, Server, TempDir};
use crate::support::{fixture_dir, fixtures};

/// The (code, severity, range) of published diagnostics.
fn summary(diagnostics: &[Value]) -> Vec<(String, i64, Value)> {
    diagnostics
        .iter()
        .map(|d| {
            assert_eq!(d["source"], "typemark");
            (
                d["code"].as_str().unwrap().to_string(),
                d["severity"].as_i64().unwrap(),
                d["range"].clone(),
            )
        })
        .collect()
}

/// For each byte offset of the source text of a UTF-8 text (and its end),
/// the offset in the text. The source text is the text without a leading
/// U+FEFF and with every U+0000 (1 byte) replaced by U+FFFD (3 bytes)
/// (ENC-1, ENC-2); an offset inside such a U+FFFD maps to its U+0000.
fn text_offsets(text: &str) -> Vec<usize> {
    let body = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let shift = text.len() - body.len();
    let mut out = Vec::with_capacity(text.len() + 1);
    for (i, c) in body.char_indices() {
        let width = if c == '\0' { 3 } else { c.len_utf8() };
        out.extend(std::iter::repeat_n(shift + i, width));
    }
    out.push(text.len());
    out
}

#[test]
fn text_offsets_account_for_bom_and_nul() {
    let map = text_offsets("\u{FEFF}a\0b");
    // Source "a\u{FFFD}b": a at 0, U+FFFD at 1..4, b at 4, end 5.
    assert_eq!(map, vec![3, 4, 4, 4, 5, 6]);
}

#[test]
fn every_fixture_through_the_server() {
    // The fixture directory is the workspace folder, so it is the root of
    // the fixtures that run with a file system, as the spec requires; the
    // others are opened without a path.
    let dir = fixture_dir();
    let mut server = Server::full(&[&dir]);
    let mut checked = 0;
    let mut skipped = Vec::new();
    for fixture in fixtures() {
        let input = std::fs::read(fixture.input()).unwrap();
        // An editor buffer is Unicode text; inputs that are not UTF-8
        // cannot be one.
        let Ok(text) = String::from_utf8(input.clone()) else {
            skipped.push(fixture.name.clone());
            continue;
        };
        let source = typemark::parse(&input, &typemark::Options::default()).source;
        let to_text = text_offsets(&text);
        assert_eq!(to_text.len(), source.len() + 1);
        let expected: Vec<(String, i64, Value)> = fixture
            .diagnostics()
            .iter()
            .map(|d| {
                let offset = |key: &str| -> usize {
                    let s: usize = d["range"][key].as_str().unwrap().parse().unwrap();
                    to_text[s]
                };
                let severity = if d["severity"] == "error" { 1 } else { 2 };
                (
                    d["code"].as_str().unwrap().to_string(),
                    severity,
                    range(
                        utf16_position(&text, offset("start")),
                        utf16_position(&text, offset("end")),
                    ),
                )
            })
            .collect();
        let uri = if fixture.file_system {
            file_uri(&fixture.input())
        } else {
            format!("untitled:{}", fixture.name)
        };
        let published = server.open(&uri, &text);
        assert_eq!(summary(&published), expected, "{}", fixture.name);
        for (p, e) in published.iter().zip(fixture.diagnostics()) {
            assert_eq!(p["message"], e["message"], "{}", fixture.name);
        }
        server.close(&uri);
        checked += 1;
    }
    assert!(checked > 0);
    // Only inputs that are not UTF-8 are skipped.
    for name in &skipped {
        assert!(name.starts_with("enc-"), "{name}");
    }
    assert_eq!(server.shutdown(), 0);
}

const CRLF_TEXT: &str = "# Doc\r\n\r\n😀 [x](http://e.com) and\r\n@a: b\r\n";

#[test]
fn ranges_with_crlf_tabs_and_astral_characters() {
    let mut server = Server::full(&[]);
    let uri = "untitled:crlf";
    let published = server.open(uri, CRLF_TEXT);
    assert_eq!(
        summary(&published),
        vec![
            // 😀 is two UTF-16 units, then a space.
            ("unsupported-scheme".to_string(), 1, range((2, 3), (2, 20))),
            ("misplaced-property".to_string(), 1, range((3, 0), (3, 5))),
        ]
    );
    // A tab and an astral character before the link, through an
    // incremental change: replace "😀 " with "\t𝒳😀 ".
    server.notify(
        "textDocument/didChange",
        json!({
            "textDocument": { "uri": uri, "version": 2 },
            "contentChanges": [ { "range": range((2, 0), (2, 3)), "text": "a\t𝒳😀 " } ]
        }),
    );
    let published = server.diagnostics(uri);
    assert_eq!(
        summary(&published)[0],
        ("unsupported-scheme".to_string(), 1, range((2, 7), (2, 24)))
    );
    // Several changes in one notification, including one that removes a
    // CRLF line ending and joins two lines.
    server.notify(
        "textDocument/didChange",
        json!({
            "textDocument": { "uri": uri, "version": 3 },
            "contentChanges": [
                { "range": range((2, 0), (2, 7)), "text": "" },
                { "range": range((2, 21), (3, 0)), "text": " " }
            ]
        }),
    );
    let published = server.diagnostics(uri);
    // "[x](http://e.com) and @a: b": the property is no longer line-initial.
    assert_eq!(
        summary(&published),
        vec![("unsupported-scheme".to_string(), 1, range((2, 0), (2, 17)))]
    );
    server.close(uri);
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn ranges_in_utf8_and_utf32() {
    for (encoding, start, end) in [("utf-8", 5, 22), ("utf-32", 2, 19)] {
        let mut server = Server::start(
            json!({ "general": { "positionEncodings": [encoding] } }),
            &[],
        );
        let published = server.open("untitled:enc", CRLF_TEXT);
        assert_eq!(
            published[0]["range"],
            range((2, start), (2, end)),
            "{encoding}"
        );
        // Changes are read in the same encoding: delete the emoji.
        let emoji = if encoding == "utf-8" { 4 } else { 1 };
        server.notify(
            "textDocument/didChange",
            json!({
                "textDocument": { "uri": "untitled:enc", "version": 2 },
                "contentChanges": [ { "range": range((2, 0), (2, emoji)), "text": "" } ]
            }),
        );
        let published = server.diagnostics("untitled:enc");
        assert_eq!(
            published[0]["range"],
            range((2, start - emoji), (2, end - emoji)),
            "{encoding}"
        );
        assert_eq!(server.shutdown(), 0);
    }
}

#[test]
fn byte_order_mark_and_nul_keep_editor_columns() {
    let mut server = Server::full(&[]);
    // The core removes the U+FEFF and turns U+0000 into U+FFFD; positions
    // still count the editor's characters.
    let published = server.open("untitled:bom", "\u{FEFF}# Doc\n\n\0[x](http://e.com)\n");
    assert_eq!(published[0]["range"], range((2, 1), (2, 18)));
    // Offset 0 of the source text is the character after the U+FEFF.
    let published = server.open("untitled:bom-first", "\u{FEFF}text\n");
    assert_eq!(published[0]["code"], "missing-title");
    assert_eq!(published[0]["range"], range((0, 1), (0, 1)));
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn published_with_the_version_and_related_information_only_when_supported() {
    let mut server = Server::start(json!({}), &[]);
    server.notify(
        "textDocument/didOpen",
        json!({ "textDocument": { "uri": "untitled:v", "languageId": "typemark", "version": 7, "text": "# Doc\n@author: A\n@author: B\n" } }),
    );
    let message = server.wait_for(|m| m["method"] == "textDocument/publishDiagnostics");
    assert_eq!(message["params"]["version"], 7);
    let d = &message["params"]["diagnostics"][0];
    assert_eq!(d["code"], "duplicate-property");
    assert!(d.get("relatedInformation").is_none(), "{d}");
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn related_information_for_duplicates() {
    let mut server = Server::full(&[]);
    let published = server.open("untitled:dup", "# Doc\n@author: A\n@author: B\n");
    let d = &published[0];
    assert_eq!(d["code"], "duplicate-property");
    assert_eq!(d["range"], range((2, 0), (2, 10)));
    let related = &d["relatedInformation"][0];
    assert_eq!(related["location"]["uri"], "untitled:dup");
    assert_eq!(related["location"]["range"], range((1, 0), (1, 10)));
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn only_typemark_documents() {
    let tmp = TempDir::new();
    let other = tmp.write("notes.txt", "no title\n");
    let mut server = Server::full(&[tmp.path()]);
    // A file that is not `.tmd` is not Typemark, even if the client says it
    // is.
    server.notify(
        "textDocument/didOpen",
        json!({ "textDocument": { "uri": file_uri(&other), "languageId": "typemark", "version": 1, "text": "x" } }),
    );
    // A document without a path is Typemark only by its language id.
    server.notify(
        "textDocument/didOpen",
        json!({ "textDocument": { "uri": "untitled:md", "languageId": "markdown", "version": 1, "text": "x" } }),
    );
    // `.tmd` is compared with case.
    let upper = tmp.write("NOTES.TMD", "no title\n");
    server.notify(
        "textDocument/didOpen",
        json!({ "textDocument": { "uri": file_uri(&upper), "languageId": "typemark", "version": 1, "text": "x" } }),
    );
    let published = server.open("untitled:tmd", "x\n");
    assert_eq!(published[0]["code"], "missing-title");
    // Only the Typemark document was published.
    assert!(server
        .take_pending()
        .iter()
        .all(|m| m["method"] != "textDocument/publishDiagnostics"));
    let response = server.request("shutdown", Value::Null);
    assert_eq!(response["result"], Value::Null);
    server.notify("exit", Value::Null);
    assert_eq!(server.wait(), 0);
}

#[test]
fn references_are_checked_against_the_workspace_folder() {
    let tmp = TempDir::new();
    tmp.write("images/logo.png", "");
    let text = "# Doc\n\n![logo](../images/logo.png) ![gone](gone.png)\n";
    let doc = tmp.write("docs/notes.tmd", text);
    let uri = file_uri(&doc);

    // The workspace folder is the root: `../images/logo.png` exists in it,
    // `gone.png` does not.
    let mut server = Server::full(&[tmp.path()]);
    let published = server.open(&uri, text);
    assert_eq!(
        summary(&published),
        vec![(
            "reference-not-found".to_string(),
            1,
            range((2, 28), (2, 45))
        )]
    );
    // The file system is read again on every change.
    tmp.write("docs/gone.png", "");
    assert!(server.replace(&uri, 2, text).is_empty());
    // Removing the folder makes the file's directory the root, which
    // `../images/logo.png` leaves.
    server.notify(
        "workspace/didChangeWorkspaceFolders",
        json!({ "event": { "added": [], "removed": [ { "uri": file_uri(tmp.path()), "name": "w" } ] } }),
    );
    let published = server.diagnostics(&uri);
    assert_eq!(
        summary(&published),
        vec![(
            "reference-outside-root".to_string(),
            1,
            range((2, 0), (2, 27))
        )]
    );
    assert_eq!(server.shutdown(), 0);

    // Without workspace folders the file's directory is the root.
    let mut server = Server::full(&[]);
    let published = server.open(&uri, text);
    assert_eq!(published[0]["code"], "reference-outside-root");
    assert_eq!(server.shutdown(), 0);

    // A document without a path is not checked against any file system:
    // the core's warning says so (REF-4).
    let mut server = Server::full(&[tmp.path()]);
    let published = server.open("untitled:refs", text);
    assert_eq!(
        summary(&published),
        vec![(
            "reference-check-incomplete".to_string(),
            2,
            range((0, 0), (0, 0))
        )]
    );
    assert_eq!(server.shutdown(), 0);
}

/// A `file:` URI naming a network share has no path outside Windows, so
/// its document is checked like an untitled one.
#[cfg(not(windows))]
#[test]
fn a_uri_without_a_path_is_checked_like_an_untitled_document() {
    let mut server = Server::full(&[]);
    let published = server.open(
        "file://server/share/notes.tmd",
        "# Doc\n\n![img](img.png)\n",
    );
    assert_eq!(
        summary(&published),
        vec![(
            "reference-check-incomplete".to_string(),
            2,
            range((0, 0), (0, 0))
        )]
    );
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn an_unreadable_change_stops_checking_instead_of_diverging() {
    let mut server = Server::full(&[]);
    for bad in [
        json!({ "range": { "start": { "line": -1, "character": 0 }, "end": { "line": 0, "character": 0 } }, "text": "x" }),
        json!({ "range": range((1, 0), (0, 0)), "text": "x" }),
        json!({ "range": range((0, 0), (0, 0)) }),
    ] {
        let uri = "untitled:sync";
        assert_eq!(server.open(uri, "text\n")[0]["code"], "missing-title");
        // A good change followed by a bad one: neither is applied, the
        // diagnostics are cleared, and the client is told why.
        server.notify(
            "textDocument/didChange",
            json!({
                "textDocument": { "uri": uri, "version": 2 },
                "contentChanges": [ { "range": range((0, 0), (0, 0)), "text": "# T\n" }, bad ]
            }),
        );
        assert_eq!(server.diagnostics(uri), Vec::<Value>::new());
        let log = server.wait_for(|m| m["method"] == "window/logMessage");
        assert!(
            log["params"]["message"]
                .as_str()
                .unwrap()
                .contains("out of sync"),
            "{log}"
        );
        // The document is no longer tracked: no completion, and later
        // changes are ignored until it is opened again.
        let items = server.result(
            "textDocument/completion",
            json!({ "textDocument": { "uri": uri }, "position": { "line": 0, "character": 0 } }),
        );
        assert_eq!(items, json!([]));
        server.notify(
            "textDocument/didChange",
            json!({ "textDocument": { "uri": uri, "version": 3 }, "contentChanges": [ { "text": "x" } ] }),
        );
    }
    // Messages are handled in order, so after this response nothing more
    // from the changes above can arrive.
    assert_eq!(server.result("shutdown", Value::Null), Value::Null);
    assert!(server
        .take_pending()
        .iter()
        .all(|m| m["method"] != "textDocument/publishDiagnostics"));
    server.notify("exit", Value::Null);
    assert_eq!(server.wait(), 0);
}

/// A workspace folder reached through a symbolic link still contains the
/// document opened by its real path, as `typemark check --root` decides.
#[cfg(unix)]
#[test]
fn workspace_folder_through_a_symbolic_link() {
    let tmp = TempDir::new();
    tmp.write("real/img.png", "");
    let text = "# Doc\n\n![img](../img.png)\n";
    let doc = tmp.write("real/docs/notes.tmd", text);
    let link = tmp.path().join("link");
    std::os::unix::fs::symlink(tmp.path().join("real"), &link).unwrap();
    let mut server = Server::full(&[&link]);
    assert_eq!(server.open(&file_uri(&doc), text), Vec::<Value>::new());
    assert_eq!(server.shutdown(), 0);

    // The command agrees.
    let check = crate::support::run(&[
        std::ffi::OsStr::new("check"),
        std::ffi::OsStr::new("--root"),
        link.as_os_str(),
        doc.as_os_str(),
    ]);
    assert_eq!(check.status, 0, "{}", check.stderr_text());
}
