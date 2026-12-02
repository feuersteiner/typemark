//! Decoding the input bytes into the source text (ENC-1, ENC-2) and splitting
//! it into lines (ENC-3).

/// The result of decoding the input bytes.
pub(crate) struct Decoded {
    /// The source text.
    pub text: String,
    /// Byte offsets, in `text`, of the U+FFFD inserted for each decoder error.
    pub invalid: Vec<usize>,
    /// The input starts with a UTF-16 or UTF-32 byte order mark (ENC-2).
    pub unsupported: bool,
}

/// Decodes input bytes as ENC-1 and ENC-2 require: a UTF-8 byte order mark is
/// dropped, a UTF-16 or UTF-32 byte order mark stops processing, each maximal
/// invalid subsequence becomes one U+FFFD (the WHATWG decoder in replacement
/// mode), and every U+0000 becomes U+FFFD.
pub(crate) fn decode(input: &[u8]) -> Decoded {
    if input.starts_with(&[0xFE, 0xFF])
        || input.starts_with(&[0xFF, 0xFE])
        || input.starts_with(&[0x00, 0x00, 0xFE, 0xFF])
    {
        return Decoded {
            text: String::new(),
            invalid: Vec::new(),
            unsupported: true,
        };
    }
    let bytes = input.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(input);
    let mut text = String::with_capacity(bytes.len());
    let mut invalid = Vec::new();
    // `Utf8Chunks` yields maximal subparts of ill-formed sequences, which is
    // exactly the WHATWG decoder's error granularity.
    for chunk in bytes.utf8_chunks() {
        let valid = chunk.valid();
        if valid.contains('\0') {
            text.push_str(&valid.replace('\0', "\u{FFFD}"));
        } else {
            text.push_str(valid);
        }
        if !chunk.invalid().is_empty() {
            invalid.push(text.len());
            text.push('\u{FFFD}');
        }
    }
    Decoded {
        text,
        invalid,
        unsupported: false,
    }
}

/// A line of the source text (ENC-3).
#[derive(Clone, Copy, Debug)]
pub(crate) struct Line {
    /// Offset of the first character.
    pub start: usize,
    /// Offset just after the last character, before the line ending.
    pub end: usize,
    /// Length of the line ending in bytes: 0 (end of text), 1 (LF or CR) or 2 (CRLF).
    pub ending: usize,
}

/// Splits the source text into lines at LF, CR and CRLF. A line ending at the
/// very end does not start an extra line, and an empty text has no lines.
pub(crate) fn split_lines(text: &str) -> Vec<Line> {
    let bytes = text.as_bytes();
    let mut lines = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'\n' => {
                lines.push(Line {
                    start,
                    end: i,
                    ending: 1,
                });
                i += 1;
                start = i;
            }
            b'\r' => {
                let ending = if bytes.get(i + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
                lines.push(Line {
                    start,
                    end: i,
                    ending,
                });
                i += ending;
                start = i;
            }
            _ => i += 1,
        }
    }
    if start < bytes.len() {
        lines.push(Line {
            start,
            end: bytes.len(),
            ending: 0,
        });
    }
    lines
}

/// Returns the index of the line containing `offset` (the last line whose
/// start is at or before it), or 0 when there are no lines.
pub(crate) fn line_of(lines: &[Line], offset: usize) -> usize {
    match lines.binary_search_by(|l| l.start.cmp(&offset)) {
        Ok(i) => i,
        Err(0) => 0,
        Err(i) => i - 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_with_replacement() {
        let d = decode(b"a\xffb\xe2\x82.\0");
        assert_eq!(d.text, "a\u{FFFD}b\u{FFFD}.\u{FFFD}");
        assert_eq!(d.invalid, vec![1, 5]);
        assert!(!d.unsupported);
    }

    #[test]
    fn handles_byte_order_marks() {
        assert_eq!(decode(b"\xef\xbb\xbfx").text, "x");
        assert!(decode(b"\xff\xfex").unsupported);
        assert!(decode(b"\xfe\xff").unsupported);
    }

    #[test]
    fn splits_lines() {
        let l = split_lines("a\r\nb\rc\n\nd");
        let v: Vec<_> = l.iter().map(|l| (l.start, l.end, l.ending)).collect();
        assert_eq!(
            v,
            vec![(0, 1, 2), (3, 4, 1), (5, 6, 1), (7, 7, 1), (8, 9, 0)]
        );
        assert!(split_lines("").is_empty());
        assert_eq!(split_lines("x\n").len(), 1);
    }
}
