//! `typemark::SPEC_VERSION` is the version that `spec/typemark.md` states,
//! in the form its section 1.4 defines.

use std::path::Path;

/// The version in the spec's `**Version X.**` statement.
fn stated_version() -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("spec")
        .join("typemark.md");
    let text = std::fs::read_to_string(path).expect("spec/typemark.md");
    let statement = text
        .lines()
        .find_map(|line| line.strip_prefix("**Version "))
        .expect("the spec states its version");
    let (version, _) = statement
        .split_once(".**")
        .expect("the statement ends with a full stop in bold");
    version.to_string()
}

/// MAJOR.MINOR.PATCH, each a decimal number without leading zeros, and an
/// optional pre-release label of letters, digits, `.` and `-`.
fn well_formed(version: &str) -> bool {
    let (core, label) = match version.split_once('-') {
        Some((core, label)) => (core, Some(label)),
        None => (version, None),
    };
    let numbers: Vec<&str> = core.split('.').collect();
    let number = |n: &&str| {
        !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) && (*n == "0" || !n.starts_with('0'))
    };
    let label_ok = label.is_none_or(|l| {
        !l.is_empty()
            && l.split('.').all(|part| {
                !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
    });
    numbers.len() == 3 && numbers.iter().all(number) && label_ok
}

#[test]
fn spec_version_is_the_version_the_spec_states() {
    assert_eq!(typemark::SPEC_VERSION, stated_version());
}

#[test]
fn spec_version_is_well_formed() {
    assert!(
        well_formed(typemark::SPEC_VERSION),
        "{}",
        typemark::SPEC_VERSION
    );
    for good in ["1.0.0", "1.0.0-draft", "2.10.3-draft.2", "0.1.0"] {
        assert!(well_formed(good), "{good}");
    }
    for bad in [
        "1.0",
        "1.0.0.0",
        "01.0.0",
        "1.0.0-",
        "1.0.0-draft..2",
        "v1.0.0",
        "1.0.0 draft",
    ] {
        assert!(!well_formed(bad), "{bad}");
    }
}
