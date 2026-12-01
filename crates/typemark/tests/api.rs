//! The public API beyond what the conformance fixtures exercise: reference
//! resolution from a subdirectory, the unchecked mode, diagnostic arguments,
//! and encodings.

use std::cell::RefCell;

use typemark::{Code, Options, References};

fn codes(parsed: &typemark::Parsed) -> Vec<Code> {
    parsed.diagnostics.iter().map(|d| d.code).collect()
}

#[test]
fn references_resolve_from_the_source_directory() {
    let seen = RefCell::new(Vec::new());
    let files = |path: &[&str]| {
        seen.borrow_mut().push(path.join("/"));
        path == ["a.png"]
    };
    let directory = vec!["sub".to_string()];
    let options = Options {
        references: References::Checked {
            directory: &directory,
            files: &files,
        },
    };
    let src = "# T\n\n![a](../a.png) ![b](./b.png) ![c](../../c.png) ![d](x/../../a.png)\n";
    let parsed = typemark::parse(src.as_bytes(), &options);
    assert_eq!(seen.borrow().as_slice(), ["a.png", "sub/b.png", "a.png"]);
    assert_eq!(
        codes(&parsed),
        [Code::ReferenceNotFound, Code::ReferenceOutsideRoot]
    );
}

#[test]
fn unchecked_references_warn_once() {
    let src = b"# T\n\n[a](a.md) [b](b.md) [c](https://example.com) [d](/abs)\n";
    let parsed = typemark::parse(src, &Options::default());
    assert_eq!(
        codes(&parsed),
        [Code::ReferenceCheckIncomplete, Code::InvalidRelativePath]
    );
    let warning = &parsed.diagnostics[0];
    assert_eq!((warning.range.start, warning.range.end), (0, 0));
    assert!(!parsed.is_valid());

    let only_remote = typemark::parse(b"# T\n\n[c](https://example.com)\n", &Options::default());
    assert!(only_remote.diagnostics.is_empty());
    // A warning alone keeps the document valid, so it has HTML.
    let warned = typemark::parse(b"# T\n\n[a](a.md)\n", &Options::default());
    assert!(warned.is_valid());
    assert!(warned.to_html().is_some());
}

#[test]
fn diagnostics_name_their_field_or_rule() {
    let src = b"# T\n\n## Cards\n@items: card\n@card: title(text) pic(image alt) n(number)\n\n### One\n@pic: ![](a.png)\n";
    let files = |_: &[&str]| true;
    let options = Options {
        references: References::Checked {
            directory: &[],
            files: &files,
        },
    };
    let parsed = typemark::parse(src, &options);
    let named: Vec<(Code, Option<&str>, &str)> = parsed
        .diagnostics
        .iter()
        .map(|d| (d.code, d.argument.as_deref(), d.message.as_str()))
        .collect();
    assert_eq!(
        named,
        [
            (
                Code::MissingField,
                Some("n"),
                "Required field `n` is missing."
            ),
            (
                Code::ImageAttributeRequired,
                Some("alt"),
                "Image is missing required `alt`."
            ),
        ]
    );
}

#[test]
fn unsupported_encodings_stop_processing() {
    for bom in [&[0xFE, 0xFF][..], &[0xFF, 0xFE], &[0x00, 0x00, 0xFE, 0xFF]] {
        let input = [bom, b"# T\n"].concat();
        let parsed = typemark::parse(&input, &Options::default());
        assert_eq!(parsed.source, "");
        assert!(parsed.document.children.is_empty());
        assert_eq!(codes(&parsed), [Code::UnsupportedEncoding]);
    }
}

#[test]
fn positions_use_utf16_columns() {
    let parsed = typemark::parse("# T\n\n😀 *x*\n".as_bytes(), &Options::default());
    let index = parsed.line_index();
    let p = index.position(parsed.source.find('*').unwrap());
    assert_eq!((p.line, p.character), (2, 3));
    assert_eq!(index.offset(p), parsed.source.find('*').unwrap());
}
