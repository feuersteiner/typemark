# Test data

## `commonmark-0.31.2.json`

The 652 examples of the [CommonMark Spec 0.31.2](https://spec.commonmark.org/0.31.2/), one object per example with `example`, `section`, `markdown` and `html`. It was extracted from `spec.txt` of the `commonmark-spec` npm package, version 0.31.2, with that package's own example extractor, and the spec's `→` tab markers replaced by tab characters, as the spec's `spec_tests.py` does.

The CommonMark Spec is copyright John MacFarlane and licensed under the [Creative Commons Attribution-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-sa/4.0/). This file is a copy of its examples, used unchanged as test data; that licence, not the repository's MIT licence, applies to it.

`src/commonmark_tests.rs` runs every example against the Markdown layer alone, before the Typemark-specific steps, as section 14 of `spec/typemark.md` recommends.
