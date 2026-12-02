//! Parse, validate and serialise arbitrary bytes without a file system, and
//! check the output invariants.
#![no_main]

use libfuzzer_sys::fuzz_target;

#[path = "../../tests/support/invariants.rs"]
mod invariants;

fuzz_target!(|data: &[u8]| {
    let parsed = typemark::parse(data, &typemark::Options::default());
    invariants::check(&parsed);
});
