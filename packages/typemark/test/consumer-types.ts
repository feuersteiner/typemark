// Type-level tests from a consumer's side. This file is only compiled
// (`npm run check`, and before `npm test`), with strict settings: it fails to
// compile if the declared types are wrong in a way a consumer would notice.
// It imports the package by name, as a consumer does.

import { html, htmlFile, isValid, parse, parseFile, RootError, TypemarkError } from "typemark";
import type * as tm from "typemark";

/** Whether two types are identical. */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/** Compiles only for `true`. */
type Expect<T extends true> = T;
/** Whether every `A` is a `B`. */
type Assignable<A, B> = [A] extends [B] ? true : false;
type IsAny<T> = 0 extends 1 & T ? true : false;

// The functions.
export type Functions = [
  Expect<Equal<typeof parse, (source: tm.Source) => tm.Typemark>>,
  Expect<Equal<typeof parseFile, (file: string | tm.FileUrl, options?: tm.FileOptions) => tm.Typemark>>,
  Expect<Equal<typeof html, (source: tm.Source) => string | null>>,
  Expect<Equal<typeof htmlFile, (file: string | tm.FileUrl, options?: tm.FileOptions) => string | null>>,
  Expect<Equal<typeof isValid, (typemark: tm.Typemark) => boolean>>,
  Expect<Equal<tm.Source, string | Uint8Array>>,
  Expect<Equal<tm.FileOptions, { readonly root?: string | tm.FileUrl }>>,
  // A URL object is a FileUrl.
  Expect<Assignable<URL, tm.FileUrl>>,
  Expect<Assignable<RootError, Error>>,
  Expect<Assignable<TypemarkError, Error>>,
  Expect<Equal<TypemarkError["reason"], tm.TypemarkErrorReason>>,
  Expect<Equal<tm.TypemarkErrorReason, "input-too-large" | "core-failed" | "output-too-large" | "nested-call">>,
];

// The output object is the JSON tree and the diagnostics, nothing else.
export type Output = [
  Expect<Equal<keyof tm.Typemark, "document" | "diagnostics">>,
  Expect<Equal<tm.Typemark["document"], tm.Document>>,
  Expect<Equal<tm.Typemark["diagnostics"], tm.Diagnostic[]>>,
];

// Numbers are strings: no member of any node, range or diagnostic is a
// number, and none is `any`.
type NumberOrAnyMembers<T> = T extends unknown
  ? { [K in keyof T]-?: IsAny<T[K]> extends true ? K : number extends T[K] ? K : never }[keyof T]
  : never;
export type Strings = [
  Expect<Equal<NumberOrAnyMembers<tm.Node | tm.Range | tm.Diagnostic | tm.Typemark>, never>>,
  Expect<Equal<tm.Range["start"], string>>,
  Expect<Equal<tm.Range["end"], string>>,
  Expect<Equal<tm.Section["depth"], "1" | "2" | "3" | "4" | "5" | "6">>,
  Expect<Equal<tm.Image["width"], string | null>>,
  Expect<Equal<tm.NumberValue["value"], string>>,
  Expect<Assignable<number, tm.Range["start"]> extends false ? true : false>,
];

// Every node has a `type` and a `range`.
type WithoutTypeOrRange<T> = T extends { type: string; range: tm.Range } ? never : T;
export type Nodes = [Expect<Equal<WithoutTypeOrRange<tm.Node>, never>>];

// Diagnostic codes are the codes of spec/diagnostics.json, not any string.
export type Codes = [
  Expect<Equal<tm.Diagnostic["code"], tm.DiagnosticCode>>,
  Expect<Equal<string extends tm.DiagnosticCode ? true : false, false>>,
  Expect<Assignable<"missing-title" | "reference-check-incomplete" | "pipe-table", tm.DiagnosticCode>>,
  Expect<Equal<tm.Diagnostic["severity"], "error" | "warning">>,
];

// Where nodes may appear.
export type Positions = [
  Expect<Equal<tm.Document["children"][number], tm.Section | tm.Frontmatter | tm.Block>>,
  Expect<Equal<tm.Section["children"][number], tm.Section | tm.Block>>,
  Expect<Equal<tm.Section["heading"], tm.Heading>>,
  Expect<Equal<tm.Section["fields"], tm.Field[] | null>>,
  Expect<Equal<tm.Paragraph["children"][number], tm.Inline>>,
  Expect<Equal<tm.BlockQuote["children"][number], tm.Block>>,
  Expect<Equal<tm.List["children"][number], tm.ListItem>>,
  Expect<Equal<tm.MarkdownValue["children"][number], tm.Inline>>,
  Expect<Equal<tm.Field["value"]["type"], "text-value" | "markdown-value" | "number-value" | "boolean-value" | "link" | "image" | "invalid-value">>,
  Expect<Assignable<tm.Layout | tm.Schema | tm.TypeName | tm.ListMode, tm.Property["value"]>>,
  Expect<Assignable<tm.Section, tm.Inline> extends false ? true : false>,
  Expect<Assignable<tm.Inline, tm.Block> extends false ? true : false>,
  Expect<Equal<"extra" extends keyof tm.Text ? true : false, false>>,
];

/** Compiles only when every case is handled. */
function unreachable(value: never): never {
  throw new Error(`unexpected ${JSON.stringify(value)}`);
}

// An exhaustive switch over every node type compiles: the union is
// discriminated by `type`. A missing or unknown case fails to compile.
export function describeNode(node: tm.Node): string {
  switch (node.type) {
    case "document":
      return `document of ${node.children.length}`;
    case "frontmatter":
      return node.value;
    case "section":
      return `${node.depth} ${node.title} ${node.heading.depth} ${node.properties.length} ${node.fields?.length ?? "-"}`;
    case "heading":
      return node.depth;
    case "property":
      return `${node.name}: ${node.value.type}`;
    case "field":
      return `${node.name}: ${node.value.type}`;
    case "paragraph":
    case "markdown-value":
    case "italic":
    case "bold":
    case "underline":
      return node.children.map((child) => child.type).join();
    case "block-quote":
      return node.children.map((child) => child.type).join();
    case "list":
      return node.ordered ? `ordered from ${node.start}` : `bullets, ${node.mode ?? "plain"}, ${node.tight}`;
    case "list-item":
      return String(node.checked);
    case "code-block":
      return `${node.info ?? ""}${node.value}`;
    case "thematic-break":
    case "soft-break":
    case "hard-break":
      return node.range.start;
    case "html-block":
    case "html-inline":
    case "text":
    case "code":
    case "text-value":
    case "number-value":
    case "type-name":
      return node.value;
    case "definition":
      return `${node.label} ${node.destination} ${node.title ?? ""}`;
    case "link":
      return `${node.destination} ${node.title ?? ""}`;
    case "image":
      return `${node.src} ${node.alt ?? ""} ${node.width ?? ""} ${node.height ?? ""}`;
    case "boolean-value":
      return node.value ? "true" : "false";
    case "schema":
      return node.fields.map((f) => `${f.name}${f.optional ? "?" : ""}(${f.fieldType} ${f.rules.join(" ")})`).join();
    case "field-declaration":
      return node.fieldType;
    case "layout":
      return describeLayout(node);
    case "list-mode":
      return node.value;
    case "invalid-value":
      return node.raw;
    default:
      return unreachable(node);
  }
}

// A grid layout has its dimensions; a row or column has none.
function describeLayout(layout: tm.Layout): string {
  if (layout.mode === "grid") {
    const columns: string = layout.columns;
    const rows: string = layout.rows;
    return `${columns}x${rows}`;
  }
  const none: null = layout.columns;
  return `${layout.mode} ${String(none)} ${String(layout.rows satisfies null)}`;
}

// An ordered list has a start; a bullet list has none.
export function listStart(list: tm.List): string {
  if (list.ordered) {
    const start: string = list.start;
    return start;
  }
  const none: null = list.start;
  return String(none);
}

// Diagnostic codes switch exhaustively too.
export function severityOf(diagnostic: tm.Diagnostic): "error" | "warning" {
  switch (diagnostic.severity) {
    case "error":
    case "warning":
      return diagnostic.severity;
    default:
      return unreachable(diagnostic.severity);
  }
}

// What a consumer writes.
export function usage(): void {
  const typemark = parse("# Title\n");
  const fromFile = parseFile("notes.tmd", { root: new URL("file:///notes/") });
  const page: string | null = html(new Uint8Array([35, 32, 84, 10]));
  const pageFromFile: string | null = htmlFile("notes.tmd", { root: "." });
  for (const node of typemark.document.children) describeNode(node);
  if (!isValid(fromFile)) {
    for (const d of fromFile.diagnostics) {
      const where: string = `${d.range.start}-${d.range.end}`;
      void `${where} ${d.code} ${d.message} ${d.related.length} ${page} ${pageFromFile}`;
    }
  }
}
