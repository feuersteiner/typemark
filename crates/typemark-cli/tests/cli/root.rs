//! The reference root (REF-3): the default, `--root`, relative paths, a file
//! outside its root, and a root reached through a symbolic link.

use std::ffi::OsString;
use std::path::Path;

use crate::support::{conformance_dir, fixture_dir, fixtures, rule_fixtures, run, typemark};
use crate::support::{Fixture, Options};

fn with_file_system() -> Vec<Fixture> {
    fixtures().into_iter().filter(|f| f.file_system).collect()
}

/// The `reference-outside-root` ranges of a JSON output, as `start-end`.
fn outside_root(json: &[u8]) -> Vec<String> {
    let value: serde_json::Value = serde_json::from_slice(json).expect("JSON output");
    value["diagnostics"]
        .as_array()
        .expect("diagnostics")
        .iter()
        .filter(|d| d["code"] == "reference-outside-root")
        .map(|d| {
            format!(
                "{}-{}",
                d["range"]["start"].as_str().unwrap(),
                d["range"]["end"].as_str().unwrap()
            )
        })
        .collect()
}

/// `--root` naming the fixture directory through relative paths with `.`
/// and `..` gives exactly the default output.
#[test]
fn explicit_root_with_relative_paths_matches_the_default() {
    let fixtures = with_file_system();
    let index_root = crate::support::index()["root"]
        .as_str()
        .unwrap()
        .to_string();
    let root = format!("{index_root}/../{index_root}");
    let mut failed = Vec::new();
    for fixture in &fixtures {
        let file = Path::new(&index_root)
            .join(".")
            .join(format!("{}.tmd", fixture.name));
        let args: Vec<OsString> = vec![
            "json".into(),
            "--root".into(),
            root.clone().into(),
            file.into(),
        ];
        let result = typemark(
            &args,
            Options {
                cwd: Some(&conformance_dir()),
                ..Options::default()
            },
        );
        if result.stdout != fixture.expected_json() || result.status != fixture.expected_status() {
            failed.push(fixture.name.clone());
        }
    }
    assert!(
        failed.is_empty(),
        "differ with an explicit root: {failed:?}"
    );
}

/// A bare file name has the current directory as its root.
#[test]
fn bare_file_name_uses_the_current_directory() {
    let mut failed = Vec::new();
    for fixture in with_file_system() {
        let args = ["json".to_string(), format!("{}.tmd", fixture.name)];
        let result = typemark(
            &args,
            Options {
                cwd: Some(&fixture_dir()),
                ..Options::default()
            },
        );
        if result.stdout != fixture.expected_json() {
            failed.push(fixture.name.clone());
        }
    }
    assert!(failed.is_empty(), "differ from a bare name: {failed:?}");
}

/// With a root above the fixture directory, the source file's directory is
/// `fixtures` below it. Outputs without a reference that leaves the fixture
/// directory are unchanged; references that left it may now resolve.
#[test]
fn root_above_the_file_resolves_from_its_directory() {
    let root = conformance_dir();
    let mut failed = Vec::new();
    for fixture in with_file_system() {
        let args: Vec<OsString> = vec![
            "json".into(),
            "--root".into(),
            root.clone().into(),
            fixture.input().into(),
        ];
        let result = run(&args);
        let expected = fixture.expected_json();
        let before = outside_root(&expected);
        if before.is_empty() {
            if result.stdout != expected {
                failed.push(format!("{}: output changed", fixture.name));
            }
        } else if !outside_root(&result.stdout)
            .iter()
            .all(|r| before.contains(r))
        {
            failed.push(format!("{}: new reference-outside-root", fixture.name));
        }
    }
    assert!(failed.is_empty(), "{failed:#?}");

    // At least one REF-3 fixture leaves its own directory by one level only,
    // which stays inside the higher root.
    let changed = rule_fixtures("REF-3", "invalid")
        .into_iter()
        .filter(|f| f.file_system)
        .any(|f| {
            let args: Vec<OsString> = vec![
                "json".into(),
                "--root".into(),
                root.clone().into(),
                f.input().into(),
            ];
            outside_root(&run(&args).stdout).len() < outside_root(&f.expected_json()).len()
        });
    assert!(changed, "a higher root changes some REF-3 result");
}

#[test]
fn file_outside_the_root_is_an_error() {
    let fixture = &fixtures()[0];
    let images = fixture_dir().join("images");
    assert!(images.is_dir(), "the fixture directory has images/");
    for command in ["check", "json", "html"] {
        let args: Vec<OsString> = vec![
            command.into(),
            "--root".into(),
            images.clone().into(),
            fixture.input().into(),
        ];
        let result = run(&args);
        assert_eq!(result.status, 2, "{command}");
        assert!(result.stdout.is_empty(), "{command}");
        assert!(
            result.stderr_text().contains("is outside the root"),
            "{command}: {}",
            result.stderr_text()
        );
    }
}

/// A root given through a symbolic link still contains the files it really
/// contains, and a file reached through one is still inside the real root.
#[cfg(unix)]
#[test]
fn root_through_a_symbolic_link() {
    let tmp = Path::new(env!("CARGO_TARGET_TMPDIR")).join("root-through-a-link");
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    let link = tmp.join("fixtures");
    std::os::unix::fs::symlink(fixture_dir(), &link).unwrap();
    let fixtures = rule_fixtures("REF-4", "valid");
    assert!(fixtures.iter().any(|f| f.file_system));
    for fixture in fixtures.iter().filter(|f| f.file_system) {
        let through_link = link.join(format!("{}.tmd", fixture.name));
        for (root, file) in [
            (link.clone(), fixture.input()),
            (fixture_dir(), through_link),
        ] {
            let args: Vec<OsString> =
                vec!["json".into(), "--root".into(), root.into(), file.into()];
            let result = run(&args);
            assert_eq!(result.status, 0, "{}", result.stderr_text());
            assert_eq!(result.stdout, fixture.expected_json(), "{}", fixture.name);
        }
    }
}
