// The default components: the HTML mapping of spec section 17, element for
// element. Whitespace between elements comes from the renderer, so each
// component writes only its own elements. Text is always rendered as text,
// which Svelte escapes; no component turns document text into markup.

import Document from "./components/Document.svelte";
import Frontmatter from "./components/Frontmatter.svelte";
import Section from "./components/Section.svelte";
import Heading from "./components/Heading.svelte";
import Property from "./components/Property.svelte";
import Field from "./components/Field.svelte";
import TextValue from "./components/TextValue.svelte";
import MarkdownValue from "./components/MarkdownValue.svelte";
import NumberValue from "./components/NumberValue.svelte";
import BooleanValue from "./components/BooleanValue.svelte";
import TypeName from "./components/TypeName.svelte";
import Schema from "./components/Schema.svelte";
import FieldDeclaration from "./components/FieldDeclaration.svelte";
import Layout from "./components/Layout.svelte";
import ListMode from "./components/ListMode.svelte";
import InvalidValue from "./components/InvalidValue.svelte";
import Paragraph from "./components/Paragraph.svelte";
import ThematicBreak from "./components/ThematicBreak.svelte";
import BlockQuote from "./components/BlockQuote.svelte";
import List from "./components/List.svelte";
import ListItem from "./components/ListItem.svelte";
import CodeBlock from "./components/CodeBlock.svelte";
import HtmlBlock from "./components/HtmlBlock.svelte";
import Definition from "./components/Definition.svelte";
import Text from "./components/Text.svelte";
import SoftBreak from "./components/SoftBreak.svelte";
import HardBreak from "./components/HardBreak.svelte";
import Code from "./components/Code.svelte";
import Italic from "./components/Italic.svelte";
import Bold from "./components/Bold.svelte";
import Underline from "./components/Underline.svelte";
import Link from "./components/Link.svelte";
import Image from "./components/Image.svelte";
import HtmlInline from "./components/HtmlInline.svelte";
import Properties from "./components/Properties.svelte";
import Table from "./components/Table.svelte";
import TableRow from "./components/TableRow.svelte";
import TableCell from "./components/TableCell.svelte";
import Task from "./components/Task.svelte";
import type { Components } from "./types.js";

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
