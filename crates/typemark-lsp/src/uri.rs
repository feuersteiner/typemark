//! `file:` URIs (RFC 8089) to file system paths. Other schemes, such as
//! `untitled:`, have no path, and neither do URIs this module cannot turn
//! into one exactly; documents without a path are checked without a file
//! system.
//!
//! - Percent escapes are exactly `%` and two hexadecimal digits, and the
//!   decoded path must be UTF-8 without U+0000.
//! - A segment cannot contain an escaped separator: `%2F` anywhere, or
//!   `%5C` on Windows, where `\` separates paths too. No file name can
//!   contain one, so such a URI has no path.
//! - The authority is empty or `localhost`. Any other authority names a
//!   network share: on Windows the path is the UNC path
//!   `\\server\share\...`; elsewhere the URI has no path.
//! - On Windows, `/c:/dir` is the drive path `c:\dir`.

use std::path::PathBuf;

/// The path of a `file:` URI, or `None`.
pub(crate) fn to_path(uri: &str) -> Option<PathBuf> {
    decode(uri, cfg!(windows)).map(PathBuf::from)
}

/// The path of a `file:` URI as a string, with Windows conventions when
/// `windows` is set.
fn decode(uri: &str, windows: bool) -> Option<String> {
    let scheme_end = uri.find(':')?;
    if !uri[..scheme_end].eq_ignore_ascii_case("file") {
        return None;
    }
    let rest = uri[scheme_end + 1..].strip_prefix("//")?;
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let slash = rest.find('/')?;
    let authority = &rest[..slash];
    let separators: &[char] = if windows { &['/', '\\'] } else { &['/'] };
    let mut segments = Vec::new();
    for raw in rest[slash + 1..].split('/') {
        let segment = percent_decode(raw)?;
        if segment.contains(separators) {
            return None;
        }
        segments.push(segment);
    }
    let path = segments.join("/");
    let local = authority.is_empty() || authority.eq_ignore_ascii_case("localhost");
    match (local, windows) {
        (true, false) => Some(format!("/{path}")),
        (false, false) => None,
        (false, true) => Some(format!("\\\\{authority}\\{}", path.replace('/', "\\"))),
        (true, true) => {
            let b = path.as_bytes();
            let drive = b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':';
            let path = path.replace('/', "\\");
            Some(if drive { path } else { format!("\\{path}") })
        }
    }
}

/// Decodes `%XX` escapes, each exactly two hexadecimal digits; the result
/// must be UTF-8 without U+0000.
fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = b.get(i + 1..i + 3)?;
            if !hex.iter().all(u8::is_ascii_hexdigit) {
                return None;
            }
            let digits = std::str::from_utf8(hex).ok()?;
            out.push(u8::from_str_radix(digits, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    let decoded = String::from_utf8(out).ok()?;
    (!decoded.contains('\0')).then_some(decoded)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_file_uris() {
        let unix = |u| decode(u, false);
        assert_eq!(unix("file:///a/b%20c.tmd").as_deref(), Some("/a/b c.tmd"));
        assert_eq!(unix("FILE://localhost/x").as_deref(), Some("/x"));
        assert_eq!(unix("file:///%C3%A9?q#f").as_deref(), Some("/é"));
        assert_eq!(unix("file:///a%5Cb").as_deref(), Some("/a\\b"));
        assert_eq!(unix("untitled:Untitled-1"), None);
        assert_eq!(unix("file://server/share/x.tmd"), None);
        assert_eq!(unix("file:///%ff"), None);
        assert_eq!(unix("file:///%2"), None);
        assert_eq!(unix("file:///%+1"), None);
        assert_eq!(unix("file:///%-1"), None);
        assert_eq!(unix("file:///a%00"), None);
        assert_eq!(unix("file:///a%2Fb"), None);
        assert_eq!(unix("file:relative"), None);
        let windows = |u| decode(u, true);
        assert_eq!(
            windows("file:///c%3A/Data/x.tmd").as_deref(),
            Some("c:\\Data\\x.tmd")
        );
        assert_eq!(windows("file:///C:/").as_deref(), Some("C:\\"));
        assert_eq!(
            windows("file://server/share/x.tmd").as_deref(),
            Some("\\\\server\\share\\x.tmd")
        );
        assert_eq!(windows("file:///a%5Cb"), None);
        assert_eq!(windows("file:///a%2Fb"), None);
    }
}
