//! The `lsp` command's own interface: every claim of `typemark lsp --help`.
//! The exit statuses after `shutdown` and `exit`, and for broken framing,
//! are tested over the protocol in `lifecycle`.

use crate::support::{run, typemark, Options};

#[test]
fn help_exits_0_wherever_it_appears() {
    let help = run(&["lsp", "--help"]);
    assert_eq!(help.status, 0);
    assert!(help.stderr.is_empty());
    let text = String::from_utf8(help.stdout.clone()).unwrap();
    for needle in [
        "Usage: typemark lsp [--stdio]",
        "--stdio",
        "-h, --help",
        "-V, --version",
        "Exit status: 0",
    ] {
        assert!(text.contains(needle), "lsp help mentions {needle}: {text}");
    }
    for args in [
        &["lsp", "-h"][..],
        &["lsp", "--stdio", "--help"],
        &["lsp", "--stdio", "-h"],
    ] {
        let result = run(args);
        assert_eq!(result.status, 0, "{args:?}");
        assert_eq!(result.stdout, help.stdout, "{args:?}");
        assert!(result.stderr.is_empty(), "{args:?}");
    }

    // The top-level help lists the command and its usage.
    let top = String::from_utf8(run(&["--help"]).stdout).unwrap();
    assert!(top.contains("\n  lsp "), "{top}");
    assert!(top.contains("typemark lsp [--stdio]"), "{top}");
}

#[test]
fn version_exits_0_wherever_it_appears() {
    let version = format!(
        "typemark {} (spec {})\n",
        env!("CARGO_PKG_VERSION"),
        typemark::SPEC_VERSION
    )
    .into_bytes();
    for args in [
        &["lsp", "--version"][..],
        &["lsp", "-V"],
        &["lsp", "--stdio", "--version"],
        &["lsp", "--stdio", "-V"],
    ] {
        let result = run(args);
        assert_eq!(result.status, 0, "{args:?}: {}", result.stderr_text());
        assert_eq!(result.stdout, version, "{args:?}");
        assert!(result.stderr.is_empty(), "{args:?}");
    }
}

#[test]
fn usage_errors_exit_2() {
    // As for the other commands, an error before `--help` is reported.
    for args in [
        &["lsp", "--bogus"][..],
        &["lsp", "file.tmd"],
        &["lsp", "-x"],
        &["lsp", "--bogus", "--help"],
        &["lsp", "--stdio=1"],
    ] {
        let result = run(args);
        assert_eq!(result.status, 2, "{args:?}");
        assert!(result.stdout.is_empty(), "{args:?}");
        let stderr = result.stderr_text();
        assert!(stderr.starts_with("typemark: error: "), "{stderr}");
        assert!(stderr.contains("typemark --help"), "{stderr}");
    }
}

#[test]
fn stdio_is_the_default_transport() {
    // With or without `--stdio`, the server reads standard input; empty
    // input means the client went away before `shutdown`.
    assert_eq!(run(&["lsp"]).status, 1);
    assert_eq!(run(&["lsp", "--stdio"]).status, 1);
    // A whole session on standard input, with and without the flag.
    let session = [
        r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"capabilities":{}}}"#,
        r#"{"jsonrpc":"2.0","method":"initialized","params":{}}"#,
        r#"{"jsonrpc":"2.0","id":2,"method":"shutdown"}"#,
        r#"{"jsonrpc":"2.0","method":"exit"}"#,
    ]
    .iter()
    .map(|m| format!("Content-Length: {}\r\n\r\n{m}", m.len()))
    .collect::<String>();
    for args in [&["lsp"][..], &["lsp", "--stdio"]] {
        let result = typemark(
            args,
            Options {
                stdin: Some(session.as_bytes()),
                ..Options::default()
            },
        );
        assert_eq!(result.status, 0, "{args:?}: {}", result.stderr_text());
        let out = String::from_utf8(result.stdout).unwrap();
        // Both requests are answered; `shutdown`'s result is null.
        assert_eq!(out.matches("Content-Length: ").count(), 2, "{out}");
        assert!(out.contains(r#""id":2"#), "{out}");
        assert!(out.contains(r#""result":null"#), "{out}");
    }
}

#[test]
fn output_failure_is_an_io_error() {
    // Standard output is closed before the server answers `initialize`.
    let request = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"capabilities":{}}}"#;
    let framed = format!("Content-Length: {}\r\n\r\n{request}", request.len());
    let result = typemark(
        &["lsp"],
        Options {
            stdin: Some(framed.as_bytes()),
            close_stdout: true,
            ..Options::default()
        },
    );
    assert_eq!(result.status, 2, "{}", result.stderr_text());
    assert!(
        result
            .stderr_text()
            .starts_with("typemark: error: language server: "),
        "{}",
        result.stderr_text()
    );
}
