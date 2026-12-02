//! The editor queries of `typemark::query` agree with the analysis on every
//! conformance fixture: section roles, property name and colon offsets, and
//! schema outlines of valid schemas.

use std::path::{Path, PathBuf};

use typemark::{
    schema_outline, Node, Options, Parsed, Role, SchemaSlot, Section, Value, STRUCTURAL_PROPERTIES,
};

/// Every fixture input of `tests/conformance`, parsed without a file system
/// (roles and syntax do not depend on references).
fn fixtures() -> Vec<(String, Parsed)> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/conformance");
    let index: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(dir.join("index.json")).unwrap()).unwrap();
    let root: PathBuf = dir.join(index["root"].as_str().unwrap());
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&root).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "tmd") {
            let input = std::fs::read(&path).unwrap();
            let name = path.file_stem().unwrap().to_string_lossy().into_owned();
            out.push((name, typemark::parse(&input, &Options::default())));
        }
    }
    assert!(!out.is_empty());
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

fn sections<'a>(nodes: &'a [Node], out: &mut Vec<&'a Section>) {
    for n in nodes {
        if let Node::Section(s) = n {
            out.push(s);
            sections(&s.children, out);
        }
    }
}

#[test]
fn roles_agree_with_the_analysis() {
    let mut seen = [false; 4];
    for (name, parsed) in fixtures() {
        let mut all = Vec::new();
        sections(&parsed.document.children, &mut all);
        for section in all {
            let path = parsed.document.sections_at(section.heading.range.start);
            let context = path.last().expect("the section contains its heading");
            assert!(std::ptr::eq(context.section, section), "{name}");
            // Items and rows are exactly the sections with fields (SCH-5).
            let item_or_row = matches!(context.role, Role::Item | Role::Row);
            assert_eq!(item_or_row, section.fields.is_some(), "{name}");
            assert_eq!(item_or_row, context.schema.is_some(), "{name}");
            if context.role == Role::Document {
                assert_eq!((section.depth, path.len()), (1, 1), "{name}");
            }
            if let Some(schema) = context.schema {
                // Every supplied field is declared by the governing schema.
                for f in section.fields.iter().flatten() {
                    assert!(schema.fields.iter().any(|d| d.name == f.name), "{name}");
                }
            }
            let i = match context.role {
                Role::Document => 0,
                Role::Item => 1,
                Role::Row => 2,
                Role::Plain => 3,
            };
            seen[i] = true;
        }
    }
    assert_eq!(seen, [true; 4], "the fixtures exercise every role");
}

#[test]
fn property_names_and_colons() {
    for (name, parsed) in fixtures() {
        let mut all = Vec::new();
        sections(&parsed.document.children, &mut all);
        for p in all.iter().flat_map(|s| &s.properties) {
            let r = p.name_range();
            assert_eq!(&parsed.source[r.start - 1..r.start], "@", "{name}");
            assert_eq!(&parsed.source[r.start..r.end], p.name, "{name}");
            match p.colon() {
                Some(c) => assert_eq!(&parsed.source[c..c + 1], ":", "{name}"),
                None => assert!(!parsed.source[p.range.start..p.range.end].contains(':')),
            }
            if !matches!(p.value, Value::Invalid { .. }) {
                assert!(p.colon().is_some(), "{name}: a valid property has a colon");
            }
        }
    }
}

#[test]
fn outlines_match_valid_schemas() {
    let mut count = 0;
    for (name, parsed) in fixtures() {
        let mut all = Vec::new();
        sections(&parsed.document.children, &mut all);
        for p in all.iter().flat_map(|s| &s.properties) {
            let Value::Schema(schema) = &p.value else {
                continue;
            };
            count += 1;
            let text = &parsed.source[schema.range.start..schema.range.end];
            let outline = schema_outline(text);
            assert_eq!(outline.end, text.len(), "{name}: the whole value is read");
            assert_eq!(outline.declarations.len(), schema.fields.len(), "{name}");
            for (d, f) in outline.declarations.iter().zip(&schema.fields) {
                let start = schema.range.start;
                assert_eq!(d.range.start + start, f.range.start, "{name}");
                assert_eq!(d.range.end + start, f.range.end, "{name}");
                assert_eq!(outline.name(d), f.name, "{name}");
                assert_eq!(d.optional.is_some(), f.optional, "{name}");
                assert_eq!(outline.field_type(d), Some(f.field_type), "{name}");
                assert_eq!(outline.rules(d), f.rules, "{name}");
                assert!(d.close.is_some(), "{name}");
            }
        }
    }
    assert!(count > 0, "the fixtures have valid schemas");
}

#[test]
fn outlines_read_every_schema_the_grammar_matches() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/grammar-tests.json");
    let tests: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let schema = tests["tests"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["rule"] == "schema")
        .expect("grammar tests for schema");
    for s in schema["match"].as_array().unwrap() {
        let s = s.as_str().unwrap();
        let outline = schema_outline(s);
        assert_eq!(outline.end, s.len(), "{s:?}");
        assert!(
            outline.declarations.iter().all(|d| d.close.is_some()),
            "{s:?}"
        );
    }
}

#[test]
fn slots_in_a_partial_schema() {
    let text = " title(text kebab) price?(num";
    let outline = schema_outline(text);
    let price = text.find("num").unwrap();
    assert_eq!(
        outline.slot(text.len()),
        Some(SchemaSlot::FieldType {
            declaration: 1,
            range: typemark::Range::new(price, text.len())
        })
    );
    let after_text = text.find(" kebab").unwrap() + 1;
    assert!(matches!(
        outline.slot(after_text),
        Some(SchemaSlot::Rule { declaration: 0, .. })
    ));
    assert_eq!(outline.name(&outline.declarations[1]), "price");
    assert!(STRUCTURAL_PROPERTIES.contains(&"table"));
}
