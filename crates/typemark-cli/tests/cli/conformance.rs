//! Every fixture of `tests/conformance/index.json` through the CLI: `json`
//! and `html` output byte for byte, `check` diagnostics with their positions,
//! and the exit status of each. Each fixture uses its own directory as the
//! root; a fixture without a file system runs with `--no-file-system` and
//! again from standard input.

use std::ffi::OsString;

use crate::support::{fixtures, typemark, Fixture, Options, Run};

/// How a fixture is fed to the binary.
enum Feed {
    /// The fixture's path as the argument, with these options before it.
    Path(&'static [&'static str]),
    /// The fixture's bytes on standard input, with `-` as the argument.
    Stdin,
}

/// The ways each fixture runs: with its own directory as the default root,
/// or, without a file system, both ways the CLI offers.
fn feeds(fixture: &Fixture) -> Vec<Feed> {
    if fixture.file_system {
        vec![Feed::Path(&[])]
    } else {
        vec![Feed::Path(&["--no-file-system"]), Feed::Stdin]
    }
}

/// Runs one command on a fixture and returns the result with the label the
/// CLI must use for it.
fn run(command: &str, fixture: &Fixture, feed: &Feed) -> (Run, String) {
    let input = std::fs::read(fixture.input()).expect("fixture input");
    let mut args: Vec<OsString> = vec![command.into()];
    match feed {
        Feed::Path(options) => {
            args.extend(options.iter().map(OsString::from));
            args.push(fixture.input().into());
            let run = typemark(&args, Options::default());
            (run, fixture.input().display().to_string())
        }
        Feed::Stdin => {
            args.push("-".into());
            let run = typemark(
                &args,
                Options {
                    stdin: Some(&input),
                    ..Options::default()
                },
            );
            (run, "<stdin>".to_string())
        }
    }
}

fn describe(feed: &Feed) -> &'static str {
    match feed {
        Feed::Path([]) => "path",
        Feed::Path(_) => "path, --no-file-system",
        Feed::Stdin => "stdin",
    }
}

/// Collects failures and reports how many fixtures matched.
fn finish(what: &str, total: usize, failed: &[String]) {
    let failing: std::collections::BTreeSet<&str> = failed
        .iter()
        .map(|f| f.split(':').next().unwrap_or(""))
        .collect();
    println!(
        "{what}: {} of {total} fixtures match",
        total - failing.len()
    );
    assert!(
        failed.is_empty(),
        "{what}: {} of {total} fixtures fail:\n{}",
        failing.len(),
        failed.join("\n")
    );
}

#[test]
fn json_matches_every_fixture() {
    let fixtures = fixtures();
    let mut failed = Vec::new();
    for fixture in &fixtures {
        let expected = fixture.expected_json();
        let status = fixture.expected_status();
        for feed in feeds(fixture) {
            let (run, _) = run("json", fixture, &feed);
            let how = describe(&feed);
            if run.stdout != expected {
                failed.push(format!(
                    "{}: ({how}) stdout differs from .json",
                    fixture.name
                ));
            }
            if run.status != status {
                failed.push(format!(
                    "{}: ({how}) exit {} instead of {status}",
                    fixture.name, run.status
                ));
            }
            if !run.stderr.is_empty() {
                failed.push(format!(
                    "{}: ({how}) unexpected stderr {:?}",
                    fixture.name,
                    run.stderr_text()
                ));
            }
        }
    }
    finish("json", fixtures.len(), &failed);
}

#[test]
fn html_matches_every_fixture() {
    let fixtures = fixtures();
    let mut failed = Vec::new();
    for fixture in &fixtures {
        let expected = fixture.expected_html();
        let status = fixture.expected_status();
        for feed in feeds(fixture) {
            let (run, label) = run("html", fixture, &feed);
            let how = describe(&feed);
            match &expected {
                Some(html) if &run.stdout != html => failed.push(format!(
                    "{}: ({how}) stdout differs from .html",
                    fixture.name
                )),
                None if !run.stdout.is_empty() => failed.push(format!(
                    "{}: ({how}) HTML written for an invalid document",
                    fixture.name
                )),
                _ => {}
            }
            if run.status != status {
                failed.push(format!(
                    "{}: ({how}) exit {} instead of {status}",
                    fixture.name, run.status
                ));
            }
            // Warnings of a valid document, or the errors of an invalid one.
            if run.stderr_text() != fixture.expected_check(&label) {
                failed.push(format!(
                    "{}: ({how}) stderr {:?} instead of {:?}",
                    fixture.name,
                    run.stderr_text(),
                    fixture.expected_check(&label)
                ));
            }
        }
    }
    finish("html", fixtures.len(), &failed);
}

#[test]
fn check_reports_every_diagnostic_of_every_fixture() {
    let fixtures = fixtures();
    let mut failed = Vec::new();
    for fixture in &fixtures {
        let status = fixture.expected_status();
        for feed in feeds(fixture) {
            let (run, label) = run("check", fixture, &feed);
            let how = describe(&feed);
            let expected = fixture.expected_check(&label);
            if run.stderr_text() != expected {
                failed.push(format!(
                    "{}: ({how}) stderr {:?} instead of {expected:?}",
                    fixture.name,
                    run.stderr_text()
                ));
            }
            if !run.stdout.is_empty() {
                failed.push(format!("{}: ({how}) check wrote to stdout", fixture.name));
            }
            if run.status != status {
                failed.push(format!(
                    "{}: ({how}) exit {} instead of {status}",
                    fixture.name, run.status
                ));
            }
        }
    }
    finish("check", fixtures.len(), &failed);
}
