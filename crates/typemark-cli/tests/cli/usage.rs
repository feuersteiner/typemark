//! Usage and I/O errors (exit 2), `--help`, `--version`, `--` and standard
//! input.

use std::ffi::OsString;

use crate::support::{fixture_dir, fixtures, rule_fixtures, run, typemark, Fixture, Options};

/// Some fixture that is valid and runs with a file system.
fn valid_fixture() -> Fixture {
    fixtures()
        .into_iter()
        .find(|f| f.file_system && f.expected_html().is_some())
        .expect("a valid fixture with a file system")
}

fn assert_usage_error(args: &[OsString]) {
    let result = run(args);
    assert_eq!(result.status, 2, "{args:?}: {}", result.stderr_text());
    assert!(result.stdout.is_empty(), "{args:?}");
    let stderr = result.stderr_text();
    assert!(
        stderr.starts_with("typemark: error: "),
        "{args:?}: {stderr}"
    );
    assert!(stderr.contains("typemark --help"), "{args:?}: {stderr}");
}

fn args(list: &[&str]) -> Vec<OsString> {
    list.iter().map(OsString::from).collect()
}

/// `args` with the valid fixture's path appended.
fn with_file(list: &[&str]) -> Vec<OsString> {
    let mut all = args(list);
    all.push(valid_fixture().input().into());
    all
}

#[test]
fn usage_errors_exit_2() {
    assert_usage_error(&[]);
    assert_usage_error(&args(&["bogus"]));
    assert_usage_error(&with_file(&["bogus"]));
    assert_usage_error(&args(&["--bogus"]));
    for command in ["check", "json", "html"] {
        assert_usage_error(&args(&[command]));
        assert_usage_error(&with_file(&[command, "--bogus"]));
        assert_usage_error(&with_file(&[command, "-x"]));
        let mut root_last = with_file(&[command]);
        root_last.push("--root".into());
        assert_usage_error(&root_last);
        assert_usage_error(&with_file(&[command, "--root="]));
        assert_usage_error(&with_file(&[command, "--root", ".", "--root", "."]));
        assert_usage_error(&with_file(&[command, "--root", ".", "--no-file-system"]));
        assert_usage_error(&args(&[command, "--root", ".", "-"]));
        let mut two = with_file(&[command]);
        two.push(valid_fixture().input().into());
        assert_usage_error(&two);
    }
}

#[test]
fn io_errors_exit_2() {
    let missing = fixture_dir().join("no-such-fixture.tmd");
    assert!(!missing.exists());
    let fixture = valid_fixture();
    let cases: Vec<Vec<OsString>> = vec![
        vec!["check".into(), missing.clone().into()],
        vec!["json".into(), missing.clone().into()],
        vec!["html".into(), missing.into()],
        // A directory is not a readable source file.
        vec!["check".into(), fixture_dir().into()],
        // A root that does not exist, or is a file.
        vec![
            "check".into(),
            "--root".into(),
            fixture_dir().join("no-such-directory").into(),
            fixture.input().into(),
        ],
        vec![
            "check".into(),
            "--root".into(),
            fixture.input().into(),
            fixture.input().into(),
        ],
    ];
    for case in cases {
        let result = run(&case);
        assert_eq!(result.status, 2, "{case:?}: {}", result.stderr_text());
        assert!(result.stdout.is_empty(), "{case:?}");
        assert!(
            result.stderr_text().starts_with("typemark: error: "),
            "{case:?}: {}",
            result.stderr_text()
        );
    }
}

/// Standard output that cannot be written to is an I/O error. The document
/// comes from standard input, so the binary writes only after the test has
/// closed the reading end of its standard output. (A closed or read-only
/// descriptor would not do: Rust's standard library treats `EBADF` on
/// standard output as success.)
#[test]
fn write_failure_exits_2() {
    let fixture = valid_fixture();
    let input = std::fs::read(fixture.input()).unwrap();
    for command in ["json", "html"] {
        let result = typemark(
            &args(&[command, "-"]),
            Options {
                stdin: Some(&input),
                close_stdout: true,
                ..Options::default()
            },
        );
        assert_eq!(result.status, 2, "{command}: {}", result.stderr_text());
        assert!(
            result
                .stderr_text()
                .contains("cannot write to standard output"),
            "{command}: {}",
            result.stderr_text()
        );
    }
}

#[test]
fn help_exits_0() {
    let top = run(&args(&["--help"]));
    assert_eq!(top.status, 0);
    assert!(top.stderr.is_empty());
    let text = String::from_utf8(top.stdout.clone()).unwrap();
    for needle in [
        "Usage: typemark",
        "check",
        "json",
        "html",
        "--root",
        "--no-file-system",
    ] {
        assert!(text.contains(needle), "help mentions {needle}");
    }
    for list in [
        &["-h"][..],
        &["check", "--help"],
        &["json", "-h"],
        &["html", "--help"],
    ] {
        let result = run(&args(list));
        assert_eq!(result.status, 0, "{list:?}");
        assert_eq!(result.stdout, top.stdout, "{list:?}");
        assert!(result.stderr.is_empty(), "{list:?}");
    }
}

#[test]
fn version_exits_0() {
    for flag in ["--version", "-V"] {
        let result = run(&args(&[flag]));
        assert_eq!(result.status, 0);
        assert_eq!(
            result.stdout,
            format!("typemark {}\n", env!("CARGO_PKG_VERSION")).into_bytes()
        );
        assert!(result.stderr.is_empty());
    }
}

/// After `--`, an argument is a file name even if it starts with `-`.
#[test]
fn double_dash_ends_options() {
    let fixture = valid_fixture();
    let result = run(&with_file(&["json", "--"]));
    assert_eq!(result.status, 0);
    assert_eq!(result.stdout, fixture.expected_json());

    // `-` after `--` is a file named `-`, which does not exist here.
    let dash = run(&args(&["json", "--", "-"]));
    assert_eq!(dash.status, 2, "{}", dash.stderr_text());
}

/// Standard input has no source path, so references are not checked
/// (REF-4): fixtures whose references exist get the
/// `reference-check-incomplete` warning instead, exactly as with
/// `--no-file-system`.
#[test]
fn stdin_has_no_file_system() {
    let mut warned = false;
    for fixture in rule_fixtures("REF-4", "valid")
        .into_iter()
        .filter(|f| f.file_system)
    {
        let input = std::fs::read(fixture.input()).unwrap();
        let stdin = typemark(
            &args(&["check", "-"]),
            Options {
                stdin: Some(&input),
                ..Options::default()
            },
        );
        let mut no_fs = args(&["check", "--no-file-system"]);
        no_fs.push(fixture.input().into());
        let path = run(&no_fs);
        assert_eq!(stdin.status, 0, "{}", stdin.stderr_text());
        assert_eq!(path.status, 0, "{}", path.stderr_text());
        assert_eq!(
            path.stderr_text()
                .replace(&fixture.input().display().to_string(), "<stdin>"),
            stdin.stderr_text(),
            "{}",
            fixture.name
        );
        warned |= stdin
            .stderr_text()
            .starts_with("<stdin>:1:1: warning: reference-check-incomplete: ");
    }
    assert!(
        warned,
        "some REF-4 fixture is only partly checked without files"
    );
}
