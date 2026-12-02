//! Shared helpers for the CLI tests: the conformance index, running the built
//! binary, and the expected `check` lines of a fixture.

use std::collections::BTreeSet;
use std::ffi::OsStr;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// `tests/conformance`.
pub fn conformance_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("tests")
        .join("conformance")
}

pub fn index() -> serde_json::Value {
    let text = std::fs::read_to_string(conformance_dir().join("index.json")).expect("index.json");
    serde_json::from_str(&text).expect("index.json is JSON")
}

/// The fixture directory named by the index's `root`.
pub fn fixture_dir() -> PathBuf {
    let index = index();
    let mut dir = conformance_dir();
    for part in index["root"].as_str().expect("root").split('/') {
        dir.push(part);
    }
    dir
}

/// One fixture of the index.
#[derive(Clone, Debug)]
pub struct Fixture {
    pub name: String,
    /// Whether it runs with a file system (spec section 18.2).
    pub file_system: bool,
}

impl Fixture {
    /// The input file.
    pub fn input(&self) -> PathBuf {
        fixture_dir().join(format!("{}.tmd", self.name))
    }

    pub fn expected_json(&self) -> Vec<u8> {
        std::fs::read(fixture_dir().join(format!("{}.json", self.name))).expect("expected JSON")
    }

    /// The expected HTML, which exists only for valid fixtures.
    pub fn expected_html(&self) -> Option<Vec<u8>> {
        std::fs::read(fixture_dir().join(format!("{}.html", self.name))).ok()
    }

    /// The expected diagnostics of the JSON output.
    pub fn diagnostics(&self) -> Vec<serde_json::Value> {
        diagnostics_of(&self.expected_json())
    }

    /// The exit status every command must give: 1 when an expected
    /// diagnostic is an error, otherwise 0.
    pub fn expected_status(&self) -> i32 {
        let invalid = self.diagnostics().iter().any(|d| d["severity"] == "error");
        assert_eq!(
            invalid,
            self.expected_html().is_none(),
            "{}: HTML exists exactly for valid fixtures",
            self.name
        );
        i32::from(invalid)
    }

    /// The lines `typemark check` must print for this fixture, labelled with
    /// the path as given on the command line.
    pub fn expected_check(&self, label: &str) -> String {
        let input = std::fs::read(self.input()).expect("fixture input");
        // The source text the ranges point into: the input after byte order
        // mark handling and decoding, which only the core defines.
        let source = typemark::parse(&input, &typemark::Options::default()).source;
        let mut out = String::new();
        for d in self.diagnostics() {
            let start: usize = d["range"]["start"]
                .as_str()
                .expect("range start")
                .parse()
                .expect("decimal");
            let (line, column) = line_column(&source, start);
            out.push_str(&format!(
                "{label}:{line}:{column}: {}: {}: {}\n",
                d["severity"].as_str().unwrap(),
                d["code"].as_str().unwrap(),
                d["message"].as_str().unwrap()
            ));
        }
        out
    }
}

/// The `diagnostics` member of a JSON output.
///
/// Only that member is parsed: trees of deeply nested fixtures exceed
/// `serde_json`'s recursion limit. The serialisation is fixed (spec 15.4):
/// `diagnostics` is the last member of the top-level object, written after an
/// LF and two spaces of indentation, which nothing inside the tree can be
/// because strings escape LF.
pub fn diagnostics_of(json: &[u8]) -> Vec<serde_json::Value> {
    let text = std::str::from_utf8(json).expect("JSON output is UTF-8");
    let key = "\n  \"diagnostics\": ";
    let start = text.find(key).expect("a diagnostics member") + key.len();
    let array = text[start..]
        .strip_suffix("\n}\n")
        .expect("the output ends with the top-level object");
    serde_json::from_str::<Vec<serde_json::Value>>(array).expect("diagnostics are a JSON array")
}

/// The documented position of a byte offset: 1-based line, with LF, CR and
/// CRLF ending lines, and 1-based column in Unicode scalar values. An offset
/// on the LF of a CRLF is on the line the CRLF ends, one column after its CR.
pub fn line_column(source: &str, offset: usize) -> (usize, usize) {
    let (mut line, mut column) = (1, 1);
    let mut chars = source[..offset].chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            // The CR of a CRLF that the offset splits.
            '\r' if chars.peek().is_none() && source[offset..].starts_with('\n') => column += 1,
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                line += 1;
                column = 1;
            }
            '\n' => {
                line += 1;
                column = 1;
            }
            _ => column += 1,
        }
    }
    (line, column)
}

/// The same cases as the binary's own unit test of the rule in `report.rs`.
#[test]
fn line_column_follows_the_documented_rule() {
    let source = "a\r\nb\rc\nd\té😀x";
    assert_eq!(line_column(source, 0), (1, 1));
    assert_eq!(line_column(source, 1), (1, 2), "the CR of a CRLF");
    assert_eq!(line_column(source, 2), (1, 3), "the LF of a CRLF");
    assert_eq!(line_column(source, 3), (2, 1));
    assert_eq!(line_column(source, 5), (3, 1), "after a lone CR");
    assert_eq!(line_column(source, 7), (4, 1), "after a lone LF");
    assert_eq!(line_column(source, 15), (4, 5));
}

/// Every fixture the index names, sorted by name.
pub fn fixtures() -> Vec<Fixture> {
    let index = index();
    let mut names = BTreeSet::new();
    for rule in index["rules"].as_object().expect("rules").values() {
        for kind in ["valid", "invalid"] {
            for name in rule[kind].as_array().expect("fixture list") {
                names.insert(name.as_str().expect("fixture name").to_string());
            }
        }
    }
    let options = index["options"].as_object().cloned().unwrap_or_default();
    let fixtures: Vec<Fixture> = names
        .into_iter()
        .map(|name| {
            let file_system = options
                .get(&name)
                .and_then(|o| o.get("fileSystem"))
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            Fixture { name, file_system }
        })
        .collect();
    assert!(!fixtures.is_empty(), "the index names fixtures");
    fixtures
}

/// The fixtures listed for one kind (`valid` or `invalid`) of one rule.
pub fn rule_fixtures(rule: &str, kind: &str) -> Vec<Fixture> {
    let listed: Vec<String> = index()["rules"][rule][kind]
        .as_array()
        .unwrap_or_else(|| panic!("index lists {kind} fixtures for {rule}"))
        .iter()
        .map(|n| n.as_str().unwrap().to_string())
        .collect();
    fixtures()
        .into_iter()
        .filter(|f| listed.contains(&f.name))
        .collect()
}

/// The result of one run of the binary.
#[derive(Debug)]
pub struct Run {
    pub status: i32,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

impl Run {
    pub fn stderr_text(&self) -> String {
        String::from_utf8(self.stderr.clone()).expect("stderr is UTF-8")
    }
}

/// How to run the binary.
#[derive(Default)]
pub struct Options<'a> {
    /// Bytes for standard input; without them standard input is empty.
    pub stdin: Option<&'a [u8]>,
    pub cwd: Option<&'a Path>,
    /// Close the reading end of standard output before standard input is
    /// written, so that a binary that reads standard input first finds its
    /// standard output broken when it writes.
    pub close_stdout: bool,
}

/// Runs the built `typemark` binary directly, without a shell.
pub fn typemark<S: AsRef<OsStr>>(args: &[S], options: Options<'_>) -> Run {
    let mut command = Command::new(env!("CARGO_BIN_EXE_typemark"));
    command.args(args);
    if let Some(cwd) = options.cwd {
        command.current_dir(cwd);
    }
    command.stdin(if options.stdin.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    });
    command.stdout(Stdio::piped());
    command.stderr(Stdio::piped());
    let mut child = command.spawn().expect("the typemark binary runs");
    if options.close_stdout {
        drop(child.stdout.take());
    }
    if let Some(input) = options.stdin {
        let mut stdin = child.stdin.take().unwrap();
        // A child that exits before reading closes the pipe; its status and
        // output are what the test checks.
        let _ = stdin.write_all(input);
    }
    let output = child
        .wait_with_output()
        .expect("the typemark binary finishes");
    Run {
        status: output.status.code().expect("exited with a status"),
        stdout: output.stdout,
        stderr: output.stderr,
    }
}

/// Runs with default options.
pub fn run<S: AsRef<OsStr>>(args: &[S]) -> Run {
    typemark(args, Options::default())
}
