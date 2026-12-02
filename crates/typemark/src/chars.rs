//! Character classes, backslash escapes and character references of
//! CommonMark 0.31.2 §2.

use crate::tables::entities::ENTITIES;
use crate::tables::punctuation::PUNCTUATION;

/// Space or tab, the whitespace of Typemark syntax (spec 1.2).
pub(crate) fn is_space_or_tab(b: u8) -> bool {
    b == b' ' || b == b'\t'
}

/// Whether a string is empty or holds only spaces and tabs.
pub(crate) fn is_blank(s: &str) -> bool {
    s.bytes().all(is_space_or_tab)
}

/// ASCII punctuation, the characters a backslash can escape (§2.4).
pub(crate) fn is_ascii_punctuation(b: u8) -> bool {
    b.is_ascii_punctuation()
}

/// Unicode whitespace (§2.1): the Zs category, tab, line feed, form feed and
/// carriage return.
pub(crate) fn is_unicode_whitespace(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}' | '\u{202F}' | '\u{205F}' | '\u{3000}'
    )
}

/// Unicode punctuation (§2.1): the P and S general categories.
pub(crate) fn is_unicode_punctuation(c: char) -> bool {
    let c = c as u32;
    if c < 0x80 {
        return (c as u8).is_ascii_punctuation();
    }
    PUNCTUATION
        .binary_search_by(|&(lo, hi)| {
            if hi < c {
                std::cmp::Ordering::Less
            } else if lo > c {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        })
        .is_ok()
}

/// Looks up a named character reference, without `&` and `;`.
pub(crate) fn named_entity(name: &str) -> Option<&'static str> {
    ENTITIES
        .binary_search_by(|&(n, _)| n.as_bytes().cmp(name.as_bytes()))
        .ok()
        .map(|i| ENTITIES[i].1)
}

/// Matches an entity or numeric character reference at the start of `s`
/// (`&(?:#x[a-f0-9]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});`, ignoring case),
/// returning its length and the decoded text. A well-formed name that is not
/// a known entity is returned as written.
pub(crate) fn match_entity(s: &str) -> Option<(usize, String)> {
    let b = s.as_bytes();
    if b.first() != Some(&b'&') {
        return None;
    }
    if b.get(1) == Some(&b'#') {
        let (hex, start) = match b.get(2) {
            Some(b'x') | Some(b'X') => (true, 3),
            _ => (false, 2),
        };
        let max = if hex { 6 } else { 7 };
        let mut i = start;
        while i < b.len() && i - start < max {
            let ok = if hex {
                b[i].is_ascii_hexdigit()
            } else {
                b[i].is_ascii_digit()
            };
            if !ok {
                break;
            }
            i += 1;
        }
        if i == start || b.get(i) != Some(&b';') {
            return None;
        }
        let digits = &s[start..i];
        let value = u32::from_str_radix(digits, if hex { 16 } else { 10 }).unwrap_or(0);
        let c = match char::from_u32(value) {
            Some(c) if value != 0 => c,
            _ => '\u{FFFD}',
        };
        return Some((i + 1, c.to_string()));
    }
    let mut i = 1;
    if !b.get(1).is_some_and(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    i += 1;
    while i < b.len() && b[i].is_ascii_alphanumeric() && i - 1 < 32 {
        i += 1;
    }
    let name_len = i - 1;
    if !(2..=32).contains(&name_len) || b.get(i) != Some(&b';') {
        return None;
    }
    let name = &s[1..i];
    let decoded = match named_entity(name) {
        Some(v) => v.to_string(),
        None => s[..=i].to_string(),
    };
    Some((i + 1, decoded))
}

/// Decodes backslash escapes and character references (CommonMark's
/// `unescapeString`).
pub(crate) fn unescape(s: &str) -> String {
    if !s.contains(['\\', '&']) {
        return s.to_string();
    }
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let mut copied = 0;
    while i < b.len() {
        match b[i] {
            b'\\' if b.get(i + 1).is_some_and(|&c| is_ascii_punctuation(c)) => {
                out.push_str(&s[copied..i]);
                out.push(b[i + 1] as char);
                i += 2;
                copied = i;
            }
            b'&' => {
                if let Some((len, text)) = match_entity(&s[i..]) {
                    out.push_str(&s[copied..i]);
                    out.push_str(&text);
                    i += len;
                    copied = i;
                } else {
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
    out.push_str(&s[copied..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entities() {
        assert_eq!(match_entity("&amp;x"), Some((5, "&".to_string())));
        assert_eq!(match_entity("&#35;"), Some((5, "#".to_string())));
        assert_eq!(match_entity("&#X22;"), Some((6, "\"".to_string())));
        assert_eq!(match_entity("&#0;"), Some((4, "\u{FFFD}".to_string())));
        assert_eq!(match_entity("&nosuch;"), Some((8, "&nosuch;".to_string())));
        assert_eq!(match_entity("&#87654321;"), None);
        assert_eq!(match_entity("&x;"), None);
        assert_eq!(unescape(r"a\*b&lt;\q"), r"a*b<\q");
    }

    #[test]
    fn classes() {
        assert!(is_unicode_punctuation('!'));
        assert!(is_unicode_punctuation('\u{00A3}'));
        assert!(is_unicode_punctuation('\u{2014}'));
        assert!(!is_unicode_punctuation('a'));
        assert!(is_unicode_whitespace('\u{A0}'));
        assert!(!is_unicode_whitespace('\u{FEFF}'));
    }
}
