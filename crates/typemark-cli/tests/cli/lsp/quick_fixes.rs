//! Quick fixes: every offered fix is tied to its diagnostic, and applying it
//! removes that diagnostic without adding any; every code with a fix gets
//! one somewhere in the conformance fixtures.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Value};

use super::client::{apply_edits, file_uri, range, Server};
use crate::support::{fixture_dir, fixtures};

/// The (code, message) multiset of diagnostics.
fn keys(diagnostics: &[Value]) -> BTreeMap<(String, String), usize> {
    let mut out = BTreeMap::new();
    for d in diagnostics {
        let key = (
            d["code"].as_str().unwrap().to_string(),
            d["message"].as_str().unwrap().to_string(),
        );
        *out.entry(key).or_default() += 1;
    }
    out
}

/// The quick fixes for a diagnostic's range.
fn actions(server: &mut Server, uri: &str, diagnostic: &Value) -> Vec<Value> {
    let result = server.result(
        "textDocument/codeAction",
        json!({
            "textDocument": { "uri": uri },
            "range": diagnostic["range"],
            "context": { "diagnostics": [diagnostic] }
        }),
    );
    result.as_array().unwrap().clone()
}

/// Applies an action's edit to `text` and checks the result: the action's
/// diagnostic is gone and nothing new appears (compared by code and
/// message, since ranges move). Returns the fixed text.
fn check(
    server: &mut Server,
    uri: &str,
    text: &str,
    before: &[Value],
    action: &Value,
    version: &mut i64,
) -> String {
    assert_eq!(action["kind"], "quickfix", "{action}");
    let target = &action["diagnostics"][0];
    let code = target["code"].as_str().unwrap();
    let codes: Vec<&str> = typemark_lsp::QUICK_FIXES
        .iter()
        .map(|c| c.as_str())
        .collect();
    assert!(codes.contains(&code), "{code} has no documented fix");
    assert!(before.contains(target), "tied to a published diagnostic");
    let edits = action["edit"]["changes"][uri].as_array().expect("edits");
    let fixed = apply_edits(text, edits);
    *version += 1;
    let after = server.replace(uri, *version, &fixed);
    let mut expected = keys(before);
    let key = (
        code.to_string(),
        target["message"].as_str().unwrap().to_string(),
    );
    *expected.get_mut(&key).unwrap() -= 1;
    // The fix may resolve other diagnostics of the same construct too, but
    // it must not add any, and its own must be gone.
    for (k, n) in keys(&after) {
        assert!(
            n <= expected.get(&k).copied().unwrap_or(0),
            "{code}: {:?} fixed to {fixed:?} adds {k:?}",
            action["title"]
        );
    }
    fixed
}

#[test]
fn every_fix_in_the_fixtures_is_correct() {
    let dir = fixture_dir();
    let mut server = Server::full(&[&dir]);
    let mut fixed_codes = BTreeSet::new();
    for fixture in fixtures() {
        let Ok(text) = String::from_utf8(std::fs::read(fixture.input()).unwrap()) else {
            continue;
        };
        let uri = if fixture.file_system {
            file_uri(&fixture.input())
        } else {
            format!("untitled:{}", fixture.name)
        };
        let before = server.open(&uri, &text);
        let mut version = 1;
        let mut seen = BTreeSet::new();
        for diagnostic in &before {
            for action in actions(&mut server, &uri, diagnostic) {
                if !seen.insert(action.to_string()) {
                    continue;
                }
                check(&mut server, &uri, &text, &before, &action, &mut version);
                fixed_codes.insert(
                    action["diagnostics"][0]["code"]
                        .as_str()
                        .unwrap()
                        .to_string(),
                );
                version += 1;
                assert_eq!(server.replace(&uri, version, &text), before);
            }
        }
        server.close(&uri);
    }
    let missing: Vec<&str> = typemark_lsp::QUICK_FIXES
        .iter()
        .map(|c| c.as_str())
        .filter(|c| !fixed_codes.contains(*c))
        .collect();
    assert!(
        missing.is_empty(),
        "no fixture exercised the fix for {missing:?}"
    );
    assert_eq!(server.shutdown(), 0);
}

/// The titles and fixed texts of the fixes for one document.
fn fixes(server: &mut Server, uri: &str, text: &str) -> Vec<(String, String)> {
    let before = server.open(uri, text);
    let mut out = Vec::new();
    let mut version = 1;
    let mut seen = BTreeSet::new();
    for diagnostic in &before {
        for action in actions(server, uri, diagnostic) {
            if !seen.insert(action.to_string()) {
                continue;
            }
            let fixed = check(server, uri, text, &before, &action, &mut version);
            out.push((action["title"].as_str().unwrap().to_string(), fixed));
            version += 1;
            server.replace(uri, version, text);
        }
    }
    out
}

#[test]
fn fixes_keep_line_endings_and_blank_lines() {
    let mut server = Server::full(&[]);
    // A CRLF document: the inserted blank line is a CRLF.
    let f = fixes(
        &mut server,
        "untitled:crlf",
        "# Doc\r\n@author: Ada\r\nBody.\r\n",
    );
    assert_eq!(f.len(), 1);
    assert_eq!(f[0].1, "# Doc\r\n@author: Ada\r\n\r\nBody.\r\n");
    // A missing field goes at the end of the property block, and a blank
    // line keeps the paragraph after it apart (PROP-2).
    let cards = "# Doc\n\n## Cards\n@items: card\n@card: title(text) n(number) ok(boolean) s(text) m(markdown) u(link)\n\n### One\nBody.\n";
    let f = fixes(&mut server, "untitled:fields", cards);
    let titles: Vec<&str> = f.iter().map(|(t, _)| t.as_str()).collect();
    assert_eq!(
        titles,
        [
            "Add the missing field `@m`",
            "Add the missing field `@n`",
            "Add the missing field `@ok`",
            "Add the missing field `@s`"
        ],
        "no fix for a link: no destination can be chosen"
    );
    assert!(f[0].1.ends_with("### One\n@m: m\n\nBody.\n"));
    assert!(f[1].1.ends_with("### One\n@n: 0\n\nBody.\n"));
    assert!(f[2].1.ends_with("### One\n@ok: false\n\nBody.\n"));
    assert!(f[3].1.ends_with("### One\n@s: s\n\nBody.\n"));
    assert_eq!(server.shutdown(), 0);
}

/// Each fix makes the edit the README's table describes.
#[test]
fn each_fix_makes_its_documented_edit() {
    let mut server = Server::full(&[]);
    let cases: &[(&str, &str, &str)] = &[
        ("content-before-title", "\n\n# Doc\n", "# Doc\n"),
        (
            "misplaced-property",
            "# Doc\n\nText\n@a: b\n",
            "# Doc\n\nText\n\\@a: b\n",
        ),
        (
            "blank-line-required",
            "# Doc\n@author: A\nText\n",
            "# Doc\n@author: A\n\nText\n",
        ),
        (
            "invalid-property",
            "# Doc\n@author:A\n",
            "# Doc\n@author: A\n",
        ),
        (
            "missing-schema",
            "# Doc\n\n## C\n@items: card\n",
            "# Doc\n\n## C\n@items: card\n@card: title(text)\n",
        ),
        (
            "duplicate-rule",
            "# Doc\n@table: title(text unique unique)\n",
            "# Doc\n@table: title(text unique)\n",
        ),
        (
            "missing-title-field",
            "# Doc\n@table: n(number)\n",
            "# Doc\n@table: title(text) n(number)\n",
        ),
        (
            "invalid-title-field",
            "# Doc\n@table: title?(number unique)\n",
            "# Doc\n@table: title(text unique)\n",
        ),
        (
            "invalid-desc-field",
            "# Doc\n@table: title(text) desc?(text)\n",
            "# Doc\n@table: title(text) desc?(markdown)\n",
        ),
        (
            "missing-field",
            "# Doc\n\n## C\n@items: c\n@c: title(text) n(number)\n\n### A\nBody.\n",
            "# Doc\n\n## C\n@items: c\n@c: title(text) n(number)\n\n### A\n@n: 0\n\nBody.\n",
        ),
        (
            "missing-task-state",
            "# Doc\n\n## L\n@list: check\n\n- Milk\n",
            "# Doc\n\n## L\n@list: check\n\n- [ ] Milk\n",
        ),
    ];
    let documented: Vec<&str> = typemark_lsp::QUICK_FIXES
        .iter()
        .map(|c| c.as_str())
        .collect();
    let mut covered = Vec::new();
    for (i, (code, text, expected)) in cases.iter().enumerate() {
        let uri = format!("untitled:edit-{i}");
        let found: Vec<(String, String)> = fixes(&mut server, &uri, text);
        let fixed: Vec<&String> = found.iter().map(|(_, f)| f).collect();
        assert_eq!(fixed, [expected], "{code}");
        covered.push(*code);
    }
    covered.sort();
    let mut all = documented.clone();
    all.sort();
    assert_eq!(covered, all, "one case per code with a fix");
    assert_eq!(server.shutdown(), 0);
}

/// The README's table lists exactly the codes that have a fix, and a desc
/// with rules gets none (no rule applies to `markdown`).
#[test]
fn the_readme_lists_the_codes_with_a_fix() {
    let readme = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../typemark-lsp/README.md"),
    )
    .unwrap();
    let section = readme
        .split("## Quick fixes")
        .nth(1)
        .unwrap()
        .split("\n## ")
        .next()
        .unwrap();
    let mut listed: Vec<&str> = section
        .lines()
        .filter(|l| l.starts_with("| `"))
        .map(|l| l.split('`').nth(1).unwrap())
        .collect();
    listed.sort();
    let mut codes: Vec<&str> = typemark_lsp::QUICK_FIXES
        .iter()
        .map(|c| c.as_str())
        .collect();
    codes.sort();
    assert_eq!(listed, codes);

    let mut server = Server::full(&[]);
    let text = "# Doc\n@table: title(text) desc(text unique)\n";
    assert!(fixes(&mut server, "untitled:desc", text).is_empty());
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn fixes_that_are_not_offered() {
    let mut server = Server::full(&[]);
    for text in [
        // Content before the title that is not blank is the author's.
        "Intro\n# Doc\n",
        // A unique boolean placeholder would collide with a sibling.
        "# Doc\n\n## T\n@items: t\n@t: title(text) b(boolean unique)\n\n### A\n@b: false\n\n### B\n",
        // An empty list item cannot get a state without text (LST-2).
        "# Doc\n\n## L\n@list: check\n\n-\n",
        // A wrong value is not guessed.
        "# Doc\n@layout: grid(2,2)\n",
    ] {
        assert!(
            fixes(&mut server, "untitled:none", text).is_empty(),
            "{text:?}"
        );
        server.close("untitled:none");
    }
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn respects_the_requested_kinds() {
    let mut server = Server::full(&[]);
    let uri = "untitled:kinds";
    let before = server.open(uri, "# Doc\n@author: Ada\nBody.\n");
    for (only, count) in [
        (json!(["quickfix"]), 1),
        (json!(["refactor"]), 0),
        (json!(["source", "quickfix"]), 1),
    ] {
        let result = server.result(
            "textDocument/codeAction",
            json!({
                "textDocument": { "uri": uri },
                "range": before[0]["range"],
                "context": { "diagnostics": [], "only": only }
            }),
        );
        assert_eq!(result.as_array().unwrap().len(), count, "{only}");
    }
    // A range away from the diagnostic has no fix.
    let result = server.result(
        "textDocument/codeAction",
        json!({
            "textDocument": { "uri": uri },
            "range": range((0, 0), (0, 1)),
            "context": { "diagnostics": [] }
        }),
    );
    assert_eq!(result, json!([]));
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn checks_a_bounded_number_of_fixes_per_request() {
    // Forty items each missing a number field: forty fixable diagnostics.
    let mut text = String::from("# Doc\n\n## C\n@items: c\n@c: title(text) n(number)\n");
    for i in 0..40 {
        text.push_str(&format!("\n### Item {i}\n"));
    }
    let mut server = Server::full(&[]);
    let before = server.open("untitled:many", &text);
    assert_eq!(before.len(), 40);
    let all = server.result(
        "textDocument/codeAction",
        json!({
            "textDocument": { "uri": "untitled:many" },
            "range": range((0, 0), (200, 0)),
            "context": { "diagnostics": [] }
        }),
    );
    // Each fix is checked by parsing the fixed text, at most 16 per request.
    assert_eq!(all.as_array().unwrap().len(), 16);
    // A request at one diagnostic still gets its fix.
    let one = actions(&mut server, "untitled:many", &before[39]);
    assert_eq!(one.len(), 1);
    assert_eq!(server.shutdown(), 0);
}
