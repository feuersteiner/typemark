//! The module's imports and exports: plain integers and pointers into the
//! module's own memory, with no logic beyond forwarding to [`crate::session`].
//!
//! This is the only place with `unsafe`: the `unsafe extern` block that
//! declares the host's import, and `#[unsafe(no_mangle)]` on each export,
//! which the WebAssembly export names need. Everything else in the crate
//! forbids unsafe code.

use crate::session;

// SAFETY: the host (the npm package's JavaScript glue) provides `exists` as
// `typemark.exists` when it instantiates the module. Its signature matches:
// two 32-bit integers in, one out. It only reads `len` bytes of this module's
// memory at `path` during the call and writes nothing, and every caller
// passes a pointer and length of a live `String`, so calling it cannot break
// any of Rust's guarantees; that is why it is declared `safe`.
#[link(wasm_import_module = "typemark")]
unsafe extern "C" {
    /// Whether the root-relative path at `path` (UTF-8, `len` bytes, segments
    /// separated by U+0000, empty for the root) names an existing file or
    /// directory: 1 if it does, 0 if not.
    safe fn exists(path: *const u8, len: usize) -> u32;
}

/// The host's file system, for REF-4.
fn host_exists(path: &[&str]) -> bool {
    let joined = session::join(path);
    exists(joined.as_ptr(), joined.len()) != 0
}

/// See [`session::input`].
// SAFETY: `no_mangle` exports the function under its own name. No other
// symbol in the module has this name.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_input(len: usize) -> *mut u8 {
    session::input(len)
}

/// See [`session::parse`].
// SAFETY: as for `typemark_input`.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_parse(source_len: usize, directory_len: usize, checked: u32) -> u32 {
    session::parse(source_len, directory_len, checked, &host_exists)
}

/// Where the last JSON output starts; see [`session::json`].
// SAFETY: as for `typemark_input`.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_json_ptr() -> *const u8 {
    session::json().0
}

/// How many bytes the last JSON output has.
// SAFETY: as for `typemark_input`.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_json_len() -> usize {
    session::json().1
}

/// Where the last HTML starts; see [`session::html`].
// SAFETY: as for `typemark_input`.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_html_ptr() -> *const u8 {
    session::html().0
}

/// How many bytes the last HTML has.
// SAFETY: as for `typemark_input`.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_html_len() -> usize {
    session::html().1
}

/// Where the last diagnostic positions start; see
/// [`session::positions_of_diagnostics`].
// SAFETY: as for `typemark_input`.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_positions_ptr() -> *const u32 {
    session::positions_of_diagnostics().0
}

/// How many `u32` values the last diagnostic positions have.
// SAFETY: as for `typemark_input`.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_positions_len() -> usize {
    session::positions_of_diagnostics().1
}

/// See [`session::clear`].
// SAFETY: as for `typemark_input`.
#[unsafe(no_mangle)]
pub extern "C" fn typemark_clear() {
    session::clear()
}
