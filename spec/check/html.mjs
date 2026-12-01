// The HTML mapping of spec/typemark.md section 17, applied to a JSON tree.
// The check uses it to confirm that every fixture's expected HTML is exactly
// the mapping of its expected tree. It renders only valid documents: a tree
// that still contains an error-recovery node throws.

const STRUCTURAL = new Set(["items", "layout", "table", "list"]);

export function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

export function renderHtml(result) {
  let out = "";
  const lit = (s) => {
    out += s;
  };
  const cr = () => {
    if (out.length > 0 && !out.endsWith("\n")) out += "\n";
  };

  const prop = (sec, name) => sec.properties.find((p) => p.name === name);

  const isStructural = (sec, p) => {
    if (STRUCTURAL.has(p.name)) return true;
    const items = prop(sec, "items");
    return Boolean(items && items.value.type === "type-name" && items.value.value === p.name);
  };

  const inline = (n) => {
    switch (n.type) {
      case "text":
        lit(escapeHtml(n.value));
        break;
      case "soft-break":
        lit("\n");
        break;
      case "hard-break":
        lit('<br class="typemark-hard-break" />\n');
        break;
      case "code":
        lit(`<code class="typemark-code">${escapeHtml(n.value)}</code>`);
        break;
      case "italic":
        lit('<em class="typemark-italic">');
        n.children.forEach(inline);
        lit("</em>");
        break;
      case "bold":
        lit('<strong class="typemark-bold">');
        n.children.forEach(inline);
        lit("</strong>");
        break;
      case "underline":
        lit('<u class="typemark-underline">');
        n.children.forEach(inline);
        lit("</u>");
        break;
      case "link":
        lit(`<a class="typemark-link" href="${escapeHtml(n.destination)}"`);
        if (n.title !== null) lit(` title="${escapeHtml(n.title)}"`);
        lit(">");
        n.children.forEach(inline);
        lit("</a>");
        break;
      case "image":
        lit(`<img class="typemark-image" src="${escapeHtml(n.src)}" alt="${escapeHtml(n.alt ?? "")}"`);
        if (n.title !== null) lit(` title="${escapeHtml(n.title)}"`);
        if (n.width !== null) lit(` width="${n.width}"`);
        if (n.height !== null) lit(` height="${n.height}"`);
        lit(" />");
        break;
      default:
        throw new Error(`cannot render inline ${n.type}`);
    }
  };

  const value = (v) => {
    switch (v.type) {
      case "text-value":
      case "number-value":
        lit(escapeHtml(v.value));
        break;
      case "boolean-value":
        lit(v.value ? "true" : "false");
        break;
      case "markdown-value":
        v.children.forEach(inline);
        break;
      case "link":
      case "image":
        inline(v);
        break;
      default:
        throw new Error(`cannot render value ${v.type}`);
    }
  };

  const taskInput = (item, mode) => {
    const type = mode === "radio" ? "radio" : "checkbox";
    lit(`<input class="typemark-task" type="${type}"${item.checked ? ' checked=""' : ""} disabled="" /> `);
  };

  // ctx: { tight: boolean, task: list-item | null, mode: string | null }
  const block = (n, ctx) => {
    switch (n.type) {
      case "paragraph": {
        const task = ctx.task;
        ctx.task = null;
        if (ctx.tight) {
          if (task) taskInput(task, ctx.mode);
          n.children.forEach(inline);
        } else {
          cr();
          lit('<p class="typemark-paragraph">');
          if (task) taskInput(task, ctx.mode);
          n.children.forEach(inline);
          lit("</p>");
          cr();
        }
        break;
      }
      case "heading":
        cr();
        lit(`<h${n.depth} class="typemark-heading">`);
        n.children.forEach(inline);
        lit(`</h${n.depth}>`);
        cr();
        break;
      case "thematic-break":
        cr();
        lit('<hr class="typemark-thematic-break" />');
        cr();
        break;
      case "code-block": {
        cr();
        lit('<pre class="typemark-code-block"');
        if (n.info !== null) {
          const lang = n.info.split(/[ \t\n]/)[0];
          if (lang !== "") lit(` data-language="${escapeHtml(lang)}"`);
        }
        lit(`><code class="typemark-code-block-content">${escapeHtml(n.value)}</code></pre>`);
        cr();
        break;
      }
      case "block-quote":
        cr();
        lit('<blockquote class="typemark-block-quote">');
        cr();
        n.children.forEach((c) => block(c, { tight: false, task: null, mode: null }));
        cr();
        lit("</blockquote>");
        cr();
        break;
      case "list":
        cr();
        if (n.ordered) {
          lit(`<ol class="typemark-list"${n.start !== "1" ? ` start="${n.start}"` : ""}>`);
        } else {
          lit('<ul class="typemark-list">');
        }
        cr();
        for (const item of n.children) {
          lit('<li class="typemark-list-item">');
          const itemCtx = { tight: n.tight, task: item.checked === null ? null : item, mode: n.mode };
          for (const c of item.children) block(c, itemCtx);
          lit("</li>");
          cr();
        }
        cr();
        lit(n.ordered ? "</ol>" : "</ul>");
        cr();
        break;
      case "definition":
        break;
      case "section":
        section(n);
        break;
      default:
        throw new Error(`cannot render block ${n.type}`);
    }
  };

  const section = (sec) => {
    cr();
    lit('<section class="typemark-section">');
    cr();
    block(sec.heading, { tight: false, task: null, mode: null });
    const data = sec.properties.filter((p) => !isStructural(sec, p));
    if (data.length > 0) {
      cr();
      lit('<dl class="typemark-properties">');
      cr();
      for (const p of data) {
        lit(`<dt class="typemark-property-name">${escapeHtml(p.name)}</dt>`);
        cr();
        lit('<dd class="typemark-property-value">');
        value(p.value);
        lit("</dd>");
        cr();
      }
      lit("</dl>");
      cr();
    }
    const body = sec.children.filter((c) => c.type !== "section");
    const subs = sec.children.filter((c) => c.type === "section");
    for (const b of body) block(b, { tight: false, task: null, mode: null });
    const table = prop(sec, "table");
    const layout = prop(sec, "layout");
    if (table) {
      const cols = table.value.fields.map((f) => f.name);
      cr();
      lit('<table class="typemark-table">');
      cr();
      lit('<thead class="typemark-table-head">');
      cr();
      lit('<tr class="typemark-table-row">');
      cr();
      for (const c of cols) {
        lit(`<th class="typemark-table-header">${escapeHtml(c)}</th>`);
        cr();
      }
      lit("</tr>");
      cr();
      lit("</thead>");
      cr();
      lit('<tbody class="typemark-table-body">');
      cr();
      for (const row of subs) {
        lit('<tr class="typemark-table-row">');
        cr();
        for (const c of cols) {
          lit('<td class="typemark-table-cell">');
          const f = row.fields.find((x) => x.name === c);
          if (f) value(f.value);
          lit("</td>");
          cr();
        }
        lit("</tr>");
        cr();
      }
      lit("</tbody>");
      cr();
      lit("</table>");
      cr();
    } else if (layout) {
      const l = layout.value;
      cr();
      lit(`<div class="typemark-${l.mode}"`);
      if (l.mode === "grid") lit(` data-columns="${l.columns}" data-rows="${l.rows}"`);
      lit(">");
      cr();
      subs.forEach(section);
      cr();
      lit("</div>");
      cr();
    } else {
      subs.forEach(section);
    }
    cr();
    lit("</section>");
    cr();
  };

  const doc = result.document;
  lit('<article class="typemark-document">');
  cr();
  for (const c of doc.children) block(c, { tight: false, task: null, mode: null });
  cr();
  lit("</article>");
  cr();
  return out;
}
