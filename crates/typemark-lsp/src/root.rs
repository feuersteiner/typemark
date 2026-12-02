//! The reference root (spec REF-3): where the source file sits relative to
//! the root, and the file system that REF-4 checks against.
//!
//! Shared by the language server and the `typemark` command, which depends
//! on this crate for `typemark lsp`, so that both resolve roots the same way.

use std::ffi::OsStr;
use std::fmt;
use std::path::{Component, Path, PathBuf};

/// Why a source file could not be located under its root: the root cannot
/// be read or is not a directory, a path cannot be resolved, or the file is
/// outside the root (a usage error by REF-3).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RootError(String);

impl fmt::Display for RootError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for RootError {}

/// A source file located under its root. It is the [`typemark::FileSystem`]
/// that references are checked against.
#[derive(Clone, Debug)]
pub struct Located {
    /// The root directory.
    root: PathBuf,
    /// The source file's directory as path segments relative to the root.
    pub directory: Vec<String>,
}

impl Located {
    /// The options that check references against this root.
    pub fn options(&self) -> typemark::Options<'_> {
        typemark::Options {
            references: typemark::References::Checked {
                directory: &self.directory,
                files: self,
            },
        }
    }
}

/// Locates `file` under `root`, or under the file's own directory when no
/// root is given. A file outside its root is a usage error (REF-3).
///
/// Paths are compared lexically first, after making them absolute and
/// removing `.` and `..`, as REF-3 resolves references without following
/// symbolic links. When that fails, they are compared again with symbolic
/// links resolved, so that a root given through a link (or with different
/// letter case on Windows) still contains the files it really contains.
pub fn locate(file: &Path, root: Option<&Path>) -> Result<Located, RootError> {
    let Some(root) = root else {
        // The directory the file was read from, as the operating system
        // resolves it.
        let directory = match file.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => parent.to_path_buf(),
            _ => PathBuf::from("."),
        };
        return Ok(Located {
            root: directory,
            directory: Vec::new(),
        });
    };
    let file_directory = parent(&lexical(file)?, file)?;
    match std::fs::metadata(root) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => {
            return Err(RootError(format!(
                "root '{}' is not a directory",
                root.display()
            )))
        }
        Err(e) => {
            return Err(RootError(format!(
                "cannot read root '{}': {e}",
                root.display()
            )))
        }
    }
    let lexical_root = lexical(root)?;
    if let Ok(relative) = file_directory.strip_prefix(&lexical_root) {
        return Ok(Located {
            directory: segments(relative)?,
            root: lexical_root,
        });
    }
    let canonical_root = canonical(root)?;
    let canonical_directory = parent(&canonical(file)?, file)?;
    match canonical_directory.strip_prefix(&canonical_root) {
        Ok(relative) => Ok(Located {
            directory: segments(relative)?,
            root: canonical_root,
        }),
        Err(_) => Err(RootError(format!(
            "'{}' is outside the root '{}'",
            file.display(),
            root.display()
        ))),
    }
}

impl typemark::FileSystem for Located {
    fn exists(&self, path: &[&str]) -> bool {
        let mut full = self.root.clone();
        for segment in path {
            // The core never passes `/`, `\`, `.` or `..`, but a segment such
            // as `C:` would replace the whole path on Windows. Anything that
            // is not exactly one plain component names nothing under the root.
            let mut components = Path::new(segment).components();
            match (components.next(), components.next()) {
                (Some(Component::Normal(name)), None) if name == OsStr::new(segment) => {
                    full.push(name)
                }
                _ => return false,
            }
        }
        full.exists()
    }
}

/// The path made absolute, with `.` and `..` removed lexically.
fn lexical(path: &Path) -> Result<PathBuf, RootError> {
    let absolute = std::path::absolute(path)
        .map_err(|e| RootError(format!("cannot resolve '{}': {e}", path.display())))?;
    let mut out = PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    Ok(out)
}

/// The path with symbolic links resolved.
fn canonical(path: &Path) -> Result<PathBuf, RootError> {
    std::fs::canonicalize(path)
        .map_err(|e| RootError(format!("cannot resolve '{}': {e}", path.display())))
}

/// The directory of an absolute file path.
fn parent(absolute: &Path, given: &Path) -> Result<PathBuf, RootError> {
    absolute
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| RootError(format!("'{}' is not a file", given.display())))
}

/// The segments of a relative path, which must be UTF-8 to be compared with
/// references.
fn segments(relative: &Path) -> Result<Vec<String>, RootError> {
    relative
        .components()
        .map(|component| {
            component
                .as_os_str()
                .to_str()
                .map(str::to_string)
                .ok_or_else(|| {
                    RootError(format!(
                        "the path '{}' below the root is not valid UTF-8",
                        relative.display()
                    ))
                })
        })
        .collect()
}
