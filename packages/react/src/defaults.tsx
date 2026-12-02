// The default components: the HTML mapping of spec section 17, element for
// element. Whitespace between elements comes from the renderer, so each
// component writes only its own elements. Text is always passed to React as
// text, which escapes it; no component turns document text into markup.

import { createElement } from "react";
import { language } from "./mapping.js";
import type { ComponentProps, Components } from "./types.js";

type Props<K extends keyof ComponentProps> = ComponentProps[K];

function Document({ children }: Props<"document">) {
  return <article className="typemark-document">{children}</article>;
}

function Frontmatter({ node }: Props<"frontmatter">) {
  return node.value;
}

function Section({ children }: Props<"section">) {
  return <section className="typemark-section">{children}</section>;
}

function Heading({ node, children }: Props<"heading">) {
  return createElement(`h${node.depth}`, { className: "typemark-heading" }, children);
}

function Property({ node, children }: Props<"property">) {
  return (
    <>
      <dt className="typemark-property-name">{node.name}</dt>
      {"\n"}
      <dd className="typemark-property-value">{children}</dd>
    </>
  );
}

function Field({ children }: Props<"field">) {
  return children;
}

function TextValue({ node }: Props<"text-value">) {
  return node.value;
}

function MarkdownValue({ children }: Props<"markdown-value">) {
  return children;
}

function NumberValue({ node }: Props<"number-value">) {
  return node.value;
}

function BooleanValue({ node }: Props<"boolean-value">) {
  return node.value ? "true" : "false";
}

function TypeName(_: Props<"type-name">) {
  return null;
}

function Schema(_: Props<"schema">) {
  return null;
}

function FieldDeclaration({ node }: Props<"field-declaration">) {
  return <th className="typemark-table-header">{node.name}</th>;
}

function Layout({ node, children }: Props<"layout">) {
  return node.mode === "grid" ? (
    <div className="typemark-grid" data-columns={node.columns} data-rows={node.rows}>
      {children}
    </div>
  ) : (
    <div className={`typemark-${node.mode}`}>{children}</div>
  );
}

function ListMode(_: Props<"list-mode">) {
  return null;
}

function InvalidValue({ node }: Props<"invalid-value">) {
  return node.raw;
}

function Paragraph({ tight, children }: Props<"paragraph">) {
  return tight ? children : <p className="typemark-paragraph">{children}</p>;
}

function ThematicBreak(_: Props<"thematic-break">) {
  return <hr className="typemark-thematic-break" />;
}

function BlockQuote({ children }: Props<"block-quote">) {
  return <blockquote className="typemark-block-quote">{children}</blockquote>;
}

function List({ node, children }: Props<"list">) {
  if (!node.ordered) return <ul className="typemark-list">{children}</ul>;
  return (
    <ol className="typemark-list" start={node.start === "1" ? undefined : Number(node.start)}>
      {children}
    </ol>
  );
}

function ListItem({ children }: Props<"list-item">) {
  return <li className="typemark-list-item">{children}</li>;
}

function CodeBlock({ node }: Props<"code-block">) {
  return (
    <pre className="typemark-code-block" data-language={language(node.info) ?? undefined}>
      <code className="typemark-code-block-content">{node.value}</code>
    </pre>
  );
}

function HtmlBlock({ node }: Props<"html-block">) {
  return node.value;
}

function Definition(_: Props<"definition">) {
  return null;
}

function Text({ node }: Props<"text">) {
  return node.value;
}

function SoftBreak(_: Props<"soft-break">) {
  return "\n";
}

function HardBreak(_: Props<"hard-break">) {
  return (
    <>
      <br className="typemark-hard-break" />
      {"\n"}
    </>
  );
}

function Code({ node }: Props<"code">) {
  return <code className="typemark-code">{node.value}</code>;
}

function Italic({ children }: Props<"italic">) {
  return <em className="typemark-italic">{children}</em>;
}

function Bold({ children }: Props<"bold">) {
  return <strong className="typemark-bold">{children}</strong>;
}

function Underline({ children }: Props<"underline">) {
  return <u className="typemark-underline">{children}</u>;
}

function Link({ node, rejected, children }: Props<"link">) {
  return (
    <a className="typemark-link" href={rejected ? undefined : node.destination} title={node.title ?? undefined}>
      {children}
    </a>
  );
}

function Image({ node, rejected }: Props<"image">) {
  return (
    <img
      className="typemark-image"
      src={rejected ? undefined : node.src}
      alt={node.alt ?? ""}
      width={node.width ?? undefined}
      height={node.height ?? undefined}
    />
  );
}

function HtmlInline({ node }: Props<"html-inline">) {
  return node.value;
}

function Properties({ children }: Props<"properties">) {
  return <dl className="typemark-properties">{children}</dl>;
}

function Table({ header, children }: Props<"table">) {
  return (
    <table className="typemark-table">
      {"\n"}
      <thead className="typemark-table-head">
        {"\n"}
        <tr className="typemark-table-row">
          {"\n"}
          {header}
        </tr>
        {"\n"}
      </thead>
      {"\n"}
      <tbody className="typemark-table-body">
        {"\n"}
        {children}
      </tbody>
      {"\n"}
    </table>
  );
}

function TableRow({ children }: Props<"table-row">) {
  return <tr className="typemark-table-row">{children}</tr>;
}

function TableCell({ children }: Props<"table-cell">) {
  return <td className="typemark-table-cell">{children}</td>;
}

function Task({ node, list }: Props<"task">) {
  return (
    <>
      <input className="typemark-task" type={list.mode === "radio" ? "radio" : "checkbox"} defaultChecked={node.checked === true} disabled />
      {" "}
    </>
  );
}

/** The default component of every name, which together render the HTML of spec section 17. */
export const defaultComponents: Components = {
  document: Document,
  frontmatter: Frontmatter,
  section: Section,
  heading: Heading,
  property: Property,
  field: Field,
  "text-value": TextValue,
  "markdown-value": MarkdownValue,
  "number-value": NumberValue,
  "boolean-value": BooleanValue,
  "type-name": TypeName,
  schema: Schema,
  "field-declaration": FieldDeclaration,
  layout: Layout,
  "list-mode": ListMode,
  "invalid-value": InvalidValue,
  paragraph: Paragraph,
  "thematic-break": ThematicBreak,
  "block-quote": BlockQuote,
  list: List,
  "list-item": ListItem,
  "code-block": CodeBlock,
  "html-block": HtmlBlock,
  definition: Definition,
  text: Text,
  "soft-break": SoftBreak,
  "hard-break": HardBreak,
  code: Code,
  italic: Italic,
  bold: Bold,
  underline: Underline,
  link: Link,
  image: Image,
  "html-inline": HtmlInline,
  properties: Properties,
  table: Table,
  "table-row": TableRow,
  "table-cell": TableCell,
  task: Task,
};
