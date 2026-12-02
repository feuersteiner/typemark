# typemark-cli

The `typemark` command. It checks one Typemark (`.tmd`) document and writes its JSON tree or HTML, as [`spec/typemark.md`](../../spec/typemark.md) defines them. All parsing and validation is done by the [`typemark`](../typemark) crate.

```sh
typemark check notes.tmd          # diagnostics on standard error
typemark json notes.tmd           # the JSON output (spec section 15)
typemark html notes.tmd > out.html  # the HTML (spec section 17), valid documents only
```

## Commands

| Command | Standard output | Standard error |
| --- | --- | --- |
| `check` | nothing | every diagnostic |
| `json` | the JSON output: the tree and every diagnostic, also for an invalid document | nothing |
| `html` | the HTML of a valid document; nothing for an invalid one | every diagnostic (warnings for a valid document, the errors for an invalid one) |

Output is written as bytes, without line-ending translation on any platform, so `json` and `html` output equal the conformance fixtures' `.json` and `.html` files byte for byte. Errors of the command itself go to standard error as `typemark: error: MESSAGE`. A usage error adds a second line, `Try 'typemark --help' for more information.`

## Language server

```text
typemark lsp [--stdio]
```

`typemark lsp` runs the language server of [`typemark-lsp`](../typemark-lsp) on standard input and output, for editors such as the client in [`editors/vscode`](../../editors/vscode). `--stdio` names the only transport: it is accepted and may be omitted, with the same result. `-h`, `--help` prints the command's own help and `-V`, `--version` the version, anywhere after `lsp`, as for the other commands; an unknown option or any other argument is a usage error. Its exit status follows the protocol: 0 after the client's `shutdown` and `exit`, 1 when the client exits or closes the input without `shutdown`, and 2 for a usage error, an I/O error, or input without `Content-Length` framing. See the crate's README for its capabilities.

## Exit status

| Status | Meaning |
| --- | --- |
| 0 | The document is valid: it has no diagnostic of severity `error` (warnings are allowed). |
| 1 | The document has at least one error. Every command exits 1 for an invalid document; `json` still writes its output, `html` writes none. |
| 2 | A usage or I/O error: an unknown command or option, a missing or extra argument, a file or root that cannot be read, a file outside its root, or output that cannot be written. A standard output that is closed or opened read-only (`>&-`, `1</dev/null`) is not detected: Rust's standard library treats `EBADF` on standard output as success, so the command exits with the document's status and prints no error. |

## Arguments and options

```text
typemark <COMMAND> [OPTIONS] <FILE>
```

- `<FILE>` is the source file, read as bytes. Its extension is not checked. `-` reads standard input, which has no source path, so it implies `--no-file-system`.
- `--root <DIR>` (or `--root=<DIR>`, which needs a UTF-8 path) sets the root that relative references are resolved against (REF-3). By default it is the directory that contains `FILE`. A file outside its root exits 2. Paths are compared lexically first (made absolute, with `.` and `..` removed), then with symbolic links resolved, so a root given through a link still contains its files.
- `--no-file-system` processes the document without a file system or source path, as an editor buffer or the WASM `parse(source)` is: relative references are checked for syntax only (REF-1, REF-2), and a `reference-check-incomplete` warning appears if any were skipped (REF-4). It cannot be combined with `--root`. The conformance fixtures that set `"fileSystem": false` run this way.
- `--` ends the options, so that a following argument is a file name even if it starts with `-`.
- `-h`, `--help` prints help and `-V`, `--version` the version, on standard output; both exit 0. The version line also names the version of the specification the command implements (spec section 1.4), for example `typemark 0.1.0 (spec 1.0.0-draft)`. As the first argument they ignore every argument after them. After a command, arguments are read from left to right: the first `-h`, `--help`, `-V` or `--version` answers at once, without reading the file or the arguments after it, but an error in an earlier argument (`check --bogus --help`, `check a.tmd b.tmd --help`, `check --root --help a.tmd`, where `--help` is taken as the root directory, which does not exist) is reported instead and exits 2.

## Diagnostics

`check`, and `html`, write one line per diagnostic to standard error, in the core's order (spec section 16):

```text
PATH:LINE:COLUMN: SEVERITY: CODE: MESSAGE
```

For example:

```text
notes.tmd:3:1: error: reference-not-found: Referenced file does not exist.
```

- `PATH` is `FILE` as given on the command line, or `<stdin>`.
- `LINE` and `COLUMN` are the start of the diagnostic's range, both counted from 1. Lines end at LF, CR, or CRLF (ENC-3). Columns count Unicode scalar values of the source text (after byte order mark removal and UTF-8 decoding), so a tab, an ASCII character and a multi-byte character each count one. A position on the LF of a CRLF is on the line the CRLF ends, one column after its CR. A diagnostic with range 0–0, such as `missing-title`, is at `1:1`.
- `SEVERITY` is `error` or `warning`, `CODE` a code of [`spec/diagnostics.json`](../../spec/diagnostics.json), and `MESSAGE` its message.

## Checks

From the repository root:

```sh
cargo test -p typemark-cli   # every conformance fixture through the built binary, usage and I/O errors, and the language server over the protocol
```
