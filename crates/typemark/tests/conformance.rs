//! Runs every conformance fixture of `tests/conformance` (spec section 18):
//! the JSON output and, for valid fixtures, the HTML must equal the expected
//! files byte for byte, and invalid fixtures must have no HTML.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use typemark::{Options, References};

#[path = "support/invariants.rs"]
mod invariants;

fn conformance_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/conformance")
}

/// The fixture names of the index, with whether each runs with a file system.
fn fixtures() -> (PathBuf, Vec<(String, bool)>) {
    let dir = conformance_dir();
    let index: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(dir.join("index.json")).expect("index.json"))
            .unwrap();
    let root = dir.join(index["root"].as_str().unwrap());
    let mut names = BTreeSet::new();
    for rule in index["rules"].as_object().unwrap().values() {
        for kind in ["valid", "invalid"] {
            for name in rule[kind].as_array().unwrap() {
                names.insert(name.as_str().unwrap().to_string());
            }
        }
    }
    let options = index.get("options").and_then(|o| o.as_object());
    let list = names
        .into_iter()
        .map(|name| {
            let fs = options
                .and_then(|o| o.get(&name))
                .and_then(|o| o.get("fileSystem"))
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            (name, fs)
        })
        .collect();
    (root, list)
}

/// Runs one fixture with its own directory as the root.
fn run(root: &Path, name: &str, file_system: bool) -> typemark::Parsed {
    let input = std::fs::read(root.join(format!("{name}.tmd"))).expect("fixture input");
    let exists = |path: &[&str]| {
        path.iter()
            .fold(root.to_path_buf(), |p, s| p.join(s))
            .exists()
    };
    let directory: Vec<String> = Vec::new();
    let references = if file_system {
        References::Checked {
            directory: &directory,
            files: &exists,
        }
    } else {
        References::Unchecked
    };
    typemark::parse(&input, &Options { references })
}

#[test]
fn every_fixture_matches() {
    let (root, fixtures) = fixtures();
    // Every .tmd file in the fixture directory is listed in the index.
    let on_disk: BTreeSet<String> = std::fs::read_dir(&root)
        .unwrap()
        .filter_map(|e| {
            let name = e.unwrap().file_name().into_string().unwrap();
            name.strip_suffix(".tmd").map(str::to_string)
        })
        .collect();
    let listed: BTreeSet<String> = fixtures.iter().map(|(n, _)| n.clone()).collect();
    assert_eq!(on_disk, listed, "the index lists exactly the fixture files");

    let mut failures = Vec::new();
    for (name, file_system) in &fixtures {
        let parsed = run(&root, name, *file_system);
        invariants::check(&parsed);
        let expected_json =
            std::fs::read_to_string(root.join(format!("{name}.json"))).expect("expected JSON");
        let json = parsed.to_json();
        if json != expected_json {
            failures.push(format!(
                "{name}: JSON differs\n{}",
                first_difference(&expected_json, &json)
            ));
        }
        let html_path = root.join(format!("{name}.html"));
        match (parsed.to_html(), html_path.exists()) {
            (Some(html), true) => {
                let expected = std::fs::read_to_string(&html_path).unwrap();
                if html != expected {
                    failures.push(format!(
                        "{name}: HTML differs\n{}",
                        first_difference(&expected, &html)
                    ));
                }
            }
            (None, false) => {}
            (Some(_), false) => failures.push(format!(
                "{name}: HTML produced for a fixture without expected HTML"
            )),
            (None, true) => failures.push(format!("{name}: no HTML, but the fixture expects HTML")),
        }
    }
    println!(
        "{} of {} fixtures pass",
        fixtures.len() - failures.len(),
        fixtures.len()
    );
    assert!(
        failures.is_empty(),
        "{} of {} fixtures fail:\n\n{}",
        failures.len(),
        fixtures.len(),
        failures.join("\n\n")
    );
}

/// The first differing line of two outputs, with context.
fn first_difference(expected: &str, actual: &str) -> String {
    let e: Vec<&str> = expected.lines().collect();
    let a: Vec<&str> = actual.lines().collect();
    let i = e
        .iter()
        .zip(&a)
        .position(|(x, y)| x != y)
        .unwrap_or(e.len().min(a.len()));
    let from = i.saturating_sub(6);
    format!(
        "  at line {}\n  expected:\n{}\n  actual:\n{}",
        i + 1,
        e[from..(i + 3).min(e.len())]
            .iter()
            .map(|l| format!("    {l}"))
            .collect::<Vec<_>>()
            .join("\n"),
        a[from..(i + 3).min(a.len())]
            .iter()
            .map(|l| format!("    {l}"))
            .collect::<Vec<_>>()
            .join("\n"),
    )
}
