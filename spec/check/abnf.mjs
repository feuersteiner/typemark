// A small ABNF (RFC 5234 with RFC 7405 case-sensitive strings) parser and
// matcher. It is used only to check spec/grammar.abnf: that it parses, that
// every referenced rule is defined, and that the examples in
// spec/grammar-tests.json match (or fail to match) as stated.

const CORE = `
ALPHA  = %x41-5A / %x61-7A
BIT    = "0" / "1"
CHAR   = %x01-7F
CR     = %x0D
CRLF   = CR LF
CTL    = %x00-1F / %x7F
DIGIT  = %x30-39
DQUOTE = %x22
HEXDIG = DIGIT / "A" / "B" / "C" / "D" / "E" / "F"
HTAB   = %x09
LF     = %x0A
LWSP   = *(WSP / CRLF WSP)
OCTET  = %x00-FF
SP     = %x20
VCHAR  = %x21-7E
WSP    = SP / HTAB
`;

class AbnfError extends Error {}

// Split source into logical rules: a rule starts with a rule name at column 0;
// lines starting with whitespace continue the previous rule. Comments run from
// ';' (outside quoted strings and prose values) to the end of the line.
function stripComment(line) {
  let out = "";
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      out += c;
      if (c === quote) quote = null;
    } else if (c === '"') {
      quote = '"';
      out += c;
    } else if (c === "<") {
      quote = ">";
      out += c;
    } else if (c === ";") {
      break;
    } else {
      out += c;
    }
  }
  if (quote) throw new AbnfError(`unterminated quoted string or prose value: ${line}`);
  return out;
}

function splitRules(src) {
  const rules = [];
  const lines = src.split(/\r\n|\n|\r/);
  lines.forEach((raw, i) => {
    const line = stripComment(raw);
    if (/^\s*$/.test(line)) return;
    if (/^[ \t]/.test(line)) {
      if (rules.length === 0) throw new AbnfError(`line ${i + 1}: continuation before any rule`);
      rules[rules.length - 1].text += " " + line.trim();
    } else {
      rules.push({ text: line.trim(), line: i + 1 });
    }
  });
  return rules;
}

function parseRuleText(text, line) {
  const m = /^([A-Za-z][A-Za-z0-9-]*)\s*(=\/|=)\s*(.*)$/.exec(text);
  if (!m) throw new AbnfError(`line ${line}: expected 'name = elements'`);
  const p = { s: m[3], i: 0, line };
  const node = parseAlternation(p);
  skipWs(p);
  if (p.i !== p.s.length) throw new AbnfError(`line ${line}: unexpected '${p.s.slice(p.i)}'`);
  return { name: m[1].toLowerCase(), display: m[1], incremental: m[2] === "=/", node, line };
}

function skipWs(p) {
  while (p.i < p.s.length && (p.s[p.i] === " " || p.s[p.i] === "\t")) p.i++;
}

function parseAlternation(p) {
  const alts = [parseConcatenation(p)];
  for (;;) {
    const save = p.i;
    skipWs(p);
    if (p.s[p.i] === "/") {
      p.i++;
      skipWs(p);
      alts.push(parseConcatenation(p));
    } else {
      p.i = save;
      break;
    }
  }
  return alts.length === 1 ? alts[0] : { k: "alt", alts };
}

function parseConcatenation(p) {
  const items = [parseRepetition(p)];
  for (;;) {
    const save = p.i;
    skipWs(p);
    if (p.i > save && p.i < p.s.length && !"/)]".includes(p.s[p.i])) {
      items.push(parseRepetition(p));
    } else {
      p.i = save;
      break;
    }
  }
  return items.length === 1 ? items[0] : { k: "seq", items };
}

function parseRepetition(p) {
  const m = /^(\d*)\*(\d*)|^(\d+)/.exec(p.s.slice(p.i));
  let min = 1;
  let max = 1;
  if (m) {
    p.i += m[0].length;
    if (m[3] !== undefined) {
      min = max = Number(m[3]);
    } else {
      min = m[1] === "" ? 0 : Number(m[1]);
      max = m[2] === "" ? Infinity : Number(m[2]);
    }
  }
  const el = parseElement(p);
  if (min === 1 && max === 1) return el;
  if (max < min) throw new AbnfError(`line ${p.line}: bad repetition`);
  return { k: "rep", min, max, el };
}

function parseNum(p) {
  const m = /^%([bdx])/i.exec(p.s.slice(p.i));
  if (!m) return null;
  p.i += 2;
  const base = { b: 2, d: 10, x: 16 }[m[1].toLowerCase()];
  const digit = { 2: "[01]", 10: "[0-9]", 16: "[0-9A-Fa-f]" }[base];
  const re = new RegExp(`^(${digit}+)(?:-(${digit}+)|((?:\\.${digit}+)+))?`);
  const n = re.exec(p.s.slice(p.i));
  if (!n) throw new AbnfError(`line ${p.line}: bad numeric value`);
  p.i += n[0].length;
  const first = parseInt(n[1], base);
  if (n[2] !== undefined) return { k: "range", lo: first, hi: parseInt(n[2], base) };
  if (n[3] !== undefined) {
    const cps = [first, ...n[3].slice(1).split(".").map((x) => parseInt(x, base))];
    return { k: "str", cps, cs: true };
  }
  return { k: "range", lo: first, hi: first };
}

function parseElement(p) {
  const s = p.s;
  const c = s[p.i];
  if (c === "(" || c === "[") {
    p.i++;
    skipWs(p);
    const inner = parseAlternation(p);
    skipWs(p);
    const close = c === "(" ? ")" : "]";
    if (s[p.i] !== close) throw new AbnfError(`line ${p.line}: expected '${close}'`);
    p.i++;
    return c === "(" ? inner : { k: "rep", min: 0, max: 1, el: inner };
  }
  if (c === '"' || /^%[si]"/i.test(s.slice(p.i, p.i + 3))) {
    let cs = false;
    if (c === "%") {
      cs = s[p.i + 1].toLowerCase() === "s";
      p.i += 2;
    }
    const end = s.indexOf('"', p.i + 1);
    if (end < 0) throw new AbnfError(`line ${p.line}: unterminated string`);
    const str = s.slice(p.i + 1, end);
    p.i = end + 1;
    return { k: "str", cps: [...str].map((ch) => ch.codePointAt(0)), cs };
  }
  if (c === "%") {
    const n = parseNum(p);
    if (n) return n;
  }
  if (c === "<") {
    const end = s.indexOf(">", p.i);
    const text = s.slice(p.i + 1, end);
    p.i = end + 1;
    return { k: "prose", text };
  }
  const m = /^[A-Za-z][A-Za-z0-9-]*/.exec(s.slice(p.i));
  if (m) {
    p.i += m[0].length;
    return { k: "ref", name: m[0].toLowerCase(), display: m[0] };
  }
  throw new AbnfError(`line ${p.line}: unexpected '${s.slice(p.i)}'`);
}

function collectRefs(node, out) {
  switch (node.k) {
    case "alt":
      node.alts.forEach((a) => collectRefs(a, out));
      break;
    case "seq":
      node.items.forEach((a) => collectRefs(a, out));
      break;
    case "rep":
      collectRefs(node.el, out);
      break;
    case "ref":
      out.push(node);
      break;
    default:
      break;
  }
}

export function parseGrammar(src) {
  const rules = new Map();
  const errors = [];
  const add = (text, line, core) => {
    try {
      const r = parseRuleText(text, line);
      if (rules.has(r.name)) {
        const prev = rules.get(r.name);
        if (r.incremental) {
          prev.node = { k: "alt", alts: [prev.node, r.node] };
        } else if (!(prev.core && !core)) {
          errors.push(`line ${line}: rule '${r.display}' defined twice`);
        } else {
          rules.set(r.name, { ...r, core });
        }
      } else if (r.incremental) {
        errors.push(`line ${line}: '=/' for undefined rule '${r.display}'`);
      } else {
        rules.set(r.name, { ...r, core });
      }
    } catch (e) {
      errors.push(e.message);
    }
  };
  for (const r of splitRules(CORE)) add(r.text, 0, true);
  let userRules;
  try {
    userRules = splitRules(src);
  } catch (e) {
    errors.push(e.message);
    userRules = [];
  }
  for (const r of userRules) add(r.text, r.line, false);
  for (const r of rules.values()) {
    const refs = [];
    collectRefs(r.node, refs);
    for (const ref of refs) {
      if (!rules.has(ref.name)) errors.push(`line ${r.line}: rule '${r.display}' references undefined rule '${ref.display}'`);
    }
  }
  return { rules, errors };
}

function lower(cp) {
  return cp >= 0x41 && cp <= 0x5a ? cp + 32 : cp;
}

// Returns true when the whole input matches the named rule.
export function matches(grammar, ruleName, input) {
  const cps = [...input].map((ch) => ch.codePointAt(0));
  const memo = new Map();
  const ends = (node, pos) => {
    switch (node.k) {
      case "str": {
        if (pos + node.cps.length > cps.length) return [];
        for (let i = 0; i < node.cps.length; i++) {
          const a = cps[pos + i];
          const b = node.cps[i];
          if (node.cs ? a !== b : lower(a) !== lower(b)) return [];
        }
        return [pos + node.cps.length];
      }
      case "range":
        return pos < cps.length && cps[pos] >= node.lo && cps[pos] <= node.hi ? [pos + 1] : [];
      case "prose":
        throw new AbnfError(`prose value <${node.text}> cannot be matched`);
      case "ref": {
        const key = node.name + "@" + pos;
        if (memo.has(key)) return memo.get(key);
        memo.set(key, []);
        const res = ends(grammar.rules.get(node.name).node, pos);
        memo.set(key, res);
        return res;
      }
      case "alt": {
        const set = new Set();
        for (const a of node.alts) for (const e of ends(a, pos)) set.add(e);
        return [...set];
      }
      case "seq": {
        let cur = new Set([pos]);
        for (const it of node.items) {
          const next = new Set();
          for (const p of cur) for (const e of ends(it, p)) next.add(e);
          cur = next;
          if (cur.size === 0) break;
        }
        return [...cur];
      }
      case "rep": {
        const result = new Set();
        let frontier = new Set([pos]);
        // Positions already reached with at least `min` repetitions; expanding
        // them again cannot add new end positions, and skipping them stops
        // loops over elements that match the empty string.
        const done = new Set();
        if (node.min === 0) {
          result.add(pos);
          done.add(pos);
        }
        for (let count = 1; count <= node.max && frontier.size; count++) {
          const next = new Set();
          for (const p of frontier) for (const e of ends(node.el, p)) next.add(e);
          if (count < node.min) {
            frontier = next;
            continue;
          }
          frontier = new Set();
          for (const e of next) {
            result.add(e);
            if (!done.has(e)) frontier.add(e);
            done.add(e);
          }
        }
        return [...result];
      }
      default:
        throw new AbnfError(`unknown node ${node.k}`);
    }
  };
  const rule = grammar.rules.get(ruleName.toLowerCase());
  if (!rule) throw new AbnfError(`no rule '${ruleName}'`);
  return ends({ k: "ref", name: ruleName.toLowerCase() }, 0).includes(cps.length);
}
