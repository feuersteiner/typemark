//! `file:` URIs (RFC 8089) to file system paths. Other schemes, such as
//! `untitled:`, have no path.

use std::path::PathBuf;

/// The path of a `file:` URI with an empty or `localhost` authority, or
/// `None`.
pub(crate) fn to_path(uri: &str) -> Option<PathBuf> {
    decode(uri, cfg!(windows)).map(PathBuf::from)
}

/// The path of a `file:` URI as a string, with Windows conventions (drive
/// letters, backslashes) when `windows` is set.
fn decode(uri: &str, windows: bool) -> Option<String> {
    let scheme_end = uri.find(':')?;
    if !uri[..scheme_end].eq_ignore_ascii_case("file") {
        return None;
    }
    let rest = uri[scheme_end + 1..].strip_prefix("//")?;
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let slash = rest.find('/')?;
    let authority = &rest[..slash];
    if !(authority.is_empty() || authority.eq_ignore_ascii_case("localhost")) {
        return None;
    }
    let path = percent_decode(&rest[slash..])?;
    if !windows {
        return Some(path);
    }
    // `/c:/dir` is the drive path `c:\dir`.
    let b = path.as_bytes();
    let path = if b.len() >= 3 && b[1].is_ascii_alphabetic() && b[2] == b':' {
        &path[1..]
    } else {
        &path
    };
    Some(path.replace('/', "\\"))
}

/// Decodes `%XX` escapes; the result must be UTF-8 without U+0000.
fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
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
        assert_eq!(unix("untitled:Untitled-1"), None);
        assert_eq!(unix("file://server/share/x"), None);
        assert_eq!(unix("file:///%ff"), None);
        assert_eq!(unix("file:///%2"), None);
        assert_eq!(unix("file:///a%00"), None);
        assert_eq!(unix("file:relative"), None);
        let windows = |u| decode(u, true);
        assert_eq!(
            windows("file:///c%3A/Users/x.tmd").as_deref(),
            Some("c:\\Users\\x.tmd")
        );
        assert_eq!(windows("file:///C:/").as_deref(), Some("C:\\"));
    }
}
