//! The `lsp` command's own interface: help, options and usage errors.

use crate::support::run;

#[test]
fn help_and_usage_errors() {
    let help = run(&["lsp", "--help"]);
    assert_eq!(help.status, 0);
    let text = String::from_utf8(help.stdout).unwrap();
    assert!(text.contains("Usage: typemark lsp [--stdio]"), "{text}");

    let top = run(&["--help"]);
    let text = String::from_utf8(top.stdout).unwrap();
    assert!(text.contains("\n  lsp "), "{text}");
    assert!(text.contains("typemark lsp [--stdio]"), "{text}");

    for args in [
        &["lsp", "--bogus"][..],
        &["lsp", "file.tmd"],
        &["lsp", "-x"],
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
fn empty_input_without_shutdown_is_status_1() {
    // Standard input is empty: the client went away before `shutdown`.
    assert_eq!(run(&["lsp"]).status, 1);
    assert_eq!(run(&["lsp", "--stdio"]).status, 1);
}
