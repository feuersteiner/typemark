//! Completion in each supported context, and nothing elsewhere.

use serde_json::{json, Value};

use super::client::{apply_edits, pos, Server};

struct Session {
    server: Server,
    count: usize,
}

impl Session {
    fn new() -> Session {
        Session {
            server: Server::full(&[]),
            count: 0,
        }
    }

    /// The completion items at the position of `|` in `text`, which is
    /// removed; the text must have one line ending kind, LF.
    fn at(&mut self, text: &str) -> (String, Vec<Value>) {
        let cursor = text.find('|').expect("a cursor");
        let text = text.replacen('|', "", 1);
        let before = &text[..cursor];
        let line = before.matches('\n').count();
        let character = before
            .rsplit('\n')
            .next()
            .unwrap()
            .chars()
            .map(char::len_utf16)
            .sum::<usize>();
        self.count += 1;
        let uri = format!("untitled:completion-{}", self.count);
        self.server.open(&uri, &text);
        let items = self.server.result(
            "textDocument/completion",
            json!({ "textDocument": { "uri": uri }, "position": pos(line, character) }),
        );
        let items = items.as_array().expect("a list of items").clone();
        for item in &items {
            // Every edit stays on the cursor's line and contains the cursor.
            let r = &item["textEdit"]["range"];
            assert_eq!(r["start"]["line"], line, "{item}");
            assert_eq!(r["end"]["line"], line, "{item}");
            assert!(r["start"]["character"].as_u64().unwrap() as usize <= character);
            assert!(r["end"]["character"].as_u64().unwrap() as usize >= character);
        }
        (text, items)
    }

    fn labels(&mut self, text: &str) -> Vec<String> {
        self.at(text)
            .1
            .iter()
            .map(|i| i["label"].as_str().unwrap().to_string())
            .collect()
    }

    /// The text after applying the item with this label.
    fn apply(&mut self, text: &str, label: &str) -> String {
        let (text, items) = self.at(text);
        let item = items
            .iter()
            .find(|i| i["label"] == label)
            .unwrap_or_else(|| panic!("{label} is offered: {items:?}"));
        apply_edits(&text, &[item["textEdit"].clone()])
    }

    /// The codes of a text's diagnostics.
    fn codes(&mut self, text: &str) -> Vec<String> {
        self.count += 1;
        let uri = format!("untitled:check-{}", self.count);
        self.server
            .open(&uri, text)
            .iter()
            .map(|d| d["code"].as_str().unwrap().to_string())
            .collect()
    }
}

const CARDS: &str = "# Doc\n\n## Cards\n@items: card\n@card: title(text) price(number) done?(boolean) desc?(markdown)\n\n### One\n";

#[test]
fn property_names_by_role() {
    let mut s = Session::new();
    // Document role: `author` and the structural names; never the reserved
    // names.
    assert_eq!(
        s.labels("# Doc\n@|"),
        ["author", "items", "layout", "table", "list"]
    );
    // A name being typed, after another property: used names are left out.
    assert_eq!(
        s.labels("# Doc\n@author: Ada\n@la|"),
        ["items", "layout", "table", "list"]
    );
    // Plain role: only structural names.
    assert_eq!(
        s.labels("# Doc\n\n## Part\n@|"),
        ["items", "layout", "table", "list"]
    );
    // Item role: the declared fields not supplied yet (never title or desc),
    // then structural names.
    assert_eq!(
        s.labels(&format!("{CARDS}@price: 3\n@|")),
        ["done", "items", "layout", "table", "list"]
    );
    // Row role: only the declared fields, no structural names (TBL-1).
    assert_eq!(
        s.labels("# Doc\n\n## Stock\n@table: title(text) qty(number) note?(text)\n\n### Pens\n@|"),
        ["qty", "note"]
    );
    // Depth 6: no `items` or `table` (SCH-6).
    assert_eq!(
        s.labels("# A\n## B\n### C\n#### D\n##### E\n###### F\n@|"),
        ["layout", "list"]
    );
    // `table` excludes the others and the others exclude `table` (SCH-7).
    assert_eq!(s.labels("# Doc\n@table: title(text)\n@|"), ["author"]);
    assert_eq!(
        s.labels("# Doc\n@list: check\n@|"),
        ["author", "items", "layout"]
    );
    // The schema property a valid `@items` names, when it is missing.
    assert_eq!(
        s.labels("# Doc\n\n## Cards\n@items: card\n@|"),
        ["layout", "list", "card"]
    );
    // Without a colon the edit adds `: `; with one it replaces the name.
    let applied = s.apply("# Doc\n@au|", "author");
    assert_eq!(applied, "# Doc\n@author: ");
    let applied = s.apply("# Doc\n@au|: Ada\n", "author");
    assert_eq!(applied, "# Doc\n@author: Ada\n");
    assert_eq!(s.server.shutdown(), 0);
}

#[test]
fn grid_without_snippet_support() {
    let mut server = Server::start(json!({}), &[]);
    server.open("untitled:grid", "# Doc\n@layout: ");
    let items = server.result(
        "textDocument/completion",
        json!({ "textDocument": { "uri": "untitled:grid" }, "position": pos(1, 9) }),
    );
    let grid = items
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["label"] == "grid(x, y)")
        .expect("grid is offered")
        .clone();
    assert_eq!(grid["insertTextFormat"], 1);
    assert_eq!(grid["textEdit"]["newText"], "grid(2, 2)");
    assert_eq!(server.shutdown(), 0);
}

#[test]
fn a_name_keeps_the_value_written_after_it() {
    // The README's example: the name is judged without its value.
    let mut s = Session::new();
    assert_eq!(
        s.apply("# Doc\n@|author: Alice\n", "layout"),
        "# Doc\n@layout: Alice\n"
    );
    assert_eq!(s.server.shutdown(), 0);
}

#[test]
fn structural_and_boolean_values() {
    let mut s = Session::new();
    let (_, items) = s.at("# Doc\n@layout: |");
    let labels: Vec<&str> = items.iter().map(|i| i["label"].as_str().unwrap()).collect();
    assert_eq!(labels, ["row", "column", "grid(x, y)"]);
    // With snippet support the grid has tab stops.
    assert_eq!(items[2]["insertTextFormat"], 2);
    assert_eq!(items[2]["textEdit"]["newText"], "grid(${1:2}, ${2:2})");
    // Right after the colon the value gets its space.
    assert_eq!(s.apply("# Doc\n@list:|", "radio"), "# Doc\n@list: radio");
    // A value being typed is replaced as a whole.
    assert_eq!(
        s.apply("# Doc\n@layout: co|", "column"),
        "# Doc\n@layout: column"
    );
    // Values of a field declared boolean.
    assert_eq!(s.labels(&format!("{CARDS}@done: |")), ["true", "false"]);
    // A tab after the colon is whitespace like a space (ENC-4).
    assert_eq!(s.labels("# Doc\n@list:\t|"), ["check", "radio"]);
    assert_eq!(s.server.shutdown(), 0);
}

#[test]
fn schema_declarations() {
    let mut s = Session::new();
    let schema = "# Doc\n\n## Cards\n@items: card\n@card: ";
    // Field types; only `text` for `title` and `markdown` for `desc`.
    assert_eq!(s.labels(&format!("{schema}title(|")), ["text"]);
    assert_eq!(
        s.labels(&format!("{schema}title(text) desc?(|")),
        ["markdown"]
    );
    assert_eq!(
        s.labels(&format!("{schema}title(text) price(|")),
        ["text", "markdown", "number", "boolean", "link", "image"]
    );
    assert_eq!(
        s.labels(&format!("{schema}title(text) price(nu|")).len(),
        6,
        "the client filters by the typed prefix"
    );
    // Before rules already written, only the types they apply to.
    assert_eq!(
        s.labels(&format!("{schema}title(text) pic(| alt)")),
        ["image"]
    );
    assert_eq!(
        s.labels(&format!("{schema}title(text) n(| unique)")),
        ["text", "number", "boolean", "link", "image"]
    );
    // Rules that apply to the type and are not listed yet.
    assert_eq!(
        s.labels(&format!("{schema}title(text) pic(image alt |")),
        ["unique", "width", "height"]
    );
    assert_eq!(
        s.labels(&format!("{schema}title(text kebab |)")),
        ["unique"]
    );
    assert_eq!(
        s.labels(&format!("{schema}title(text) n(number\t|")),
        ["unique"]
    );
    assert!(s
        .labels(&format!("{schema}title(text) desc(markdown |"))
        .is_empty());
    assert!(s
        .labels(&format!("{schema}title(text) x(date |"))
        .is_empty());
    // New declarations: `title(text)` when missing, `desc` when missing.
    assert_eq!(
        s.labels(&format!("{schema}|")),
        ["title(text)", "desc(markdown)", "desc?(markdown)"]
    );
    assert_eq!(
        s.labels(&format!("{schema}title(text) |")),
        ["desc(markdown)", "desc?(markdown)"]
    );
    // `@table` values are schemas too.
    assert_eq!(
        s.labels("# Doc\n\n## Stock\n@table: title(text) qty(|"),
        ["text", "markdown", "number", "boolean", "link", "image"]
    );
    // An applied completion completes a valid schema.
    let applied = s.apply(&format!("{schema}|\n"), "title(text)");
    assert!(s.codes(&applied).is_empty(), "{applied:?}");
    assert_eq!(s.server.shutdown(), 0);
}

#[test]
fn nothing_outside_property_blocks() {
    let mut s = Session::new();
    for text in [
        // A paragraph, a heading, and a property-shaped line that is not in
        // a property block (PROP-1).
        "# Doc\n\nSome |text\n",
        "# Do|c\n",
        "# Doc\n\n@|\n",
        "|# Doc\n",
        // The value of an unknown property, a structural value in a row,
        // and a text field.
        "# Doc\n@author: |",
        "# Doc\n\n## Stock\n@table: title(text) qty(number)\n\n### Pens\n@layout: |",
        &format!("{CARDS}@price: |"),
        // After a complete value, and right after a schema's `)`.
        "# Doc\n@layout: row |",
        "# Doc\n\n## Cards\n@items: card\n@card: title(text)|",
        // Before the `@`.
        "# Doc\n|@author: Ada\n",
        // Where no field type can be valid: after whitespace that follows
        // `(` or before whitespace that precedes `)` (SCH-2), and in a
        // declaration whose name is already an error: an optional `title`
        // (SCH-3), a name declared before, a reserved name, no name.
        "# Doc\n@table: title( |)\n",
        "# Doc\n@table: title(| )\n",
        "# Doc\n@table: title?(|)\n",
        "# Doc\n@table: title(text) title(|)\n",
        "# Doc\n@table: title(text) items(|)\n",
        "# Doc\n@table: title(text) version(|)\n",
        "# Doc\n@table: (|)\n",
        // Before an identifier that is not a rule.
        "# Doc\n@table: title(text) x(| y)\n",
        // A rule where the declaration's name or other rules are already an
        // error, or where it would let a hidden error show.
        "# Doc\n@table: title(text) items(text |)\n",
        "# Doc\n@table: title?(text |)\n",
        "# Doc\n@table: title(text) a(text) a(text |)\n",
        "# Doc\n@table: title(text) x(text bogus |)\n",
        "# Doc\n@table: title(text) x(link alt |)\n",
        // A field type whose completion would let a later repeated
        // declaration show (the README's example).
        "# Doc\n@table: title(text) x(text) y(|) x(text)\n",
        // Values the line cannot hold: next to `@table`, a repeated
        // property, a structural property in a row.
        "# Doc\n@table: title(text)\n@layout: |",
        "# Doc\n@table: title(text)\n@list:|",
        "# Doc\n@layout: row\n@layout: |",
        "# Doc\n\n## T\n@table: title(text) n(number)\n\n### R\n@list: |",
        // No schema completion in a row.
        "# Doc\n\n## T\n@table: title(text) n(number)\n\n### R\n@table: title(|",
    ] {
        assert_eq!(s.at(text).1, Vec::<Value>::new(), "{text:?}");
    }
    assert_eq!(s.server.shutdown(), 0);
}
