//! Diagnostics for humans: one line per diagnostic,
//! `PATH:LINE:COLUMN: SEVERITY: CODE: MESSAGE`.

use typemark::Parsed;

/// Formats every diagnostic, in the core's order, each line ending in LF.
///
/// The position is the start of the diagnostic's range. Lines are counted
/// from 1 and end at LF, CR or CRLF (ENC-3). Columns are counted from 1 in
/// Unicode scalar values of the source text (after byte order mark removal
/// and UTF-8 decoding), so a tab and a multi-byte character each count one.
pub(crate) fn diagnostics(label: &str, parsed: &Parsed) -> String {
    let index = parsed.line_index();
    let mut out = String::new();
    for d in &parsed.diagnostics {
        let offset = d.range.start;
        let line = index.position(offset).line;
        let start = index.line_range(line).map_or(0, |(start, _)| start);
        let column = parsed.source[start..offset].chars().count();
        out.push_str(&format!(
            "{label}:{}:{}: {}: {}: {}\n",
            line + 1,
            column + 1,
            d.severity.as_str(),
            d.code.as_str(),
            d.message
        ));
    }
    out
}
