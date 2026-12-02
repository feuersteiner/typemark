//! Matchers for the productions of `spec/grammar.abnf`, written by hand.
//! Each matches a whole string unless its documentation says it is a prefix.

use crate::chars::is_space_or_tab;

fn is_lc_alpha(b: u8) -> bool {
    b.is_ascii_lowercase()
}

/// `property-name = lc-alpha *( lc-alpha / DIGIT / "-" )`; also `type-name`,
/// `field-name` and `identifier`.
pub(crate) fn property_name(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && is_lc_alpha(b[0])
        && b[1..]
            .iter()
            .all(|&c| is_lc_alpha(c) || c.is_ascii_digit() || c == b'-')
}

/// The length of the `property-name` at the start of `b`, or 0.
pub(crate) fn property_name_len(b: &[u8]) -> usize {
    if !b.first().is_some_and(|&c| is_lc_alpha(c)) {
        return 0;
    }
    1 + b[1..]
        .iter()
        .take_while(|&&c| is_lc_alpha(c) || c.is_ascii_digit() || c == b'-')
        .count()
}

/// `property-prefix = "@" property-name ":"`, a prefix.
pub(crate) fn property_prefix(line: &str) -> bool {
    let b = line.as_bytes();
    if b.first() != Some(&b'@') {
        return false;
    }
    let n = property_name_len(&b[1..]);
    n > 0 && b.get(1 + n) == Some(&b':')
}

/// A property line split per PROP-3: the value's start and end offsets
/// within the line when the line matches `property-line`.
pub(crate) fn property_line(line: &str) -> Option<(usize, usize)> {
    let b = line.as_bytes();
    if b.first() != Some(&b'@') {
        return None;
    }
    let n = property_name_len(&b[1..]);
    if n == 0 || b.get(1 + n) != Some(&b':') {
        return None;
    }
    let mut i = 2 + n;
    let spaces = b[i..].iter().take_while(|&&c| is_space_or_tab(c)).count();
    if spaces == 0 {
        return None;
    }
    i += spaces;
    let mut j = b.len();
    while j > i && is_space_or_tab(b[j - 1]) {
        j -= 1;
    }
    // property-value starts with a value-char: neither space nor tab.
    if j == i || is_space_or_tab(b[i]) {
        return None;
    }
    Some((i, j))
}

/// `atx-heading-line = 0*3SP 1*6"#" [ WSP *line-char ]`.
pub(crate) fn atx_heading_line(line: &str) -> bool {
    let b = line.as_bytes();
    let sp = b.iter().take(4).take_while(|&&c| c == b' ').count();
    if sp > 3 {
        return false;
    }
    let hashes = b[sp..].iter().take_while(|&&c| c == b'#').count();
    if !(1..=6).contains(&hashes) {
        return false;
    }
    match b.get(sp + hashes) {
        None => true,
        Some(&c) => is_space_or_tab(c),
    }
}

/// `frontmatter-fence = ( "---" / "+++" ) *WSP`; returns the fence characters.
pub(crate) fn frontmatter_fence(line: &str) -> Option<&'static str> {
    let fence = if line.starts_with("---") {
        "---"
    } else if line.starts_with("+++") {
        "+++"
    } else {
        return None;
    };
    line[3..].bytes().all(is_space_or_tab).then_some(fence)
}

/// A CommonMark thematic break (§4.1), given the line from its first
/// non-space character.
pub(crate) fn thematic_break(rest: &str) -> bool {
    let b = rest.as_bytes();
    let Some(&c) = b.first() else { return false };
    if !matches!(c, b'*' | b'_' | b'-') {
        return false;
    }
    let mut count = 0;
    for &x in b {
        if x == c {
            count += 1;
        } else if !is_space_or_tab(x) {
            return false;
        }
    }
    count >= 3
}

/// `delimiter-row`, the second line of a pipe table (MD-2).
pub(crate) fn delimiter_row(line: &str) -> bool {
    let b = line.as_bytes();
    let mut tokens = Vec::new(); // true = pipe, false = cell
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b' ' | b'\t' => i += 1,
            b'|' => {
                tokens.push(true);
                i += 1;
            }
            b':' | b'-' => {
                let start = i;
                while i < b.len() && (b[i] == b':' || b[i] == b'-') {
                    i += 1;
                }
                let cell = &b[start..i];
                let inner = cell.strip_prefix(b":").unwrap_or(cell);
                let inner = inner.strip_suffix(b":").unwrap_or(inner);
                if inner.is_empty() || inner.iter().any(|&c| c != b'-') {
                    return false;
                }
                tokens.push(false);
            }
            _ => return false,
        }
    }
    tokens.windows(2).all(|w| w[0] != w[1]) && tokens.contains(&true) && tokens.contains(&false)
}

/// `task-marker = "[" ( SP / "x" ) "]" 1*WSP`, a prefix; returns the marker's
/// length and whether it is checked.
pub(crate) fn task_marker(s: &str) -> Option<(usize, bool)> {
    let b = s.as_bytes();
    if b.first() != Some(&b'[') || b.get(2) != Some(&b']') {
        return None;
    }
    let checked = match b.get(1) {
        Some(b' ') => false,
        Some(b'x') | Some(b'X') => true,
        _ => return None,
    };
    let ws = b[3..].iter().take_while(|&&c| is_space_or_tab(c)).count();
    (ws > 0).then_some((3 + ws, checked))
}

/// A parsed `field-decl`, with offsets relative to the schema value.
pub(crate) struct DeclSyntax {
    pub start: usize,
    pub end: usize,
    pub name: String,
    pub optional: bool,
    /// The identifiers in the parentheses with their offsets; the first is
    /// the field type, the rest are rules.
    pub idents: Vec<(String, usize, usize)>,
}

/// `schema = field-decl *( 1*WSP field-decl )`, returning the declarations
/// when the whole value matches.
///
/// The value is read once, by [`crate::query::schema_outline`], the reader
/// editor tools use too; it matches when that reading covers the whole value
/// with nothing the production forbids: no whitespace before the first
/// declaration or after the last, every declaration named and closed with at
/// least one identifier, and no whitespace right after `(` or before `)`.
pub(crate) fn schema(s: &str) -> Option<Vec<DeclSyntax>> {
    let b = s.as_bytes();
    if b.first().is_some_and(|&c| is_space_or_tab(c))
        || b.last().is_some_and(|&c| is_space_or_tab(c))
    {
        return None;
    }
    let outline = crate::query::schema_outline(s);
    if outline.end != s.len() || outline.declarations.is_empty() {
        return None;
    }
    outline
        .declarations
        .iter()
        .map(|d| {
            let open = d.open?;
            let close = d.close?;
            let first = d.identifiers.first()?;
            let last = d.identifiers.last()?;
            if d.name.start == d.name.end || first.start != open + 1 || last.end != close {
                return None;
            }
            Some(DeclSyntax {
                start: d.range.start,
                end: d.range.end,
                name: s[d.name.start..d.name.end].to_string(),
                optional: d.optional.is_some(),
                idents: d
                    .identifiers
                    .iter()
                    .map(|r| (s[r.start..r.end].to_string(), r.start, r.end))
                    .collect(),
            })
        })
        .collect()
}

fn dimension_len(b: &[u8]) -> usize {
    if !b.first().is_some_and(|c| (b'1'..=b'9').contains(c)) {
        return 0;
    }
    1 + b[1..].iter().take_while(|c| c.is_ascii_digit()).count()
}

/// `dimension = %x31-39 *DIGIT`.
pub(crate) fn dimension(s: &str) -> bool {
    !s.is_empty() && dimension_len(s.as_bytes()) == s.len()
}

/// `layout-value`; returns `None` for row, column... as an enum below.
pub(crate) enum LayoutSyntax<'a> {
    Row,
    Column,
    Grid(&'a str, &'a str),
}

/// `layout-value = %s"row" / %s"column" / %s"grid(" dimension ", " dimension ")"`.
pub(crate) fn layout_value(s: &str) -> Option<LayoutSyntax<'_>> {
    match s {
        "row" => return Some(LayoutSyntax::Row),
        "column" => return Some(LayoutSyntax::Column),
        _ => {}
    }
    let inner = s.strip_prefix("grid(")?.strip_suffix(')')?;
    let (x, y) = inner.split_once(", ")?;
    (dimension(x) && dimension(y)).then_some(LayoutSyntax::Grid(x, y))
}

/// `number = [ "-" ] ( "0" / %x31-39 *DIGIT ) [ "." 1*DIGIT ]`.
pub(crate) fn number(s: &str) -> bool {
    let b = s.as_bytes();
    let mut i = usize::from(b.first() == Some(&b'-'));
    match b.get(i) {
        Some(b'0') => i += 1,
        Some(c) if (b'1'..=b'9').contains(c) => {
            i += 1;
            i += b[i..].iter().take_while(|c| c.is_ascii_digit()).count();
        }
        _ => return false,
    }
    if b.get(i) == Some(&b'.') {
        let d = b[i + 1..].iter().take_while(|c| c.is_ascii_digit()).count();
        if d == 0 {
            return false;
        }
        i += 1 + d;
    }
    i == b.len()
}

/// `kebab-case = 1*( lc-alpha / DIGIT ) *( "-" 1*( lc-alpha / DIGIT ) )`.
pub(crate) fn kebab_case(s: &str) -> bool {
    !s.is_empty()
        && s.split('-')
            .all(|w| !w.is_empty() && w.bytes().all(|c| is_lc_alpha(c) || c.is_ascii_digit()))
}

/// `image-dimensions = [ SP %s"width(" dimension ")" ] [ SP %s"height(" dimension ")" ]`;
/// returns the width and height.
pub(crate) fn image_dimensions(s: &str) -> Option<(Option<&str>, Option<&str>)> {
    let mut rest = s;
    let mut take = |key: &str| -> Option<&str> {
        let prefix = format!(" {key}(");
        let after = rest.strip_prefix(prefix.as_str())?;
        let n = dimension_len(after.as_bytes());
        if n == 0 || after.as_bytes().get(n) != Some(&b')') {
            return None;
        }
        let value = &after[..n];
        rest = &after[n + 1..];
        Some(value)
    };
    let width = take("width");
    let height = take("height");
    rest.is_empty().then_some((width, height))
}

/// `scheme-prefix = ALPHA *( ALPHA / DIGIT / "+" / "-" / "." ) ":"`, a prefix;
/// returns the scheme without the colon.
pub(crate) fn scheme_prefix(s: &str) -> Option<&str> {
    let b = s.as_bytes();
    if !b.first().is_some_and(u8::is_ascii_alphabetic) {
        return None;
    }
    let n = 1 + b[1..]
        .iter()
        .take_while(|&&c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'-' | b'.'))
        .count();
    (b.get(n) == Some(&b':')).then(|| &s[..n])
}

fn is_unreserved(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'-' | b'.' | b'_' | b'~')
}

fn is_sub_delim(c: u8) -> bool {
    matches!(
        c,
        b'!' | b'$' | b'&' | b'\'' | b'(' | b')' | b'*' | b'+' | b',' | b';' | b'='
    )
}

/// Whether every character of `s` is in `allowed` or part of a
/// `pct-encoded` triplet.
fn all_chars(s: &str, allowed: impl Fn(u8) -> bool) -> bool {
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            if !(b.get(i + 1).is_some_and(u8::is_ascii_hexdigit)
                && b.get(i + 2).is_some_and(u8::is_ascii_hexdigit))
            {
                return false;
            }
            i += 3;
        } else if allowed(b[i]) {
            i += 1;
        } else {
            return false;
        }
    }
    true
}

fn is_pchar(c: u8) -> bool {
    is_unreserved(c) || is_sub_delim(c) || c == b':' || c == b'@'
}

fn h16(s: &str) -> bool {
    (1..=4).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_hexdigit())
}

fn dec_octet(s: &str) -> bool {
    let b = s.as_bytes();
    match b.len() {
        1 => b[0].is_ascii_digit(),
        2 => (b'1'..=b'9').contains(&b[0]) && b[1].is_ascii_digit(),
        3 => {
            b.iter().all(u8::is_ascii_digit)
                && b[0] != b'0'
                && s.parse::<u16>().is_ok_and(|v| v <= 255)
        }
        _ => false,
    }
}

fn ipv4(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| dec_octet(p))
}

/// Counts the 16-bit groups of a colon-separated IPv6 part, allowing a final
/// IPv4 address (two groups) when `v4` is set.
fn ipv6_groups(s: &str, v4: bool) -> Option<usize> {
    if s.is_empty() {
        return Some(0);
    }
    let parts: Vec<&str> = s.split(':').collect();
    let mut n = 0;
    for (k, p) in parts.iter().enumerate() {
        if h16(p) {
            n += 1;
        } else if v4 && k == parts.len() - 1 && ipv4(p) {
            n += 2;
        } else {
            return None;
        }
    }
    Some(n)
}

fn ipv6(s: &str) -> bool {
    if let Some((left, right)) = s.split_once("::") {
        if right.contains("::") {
            return false;
        }
        match (ipv6_groups(left, false), ipv6_groups(right, true)) {
            (Some(l), Some(r)) => l + r <= 7,
            _ => false,
        }
    } else {
        ipv6_groups(s, true) == Some(8)
    }
}

fn ip_literal(s: &str) -> bool {
    let Some(inner) = s.strip_prefix('[').and_then(|s| s.strip_suffix(']')) else {
        return false;
    };
    if let Some(rest) = inner.strip_prefix(['v', 'V']) {
        let Some((hex, tail)) = rest.split_once('.') else {
            return false;
        };
        return !hex.is_empty()
            && hex.bytes().all(|c| c.is_ascii_hexdigit())
            && !tail.is_empty()
            && tail
                .bytes()
                .all(|c| is_unreserved(c) || is_sub_delim(c) || c == b':');
    }
    ipv6(inner)
}

/// `https-uri`; the scheme compares without case.
pub(crate) fn https_uri(s: &str) -> bool {
    if s.len() < 8 || !s.as_bytes()[..8].eq_ignore_ascii_case(b"https://") {
        return false;
    }
    let rest = &s[8..];
    let auth_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(auth_end);
    let hostport = match authority.split_once('@') {
        Some((userinfo, hostport)) => {
            if !all_chars(userinfo, |c| {
                is_unreserved(c) || is_sub_delim(c) || c == b':'
            }) {
                return false;
            }
            hostport
        }
        None => authority,
    };
    let (host, port) = if hostport.starts_with('[') {
        match hostport.find(']') {
            Some(k) => {
                let (h, p) = hostport.split_at(k + 1);
                (h, p)
            }
            None => return false,
        }
    } else {
        match hostport.find(':') {
            Some(k) => hostport.split_at(k),
            None => (hostport, ""),
        }
    };
    // `[ ":" port ]` with `port = *DIGIT`.
    let port_ok = match port.strip_prefix(':') {
        Some(digits) => digits.bytes().all(|c| c.is_ascii_digit()),
        None => port.is_empty(),
    };
    if !port_ok {
        return false;
    }
    let host_ok = if host.starts_with('[') {
        ip_literal(host)
    } else {
        !host.is_empty() && all_chars(host, |c| is_unreserved(c) || is_sub_delim(c))
    };
    if !host_ok {
        return false;
    }
    let (path_query, fragment) = match tail.split_once('#') {
        Some((a, f)) => (a, Some(f)),
        None => (tail, None),
    };
    let (path, query) = match path_query.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (path_query, None),
    };
    if !path.is_empty() && !path.starts_with('/') {
        return false;
    }
    if !all_chars(path, |c| is_pchar(c) || c == b'/') {
        return false;
    }
    let qf = |c: u8| is_pchar(c) || c == b'/' || c == b'?';
    query.is_none_or(|q| all_chars(q, qf)) && fragment.is_none_or(|f| all_chars(f, qf))
}

/// `mailto-uri`, a subset of RFC 6068; the scheme compares without case.
pub(crate) fn mailto_uri(s: &str) -> bool {
    if s.len() < 7 || !s.as_bytes()[..7].eq_ignore_ascii_case(b"mailto:") {
        return false;
    }
    let rest = &s[7..];
    let (addrs, query) = match rest.split_once('?') {
        Some((a, q)) => (a, Some(q)),
        None => (rest, None),
    };
    let local_char = |c: u8| c.is_ascii_alphanumeric() || b"!$'*+-=^_`{|}~".contains(&c);
    let addr_ok = |a: &str| {
        let Some((local, domain)) = a.split_once('@') else {
            return false;
        };
        local
            .split('.')
            .all(|w| !w.is_empty() && all_chars(w, local_char))
            && domain
                .split('.')
                .all(|w| !w.is_empty() && all_chars(w, |c| c.is_ascii_alphanumeric() || c == b'-'))
    };
    if !addrs.split(',').all(addr_ok) {
        return false;
    }
    let qchar = |c: u8| is_unreserved(c) || b"!$'()*+,;:@".contains(&c);
    query.is_none_or(|q| {
        q.split('&').all(|h| match h.split_once('=') {
            Some((k, v)) => all_chars(k, qchar) && all_chars(v, qchar),
            None => false,
        })
    })
}

/// `relative-path = segment-nz-nc *( "/" segment-nz ) [ "/" ]`.
pub(crate) fn relative_path(s: &str) -> bool {
    let body = s.strip_suffix('/').unwrap_or(s);
    if body.is_empty() {
        return false;
    }
    body.split('/').enumerate().all(|(k, seg)| {
        !seg.is_empty()
            && if k == 0 {
                all_chars(seg, |c| is_unreserved(c) || is_sub_delim(c) || c == b'@')
            } else {
                all_chars(seg, is_pchar)
            }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A direct reading of `schema = field-decl *( 1*WSP field-decl )` and
    /// `field-decl = field-name [ "?" ] "(" identifier *( 1*WSP identifier ) ")"`,
    /// written separately from [`schema`] to check it.
    fn reference_schema(s: &str) -> Option<Vec<(String, bool, Vec<String>)>> {
        let b = s.as_bytes();
        let mut decls = Vec::new();
        let mut i = 0;
        loop {
            let n = property_name_len(&b[i..]);
            if n == 0 {
                return None;
            }
            let name = s[i..i + n].to_string();
            i += n;
            let optional = b.get(i) == Some(&b'?');
            i += usize::from(optional);
            if b.get(i) != Some(&b'(') {
                return None;
            }
            i += 1;
            let mut idents = Vec::new();
            loop {
                let n = property_name_len(&b[i..]);
                if n == 0 {
                    return None;
                }
                idents.push(s[i..i + n].to_string());
                i += n;
                match b.get(i) {
                    Some(b')') => {
                        i += 1;
                        break;
                    }
                    Some(&c) if is_space_or_tab(c) => {
                        i += b[i..].iter().take_while(|&&c| is_space_or_tab(c)).count();
                    }
                    _ => return None,
                }
            }
            decls.push((name, optional, idents));
            if i == b.len() {
                return Some(decls);
            }
            let sp = b[i..].iter().take_while(|&&c| is_space_or_tab(c)).count();
            if sp == 0 || i + sp == b.len() {
                return None;
            }
            i += sp;
        }
    }

    fn agrees(s: &str) {
        let read = schema(s).map(|decls| {
            decls
                .into_iter()
                .map(|d| {
                    assert_eq!(&s[d.start..d.end].len(), &(d.end - d.start));
                    let idents = d.idents.into_iter().map(|(i, _, _)| i).collect();
                    (d.name, d.optional, idents)
                })
                .collect::<Vec<_>>()
        });
        assert_eq!(read, reference_schema(s), "{s:?}");
    }

    /// The schema matcher, which reads through the editor outline, agrees
    /// with a direct reading of the grammar on every schema value of the
    /// conformance fixtures and on every string of up to five tokens
    /// built from the pieces of a schema, malformed ones included.
    #[test]
    fn schema_agrees_with_the_grammar() {
        let dir = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/conformance/fixtures"
        );
        let mut values = 0;
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_none_or(|e| e != "tmd") {
                continue;
            }
            let text = String::from_utf8_lossy(&std::fs::read(path).unwrap()).into_owned();
            for line in text.lines().filter(|l| l.starts_with('@')) {
                if let Some((_, value)) = line.split_once(':') {
                    agrees(value);
                    agrees(value.trim_matches([' ', '\t']));
                    values += 1;
                }
            }
        }
        assert!(values > 0);
        let tokens = [
            "title", "x", "X", "1", "-", "?", "(", ")", " ", "\t", "  ", "text", "kebab", ",",
        ];
        let mut strings = vec![String::new()];
        for _ in 0..5 {
            let mut next = Vec::new();
            for s in &strings {
                for t in tokens {
                    next.push(format!("{s}{t}"));
                }
            }
            for s in &next {
                agrees(s);
            }
            strings = next;
        }
    }

    /// Runs `spec/grammar-tests.json` against the productions implemented here.
    #[test]
    fn grammar_tests() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../spec/grammar-tests.json");
        let text = std::fs::read_to_string(path).expect("spec/grammar-tests.json");
        let json: serde_json::Value = serde_json::from_str(&text).unwrap();
        let mut checked = 0;
        for t in json["tests"].as_array().unwrap() {
            let rule = t["rule"].as_str().unwrap();
            let f: Box<dyn Fn(&str) -> bool> = match rule {
                "blank-line" => Box::new(crate::chars::is_blank),
                "atx-heading-line" => Box::new(atx_heading_line),
                "property-line" => Box::new(|s| property_line(s).is_some()),
                "property-prefix" => Box::new(property_prefix),
                "type-name" => Box::new(property_name),
                "schema" => Box::new(|s| schema(s).is_some()),
                "field-type" => Box::new(|s| crate::tree::FieldType::from_name(s).is_some()),
                "rule-name" => Box::new(|s| crate::tree::Rule::from_name(s).is_some()),
                "layout-value" => Box::new(|s| layout_value(s).is_some()),
                "list-mode" => Box::new(|s| s == "check" || s == "radio"),
                "number" => Box::new(number),
                "boolean" => Box::new(|s| s == "true" || s == "false"),
                "dimension" => Box::new(dimension),
                "kebab-case" => Box::new(kebab_case),
                "image-dimensions" => Box::new(|s| image_dimensions(s).is_some()),
                "task-marker" => Box::new(|s| task_marker(s).is_some_and(|(n, _)| n == s.len())),
                "frontmatter-fence" => Box::new(|s| frontmatter_fence(s).is_some()),
                "delimiter-row" => Box::new(delimiter_row),
                "scheme-prefix" => {
                    Box::new(|s| scheme_prefix(s).is_some_and(|p| p.len() + 1 == s.len()))
                }
                "https-uri" => Box::new(https_uri),
                "mailto-uri" => Box::new(mailto_uri),
                "relative-path" => Box::new(relative_path),
                "line-ending" => Box::new(|s| matches!(s, "\n" | "\r\n" | "\r")),
                other => panic!("no matcher for grammar rule {other}"),
            };
            for m in t["match"].as_array().unwrap() {
                let s = m.as_str().unwrap();
                assert!(f(s), "{rule} should match {s:?}");
            }
            for r in t["reject"].as_array().unwrap() {
                let s = r.as_str().unwrap();
                assert!(!f(s), "{rule} should reject {s:?}");
            }
            checked += 1;
        }
        assert!(checked > 20);
    }

    #[test]
    fn extra_cases() {
        assert!(https_uri("https://[v1.fe]/"));
        assert!(https_uri("https://[1:2:3:4:5:6:7::]/"));
        assert!(!https_uri("https://[1:2:3:4:5:6:7:8:9]/"));
        assert!(!https_uri("https://a/b#c#d"));
        assert!(mailto_uri("MAILTO:a@b.c,d@e?x=1&y="));
        assert!(!mailto_uri("mailto:a@b?x"));
        assert!(relative_path("a/b:c/"));
        assert!(!relative_path("/"));
        assert!(delimiter_row("|---|---|"));
        assert!(!delimiter_row("--- ---"));
        assert!(number("-0.50"));
        assert!(!kebab_case("a--b"));
    }
}
