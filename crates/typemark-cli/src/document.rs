//! The `check`, `json` and `html` commands: read one document, parse it with
//! the core, and write the result.

use std::ffi::OsString;
use std::io::Read;
use std::path::PathBuf;

use typemark::{Options, Parsed, References};

use crate::{report, root, write_stderr, write_stdout, Failure, INVALID, VALID};

/// The part of the help text about the document commands.
pub(crate) const HELP: &str = "
Arguments:
  <FILE>  The source file, or - to read standard input (implies --no-file-system)

Options:
  --root <DIR>      Resolve relative references against DIR [default: the directory of FILE]
  --no-file-system  Do not check relative references against files; warn instead
  -h, --help        Print help
  -V, --version     Print version

Exit status: 0 valid, 1 the document has an error, 2 usage or I/O error.
Diagnostics go to standard error, one per line, as
  PATH:LINE:COLUMN: SEVERITY: CODE: MESSAGE
with 1-based lines and columns; columns count Unicode characters.
";

/// What a command writes.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Output {
    /// Diagnostics only.
    Check,
    /// The JSON output on standard output.
    Json,
    /// The HTML on standard output, and diagnostics.
    Html,
}

pub(crate) fn check(args: &[OsString]) -> Result<u8, Failure> {
    run(Output::Check, args)
}

pub(crate) fn json(args: &[OsString]) -> Result<u8, Failure> {
    run(Output::Json, args)
}

pub(crate) fn html(args: &[OsString]) -> Result<u8, Failure> {
    run(Output::Html, args)
}

/// Where the source comes from.
enum Input {
    Stdin,
    File(PathBuf),
}

/// How relative references are checked.
enum Root {
    /// The directory of the source file.
    Default,
    /// An explicit root directory.
    Directory(PathBuf),
    /// No file system: REF-3 and REF-4 are skipped.
    None,
}

/// A parsed command line.
struct Invocation {
    input: Input,
    root: Root,
}

/// What the arguments after the command name ask for.
enum Request {
    /// `-h` or `--help`.
    Help,
    /// `-V` or `--version`.
    Version,
    /// Process a document.
    Run(Invocation),
}

fn run(output: Output, args: &[OsString]) -> Result<u8, Failure> {
    let invocation = match parse_args(args)? {
        Request::Help => return crate::print_help(),
        Request::Version => return crate::print_version(),
        Request::Run(invocation) => invocation,
    };
    let (source, label) = match &invocation.input {
        Input::Stdin => {
            let mut bytes = Vec::new();
            std::io::stdin()
                .lock()
                .read_to_end(&mut bytes)
                .map_err(|e| Failure::Other(format!("cannot read standard input: {e}")))?;
            (bytes, "<stdin>".to_string())
        }
        Input::File(path) => {
            let bytes = std::fs::read(path)
                .map_err(|e| Failure::Other(format!("cannot read '{}': {e}", path.display())))?;
            (bytes, path.display().to_string())
        }
    };
    let parsed = match (&invocation.input, &invocation.root) {
        (Input::Stdin, _) | (_, Root::None) => typemark::parse(&source, &Options::default()),
        (Input::File(path), Root::Default) => checked(&source, &root::locate(path, None)?),
        (Input::File(path), Root::Directory(dir)) => {
            checked(&source, &root::locate(path, Some(dir))?)
        }
    };
    let status = if parsed.is_valid() { VALID } else { INVALID };
    match output {
        Output::Check => write_stderr(report::diagnostics(&label, &parsed).as_bytes())?,
        Output::Json => write_stdout(parsed.to_json().as_bytes())?,
        Output::Html => {
            // The diagnostics first: for a valid document they are warnings,
            // for an invalid one they say why there is no HTML.
            write_stderr(report::diagnostics(&label, &parsed).as_bytes())?;
            if let Some(html) = parsed.to_html() {
                write_stdout(html.as_bytes())?;
            }
        }
    }
    Ok(status)
}

/// Parses with references resolved against a located root.
fn checked(source: &[u8], located: &root::Located) -> Parsed {
    let options = Options {
        references: References::Checked {
            directory: &located.directory,
            files: located,
        },
    };
    typemark::parse(source, &options)
}

/// Parses the arguments after the command name. Help and version are
/// answered as soon as they appear, as at the top level.
fn parse_args(args: &[OsString]) -> Result<Request, Failure> {
    let mut file: Option<Input> = None;
    let mut root: Option<PathBuf> = None;
    let mut no_file_system = false;
    let mut options_ended = false;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        let text = arg.to_string_lossy();
        let positional = if options_ended || !text.starts_with('-') {
            Some(Input::File(PathBuf::from(arg)))
        } else if text == "-" {
            Some(Input::Stdin)
        } else {
            None
        };
        if let Some(input) = positional {
            if file.is_some() {
                return Err(Failure::Usage(format!("unexpected argument '{text}'")));
            }
            file = Some(input);
            continue;
        }
        match text.as_ref() {
            "--" => options_ended = true,
            "-h" | "--help" => return Ok(Request::Help),
            "-V" | "--version" => return Ok(Request::Version),
            "--no-file-system" => no_file_system = true,
            "--root" => {
                let value = rest
                    .next()
                    .ok_or_else(|| Failure::Usage("'--root' needs a directory".to_string()))?;
                set_root(&mut root, PathBuf::from(value))?;
            }
            _ if text.starts_with("--root=") => match arg.to_str() {
                Some(a) => set_root(&mut root, PathBuf::from(&a["--root=".len()..]))?,
                // Splitting an `OsStr` needs platform code; the separate form
                // takes any path.
                None => {
                    return Err(Failure::Usage(
                        "'--root=<DIR>' needs a UTF-8 path; write '--root <DIR>' instead"
                            .to_string(),
                    ))
                }
            },
            _ => return Err(Failure::Usage(format!("unknown option '{text}'"))),
        }
    }
    let input = file.ok_or_else(|| Failure::Usage("missing <FILE>".to_string()))?;
    let root = match (root, no_file_system) {
        (Some(_), true) => {
            return Err(Failure::Usage(
                "'--root' cannot be used with '--no-file-system'".to_string(),
            ))
        }
        (Some(_), false) if matches!(input, Input::Stdin) => {
            return Err(Failure::Usage(
                "'--root' cannot be used when reading standard input".to_string(),
            ))
        }
        (Some(dir), false) => Root::Directory(dir),
        (None, true) => Root::None,
        (None, false) => Root::Default,
    };
    Ok(Request::Run(Invocation { input, root }))
}

fn set_root(root: &mut Option<PathBuf>, value: PathBuf) -> Result<(), Failure> {
    if root.is_some() {
        return Err(Failure::Usage("'--root' given more than once".to_string()));
    }
    if value.as_os_str().is_empty() {
        return Err(Failure::Usage("'--root' needs a directory".to_string()));
    }
    *root = Some(value);
    Ok(())
}
