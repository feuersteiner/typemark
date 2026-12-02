//! Parse arbitrary bytes with a file system, so that root resolution and
//! existence checks (REF-3, REF-4) run too. The first byte chooses the source
//! file's directory depth and which paths exist.
#![no_main]

use libfuzzer_sys::fuzz_target;
use typemark::{Options, References};

#[path = "../../tests/support/invariants.rs"]
mod invariants;

fuzz_target!(|data: &[u8]| {
    let (selector, input) = match data.split_first() {
        Some((&s, rest)) => (s, rest),
        None => (0, data),
    };
    let directory: Vec<String> = (0..selector % 4).map(|i| format!("d{i}")).collect();
    let files = move |path: &[&str]| path.len() % 2 == usize::from(selector & 0x10 != 0) || path.iter().any(|s| s.contains('.'));
    let options = Options {
        references: References::Checked {
            directory: &directory,
            files: &files,
        },
    };
    let parsed = typemark::parse(input, &options);
    invariants::check(&parsed);
});
