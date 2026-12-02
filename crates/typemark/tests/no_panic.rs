//! A deterministic, stable-toolchain counterpart of the fuzz targets: every
//! prefix and many seeded mutations of every conformance fixture parse
//! without panicking and satisfy the output invariants, with and without a
//! file system. Also checks a few inputs that are pathological for naive
//! Markdown parsers.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use typemark::{Options, References};

#[path = "support/invariants.rs"]
mod invariants;

fn fixture_inputs() -> Vec<Vec<u8>> {
    let dir: PathBuf =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/conformance/fixtures");
    let mut names: Vec<PathBuf> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "tmd"))
        .collect();
    names.sort();
    names
        .into_iter()
        .map(|p| std::fs::read(p).unwrap())
        .collect()
}

fn parse_both(input: &[u8]) {
    let parsed = typemark::parse(input, &Options::default());
    invariants::check(&parsed);
    let directory = vec!["docs".to_string()];
    let files = |path: &[&str]| path.len() % 2 == 0;
    let options = Options {
        references: References::Checked {
            directory: &directory,
            files: &files,
        },
    };
    invariants::check(&typemark::parse(input, &options));
}

/// xorshift64*, so that the mutations are the same on every run.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn below(&mut self, n: usize) -> usize {
        if n == 0 {
            0
        } else {
            (self.next() % n as u64) as usize
        }
    }
}

const TOKENS: &[&[u8]] = &[
    b"\n",
    b"\r\n",
    b"\r",
    b"\t",
    b"    ",
    b"# ",
    b"## ",
    b"###### ",
    b"@",
    b"@items: card",
    b"@card: title(text) desc(markdown)",
    b"@table: title(text) n(number unique)",
    b"@layout: grid(1, 1)",
    b"@list: radio",
    b"@list: check",
    b"- [x] ",
    b"- [ ] ",
    b"1. ",
    b"> ",
    b"- ",
    b"* ",
    b"+ ",
    b"```",
    b"~~~",
    b"---",
    b"===",
    b"***",
    b"**",
    b"__",
    b"++",
    b"*",
    b"_",
    b"`",
    b"[",
    b"]",
    b"](",
    b")",
    b"![",
    b"<",
    b">",
    b"<!--",
    b"-->",
    b"<div>",
    b"&amp;",
    b"&#",
    b"\\",
    b"|",
    b"| --- |",
    b"[x]: ",
    b"https://",
    b"mailto:a@b",
    b"../",
    b"%20",
    b"\xff",
    b"\xe2\x82",
    b"\0",
    b"\xef\xbb\xbf",
    b"\xc3\xa9",
];

fn mutate(rng: &mut Rng, input: &[u8], other: &[u8]) -> Vec<u8> {
    let mut v = input.to_vec();
    for _ in 0..1 + rng.below(4) {
        let at = rng.below(v.len() + 1);
        match rng.below(6) {
            0 if !v.is_empty() => {
                let i = rng.below(v.len());
                v[i] = rng.next() as u8;
            }
            1 => {
                let t = TOKENS[rng.below(TOKENS.len())];
                v.splice(at..at, t.iter().copied());
            }
            2 if !v.is_empty() => {
                let end = (at + rng.below(16)).min(v.len());
                v.drain(at.min(end)..end);
            }
            3 if !v.is_empty() => {
                let start = rng.below(v.len());
                let end = (start + rng.below(32)).min(v.len());
                let chunk = v[start..end].to_vec();
                v.splice(at..at, chunk);
            }
            4 if !other.is_empty() => {
                let start = rng.below(other.len());
                let end = (start + rng.below(64)).min(other.len());
                v.splice(at..at, other[start..end].iter().copied());
            }
            _ => {
                let t = TOKENS[rng.below(TOKENS.len())];
                let at = rng.below(v.len() + 1);
                v.splice(at..at, t.iter().copied().chain(std::iter::once(b'\n')));
            }
        }
    }
    v
}

#[test]
fn prefixes_of_every_fixture() {
    for input in fixture_inputs() {
        // Every prefix of ordinary fixtures; for the few large ones a stride
        // keeps the total cost from growing with the square of their size.
        let stride = (input.len() / 2000).max(1);
        for end in (0..=input.len()).step_by(stride).chain([input.len()]) {
            parse_both(&input[..end]);
        }
    }
}

#[test]
fn mutations_of_every_fixture() {
    let inputs = fixture_inputs();
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    for (k, input) in inputs.iter().enumerate() {
        let other = &inputs[(k * 7 + 3) % inputs.len()];
        for _ in 0..60 {
            let m = mutate(&mut rng, input, other);
            parse_both(&m);
        }
    }
}

type Case = (&'static str, Box<dyn Fn(usize) -> Vec<u8>>);

fn doc(body: Vec<u8>) -> Vec<u8> {
    [b"# T\n\n".to_vec(), body].concat()
}

fn pathological_cases() -> Vec<Case> {
    let tower = || format!("{}a{}", "*".repeat(130), "*".repeat(130)).into_bytes();
    vec![
        ("nested brackets", Box::new(|n| b"[".repeat(n))),
        ("nested images", Box::new(|n| b"![".repeat(n))),
        ("unclosed links", Box::new(|n| b"[a](".repeat(n))),
        (
            "link openers and links",
            Box::new(|n| [b"[".repeat(n), b"[a](b)".repeat(n)].concat()),
        ),
        ("emphasis openers", Box::new(|n| b"*a ".repeat(n))),
        ("alternating emphasis", Box::new(|n| b"*_".repeat(n))),
        ("underline openers", Box::new(|n| b"++a ".repeat(n))),
        // Each link after unmatched delimiters processes emphasis above its
        // own opener only (review finding).
        (
            "unmatched emphasis before links",
            Box::new(|n| doc([b"*a ".repeat(n), b"[x](y) ".repeat(n)].concat())),
        ),
        (
            "emphasis and links interleaved",
            Box::new(|n| doc(b"a*b [x](https://e.example) ".repeat(n))),
        ),
        // A bracket refused by the inline height limit (MD-15) does not
        // rescan the nodes after it.
        (
            "brackets refused by the height limit",
            Box::new(move |n| doc([b"![".repeat(n), tower(), b"](x)".repeat(n)].concat())),
        ),
        (
            "delimiters refused by the height limit",
            Box::new(move |n| doc([b"*a ".repeat(n), tower(), b" b*".repeat(n)].concat())),
        ),
        (
            "backtick runs",
            Box::new(|n| {
                (0..n / 4)
                    .flat_map(|i| [b"`".repeat(1 + i % 50), b" x ".to_vec()].concat())
                    .collect()
            }),
        ),
        ("unclosed comments", Box::new(|n| b"<!-- ".repeat(n))),
        ("unclosed declarations", Box::new(|n| b"<!A ".repeat(n))),
        (
            "unclosed processing instructions",
            Box::new(|n| b"<? ".repeat(n)),
        ),
        ("unclosed cdata", Box::new(|n| b"<![CDATA[ ".repeat(n))),
        ("nested block quotes", Box::new(|n| b">".repeat(n))),
        (
            "deep quotes on many lines",
            Box::new(|n| {
                doc(format!("{} a\n", ">".repeat(64))
                    .repeat(n / 10)
                    .into_bytes())
            }),
        ),
        (
            "nested lists",
            Box::new(|n| {
                (0..n / 4)
                    .flat_map(|i| [b" ".repeat(i % 100), b"- a\n".to_vec()].concat())
                    .collect()
            }),
        ),
        (
            "many definitions",
            Box::new(|n| {
                (0..n)
                    .flat_map(|i| format!("[l{i}]: u\n").into_bytes())
                    .collect()
            }),
        ),
        (
            "many references",
            Box::new(|n| doc([b"[a] ".repeat(n), b"\n\n[a]: b\n".to_vec()].concat())),
        ),
        (
            "property lines",
            Box::new(|n| [b"# T\n".to_vec(), b"@a: b\n".repeat(n)].concat()),
        ),
        (
            "many sections",
            Box::new(|n| {
                (0..n)
                    .flat_map(|i| format!("{} s\n", "#".repeat(1 + i % 6)).into_bytes())
                    .collect()
            }),
        ),
        (
            "long table",
            Box::new(|n| {
                let rows: Vec<u8> = (0..n / 4)
                    .flat_map(|i| format!("### r{i}\n@n: {i}\n\n").into_bytes())
                    .collect();
                doc([
                    b"## R\n@table: title(text) n(number unique)\n\n".to_vec(),
                    rows,
                ]
                .concat())
            }),
        ),
        // Wide schemas: field lookups are by name, not by scanning the schema.
        (
            "wide collection schema",
            Box::new(|n| {
                let fields: String = (0..n / 8).map(|i| format!(" f{i}(text unique)")).collect();
                let props: String = (0..n / 8).map(|i| format!("@f{i}: v\n")).collect();
                doc(format!(
                    "## C\n@items: c\n@c: title(text){fields}\n\n### A\n{props}\n### B\n{props}"
                )
                .into_bytes())
            }),
        ),
        (
            "wide table schema",
            Box::new(|n| {
                let fields: String = (0..n / 8).map(|i| format!(" f{i}(text)")).collect();
                let props: String = (0..n / 8).map(|i| format!("@f{i}: v\n")).collect();
                doc(
                    format!("## C\n@table: title(text){fields}\n\n### A\n{props}\n### B\n{props}")
                        .into_bytes(),
                )
            }),
        ),
        (
            "many rules",
            Box::new(|n| {
                doc(
                    format!("## C\n@items: c\n@c: title(text {})\n", "kebab ".repeat(n))
                        .into_bytes(),
                )
            }),
        ),
        ("long line", Box::new(|n| b"a".repeat(10 * n))),
    ]
}

fn time(input: &[u8]) -> Duration {
    (0..2)
        .map(|_| {
            let start = Instant::now();
            let parsed = typemark::parse(input, &Options::default());
            let _ = parsed.to_json();
            let _ = parsed.to_html();
            start.elapsed()
        })
        .min()
        .unwrap_or_default()
}

/// Inputs that make naive implementations quadratic or worse stay linear:
/// four times the input takes well under sixteen times as long. The slack for
/// tiny timings and the absolute bound keep slow machines and debug builds
/// from failing spuriously.
#[test]
fn pathological_inputs_are_linear() {
    let n = 5_000;
    for (name, make) in pathological_cases() {
        let small = time(&make(n));
        let large = time(&make(4 * n));
        assert!(large < Duration::from_secs(20), "{name} took {large:?}");
        assert!(
            large <= small * 10 + Duration::from_millis(30),
            "{name} is not linear: {small:?} at n = {n}, {large:?} at 4n"
        );
    }
}

/// Nesting is limited, so even absurdly deep input fits the 1 MiB stack of a
/// default WASM build, in a debug build, through every recursive walk.
#[test]
fn deep_nesting_fits_a_small_stack() {
    let n = 5_000;
    let doc = |body: Vec<u8>| [b"# T\n\n".to_vec(), body].concat();
    let cases: Vec<Vec<u8>> = vec![
        doc([b"> ".repeat(n), b"a\n".to_vec()].concat()),
        doc([b"- ".repeat(n), b"a\n".to_vec()].concat()),
        doc((0..300)
            .flat_map(|i| [b"   ".repeat(i), b"1. a\n".to_vec()].concat())
            .collect()),
        doc([b"**".repeat(n), b"a".to_vec(), b"**".repeat(n)].concat()),
        doc([b"*a ".repeat(n), b"b".to_vec(), b" c*".repeat(n)].concat()),
        doc([b"++a ".repeat(n), b"b".to_vec(), b" c++".repeat(n)].concat()),
        doc([b"[".repeat(n), b"a".to_vec(), b"](b)".repeat(n)].concat()),
        doc([b"![".repeat(n), b"a".to_vec(), b"](b)".repeat(n)].concat()),
        doc([b"> - ".repeat(n), b"**[*a*](b)**\n".to_vec()].concat()),
    ];
    std::thread::Builder::new()
        .stack_size(1 << 20)
        .spawn(move || {
            for input in cases {
                parse_both(&input);
            }
        })
        .unwrap()
        .join()
        .unwrap();
}
