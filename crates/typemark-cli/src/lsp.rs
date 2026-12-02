//! The `lsp` command: runs the language server of the `typemark-lsp` crate
//! on standard input and output.

use std::ffi::OsString;
use std::io;

use crate::{write_stdout, Failure};

/// The help text of `typemark lsp --help`.
const HELP: &str = "Run the Typemark language server on standard input and output.

Usage: typemark lsp [--stdio]

Options:
  --stdio     Use standard input and output (the default and only transport)
  -h, --help  Print help

Exit status: 0 after the client's shutdown and exit, 1 when the client exits
or closes the input without shutdown, 2 for a usage error, an I/O error, or
input that is not framed as the Language Server Protocol requires.
";

pub(crate) fn lsp(args: &[OsString]) -> Result<u8, Failure> {
    for arg in args {
        match arg.to_string_lossy().as_ref() {
            "--stdio" => {}
            "-h" | "--help" => {
                write_stdout(HELP.as_bytes())?;
                return Ok(crate::VALID);
            }
            other if other.starts_with('-') => {
                return Err(Failure::Usage(format!("unknown option '{other}'")))
            }
            other => return Err(Failure::Usage(format!("unexpected argument '{other}'"))),
        }
    }
    let exit = typemark_lsp::serve(io::stdin().lock(), io::stdout().lock())
        .map_err(|e| Failure::Other(format!("language server: {e}")))?;
    Ok(exit.code())
}
