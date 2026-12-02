// The reference root (spec REF-3) on Node.js: where a source file sits
// relative to its root, and the file system that REF-4 checks against. This
// mirrors the root logic of the Rust command (crates/typemark-lsp/src/root.rs)
// so that `parseFile` and `npx typemark` resolve roots as `typemark` does.
// It is about paths only; the core resolves and checks the references.

import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { getSystemErrorMap } from "node:util";

import { RootError } from "./common.js";
import type { Exists, Files } from "./wasm.js";

/**
 * Locates `file` under `root`, or under the file's own directory when no
 * root is given.
 *
 * Paths are compared lexically first, after making them absolute and
 * removing `.` and `..`, as REF-3 resolves references without following
 * symbolic links. When that fails, they are compared again with symbolic
 * links resolved, so that a root given through a link still contains the
 * files it really contains.
 */
export function locate(file: string, root?: string): Files {
  if (root === undefined) {
    return { directory: [], exists: under(path.dirname(file)) };
  }
  const fileDirectory = parent(path.resolve(file), file);
  let stats;
  try {
    stats = statSync(root);
  } catch (error) {
    throw new RootError(`cannot read root '${root}': ${describe(error)}`);
  }
  if (!stats.isDirectory()) throw new RootError(`root '${root}' is not a directory`);
  const lexicalRoot = path.resolve(root);
  const relative = stripPrefix(fileDirectory, lexicalRoot);
  if (relative !== null) return { directory: relative, exists: under(lexicalRoot) };
  const canonicalRoot = canonical(root);
  const canonicalDirectory = parent(canonical(file), file);
  const resolved = stripPrefix(canonicalDirectory, canonicalRoot);
  if (resolved === null) throw new RootError(`'${file}' is outside the root '${root}'`);
  return { directory: resolved, exists: under(canonicalRoot) };
}

/** The file system below `root`. */
function under(root: string): Exists {
  return (segments) => {
    let full = root;
    for (const segment of segments) {
      // The core never passes `/`, `\`, `.` or `..`, but a segment such as
      // `C:` would replace the whole path on Windows. Anything that is not
      // exactly one plain name names nothing under the root.
      if (!plain(segment)) return false;
      full = path.join(full, segment);
    }
    try {
      return statSync(full, { throwIfNoEntry: false }) !== undefined;
    } catch {
      return false;
    }
  };
}

/** Whether a segment is exactly one ordinary path component. */
function plain(segment: string): boolean {
  if (segment === "" || segment === "." || segment === ".." || segment.includes("\0")) return false;
  if (segment.includes(path.sep) || segment.includes("/")) return false;
  return !(path.sep === "\\" && /^[A-Za-z]:/.test(segment));
}

/** The components below `base` of `child`, or `null` if it is not below it. */
function stripPrefix(child: string, base: string): string[] | null {
  const childParts = components(child);
  const baseParts = components(base);
  if (baseParts.length > childParts.length) return null;
  for (let i = 0; i < baseParts.length; i++) {
    if (childParts[i] !== baseParts[i]) return null;
  }
  return childParts.slice(baseParts.length);
}

/** The components of a normalised absolute path. */
function components(absolute: string): string[] {
  return absolute.split(path.sep).filter((part) => part !== "");
}

/** The path with symbolic links resolved. */
function canonical(file: string): string {
  try {
    return realpathSync.native(file);
  } catch (error) {
    throw new RootError(`cannot resolve '${file}': ${describe(error)}`);
  }
}

/** The directory of an absolute file path. */
function parent(absolute: string, given: string): string {
  const directory = path.dirname(absolute);
  if (directory === absolute) throw new RootError(`'${given}' is not a file`);
  return directory;
}

/**
 * Errors that libuv words differently from the C library, where glibc and
 * macOS agree. The common one: a directory given as a file.
 */
const C_LIBRARY_WORDING: Partial<Record<string, string>> = { EISDIR: "Is a directory" };

/**
 * An operating system error as Rust's standard library writes it, such as
 * `No such file or directory (os error 2)`, so that messages match the Rust
 * `typemark` command where the system's wording does. Other errors keep
 * their message.
 */
export function describe(error: unknown): string {
  const errno = (error as { errno?: unknown } | null)?.errno;
  if (typeof errno === "number" && errno < 0 && process.platform !== "win32") {
    const [name, uv] = getSystemErrorMap().get(errno) ?? [];
    const message = (name !== undefined ? C_LIBRARY_WORDING[name] : undefined) ?? uv;
    if (message !== undefined && message !== "") {
      return `${message.charAt(0).toUpperCase()}${message.slice(1)} (os error ${-errno})`;
    }
  }
  return error instanceof Error ? error.message : String(error);
}
