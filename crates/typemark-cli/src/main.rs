//! The `typemark` command: `typemark check`, `typemark json` and
//! `typemark html` for one Typemark (`.tmd`) document, and `typemark lsp`,
//! the language server. All parsing and validation is done by the
//! `typemark` crate; this crate only reads files, resolves the reference
//! root (with the `typemark-lsp` crate's root logic) and writes the results.
//!
//! Exit status: 0 when the document is valid, 1 when it has an error, 2 for a
//! usage or I/O error. See `README.md` for the full interface.

#![forbid(unsafe_code)]

mod document;
mod lsp;
mod report;

use std::ffi::OsString;
use std::io::{self, Write};
use std::process::ExitCode;

/// The document is valid: it has no diagnostic of severity error.
const VALID: u8 = 0;
/// The document has at least one error.
const INVALID: u8 = 1;
/// A usage or I/O error: nothing was validated, or the result could not be
/// written.
const FAILURE: u8 = 2;

/// Why a command could not run. Both kinds exit with [`FAILURE`].
#[derive(Debug)]
enum Failure {
    /// The command line is wrong. The message is followed by a pointer to
    /// `--help`.
    Usage(String),
    /// Any other failure: a file or the root could not be read, the file is
    /// outside its root (a usage error by REF-3, but not one of the command
    /// line), or output could not be written.
    Other(String),
}

/// A subcommand. Adding one is adding an entry to [`COMMANDS`].
struct Command {
    /// The name typed on the command line.
    name: &'static str,
    /// One line for the help text.
    summary: &'static str,
    /// Runs the command with the arguments after its name and returns the
    /// exit status.
    run: fn(&[OsString]) -> Result<u8, Failure>,
}

const COMMANDS: &[Command] = &[
    Command {
        name: "check",
        summary: "Validate a document and print its diagnostics",
        run: document::check,
    },
    Command {
        name: "json",
        summary: "Print the JSON tree and diagnostics, even for an invalid document",
        run: document::json,
    },
    Command {
        name: "html",
        summary: "Print the HTML of a valid document; print nothing for an invalid one",
        run: document::html,
    },
    Command {
        name: "lsp",
        summary: "Run the language server on standard input and output (see 'typemark lsp --help')",
        run: lsp::lsp,
    },
];

fn main() -> ExitCode {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let status = match run(&args) {
        Ok(status) => status,
        Err(Failure::Usage(message)) => {
            // Nothing more can be done if standard error is gone too.
            let _ = writeln!(
                io::stderr(),
                "typemark: error: {message}\nTry 'typemark --help' for more information."
            );
            FAILURE
        }
        Err(Failure::Other(message)) => {
            let _ = writeln!(io::stderr(), "typemark: error: {message}");
            FAILURE
        }
    };
    ExitCode::from(status)
}

fn run(args: &[OsString]) -> Result<u8, Failure> {
    let Some(first) = args.first() else {
        return Err(Failure::Usage("missing command".to_string()));
    };
    let name = first.to_string_lossy();
    match name.as_ref() {
        "-h" | "--help" => print_help(),
        "-V" | "--version" => print_version(),
        _ => match COMMANDS.iter().find(|c| c.name == name) {
            Some(command) => (command.run)(&args[1..]),
            None if name.starts_with('-') => {
                Err(Failure::Usage(format!("unknown option '{name}'")))
            }
            None => Err(Failure::Usage(format!("unknown command '{name}'"))),
        },
    }
}

/// Writes the help text to standard output.
fn print_help() -> Result<u8, Failure> {
    let mut text = format!(
        "typemark {}\nCheck Typemark (.tmd) documents and write their JSON tree or HTML.\n\n\
         Usage: typemark <COMMAND> [OPTIONS] <FILE>\n       typemark lsp [--stdio]\n\nCommands:\n",
        env!("CARGO_PKG_VERSION")
    );
    let width = COMMANDS.iter().map(|c| c.name.len()).max().unwrap_or(0);
    for command in COMMANDS {
        text.push_str(&format!("  {:width$}  {}\n", command.name, command.summary));
    }
    text.push_str(document::HELP);
    write_stdout(text.as_bytes())?;
    Ok(VALID)
}

/// Writes the version to standard output, with the version of the
/// specification that the core implements.
fn print_version() -> Result<u8, Failure> {
    let version = format!(
        "typemark {} (spec {})\n",
        env!("CARGO_PKG_VERSION"),
        typemark::SPEC_VERSION
    );
    write_stdout(version.as_bytes())?;
    Ok(VALID)
}

/// Writes bytes to standard output unchanged and flushes them.
fn write_stdout(bytes: &[u8]) -> Result<(), Failure> {
    let mut out = io::stdout().lock();
    out.write_all(bytes)
        .and_then(|()| out.flush())
        .map_err(|e| Failure::Other(format!("cannot write to standard output: {e}")))
}

/// Writes bytes to standard error unchanged and flushes them.
fn write_stderr(bytes: &[u8]) -> Result<(), Failure> {
    let mut out = io::stderr().lock();
    out.write_all(bytes)
        .and_then(|()| out.flush())
        .map_err(|e| Failure::Other(format!("cannot write to standard error: {e}")))
}
