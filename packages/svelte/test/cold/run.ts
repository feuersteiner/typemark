// Runs cold cases (case.ts), each in its own fresh Node.js process, several
// processes at a time, and collects their outcomes. Hydration cases take
// the HTML of the matching cold server case.

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import type { Typemark as Tree } from "typemark";
import type { ColdCase, ColdResult, Path } from "./shapes.ts";

export type { ColdCase, ColdResult, Path, Shape } from "./shapes.ts";
export { SHAPE_LEVELS } from "./shapes.ts";

const script = fileURLToPath(new URL("case.ts", import.meta.url));
const packageDir = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fileURLToPath(new URL("../../build/cold/", import.meta.url));

function run(file: string, index: number, spec: ColdCase | undefined): Promise<ColdResult> {
  const path: Path = spec?.path ?? "server";
  const development = spec?.env !== "production";
  return new Promise((resolve) => {
    const conditions = [...(development ? ["--conditions=development"] : []), ...(path === "server" ? [] : ["--conditions=browser"])];
    const child = spawn(process.execPath, ["--import", "./test/register.ts", ...conditions, script, file, String(index)], { cwd: packageDir, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => void (out += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => void (err += chunk.toString()));
    child.on("close", (code) => {
      const line = out.trim().split("\n").pop() ?? "";
      try {
        resolve(JSON.parse(line) as ColdResult);
      } catch {
        resolve({ status: "crash", detail: `exit ${code}: ${err.slice(-300)}` });
      }
    });
  });
}

async function pool(file: string, cases: readonly ColdCase[]): Promise<ColdResult[]> {
  const count = cases.length;
  const results: ColdResult[] = new Array<ColdResult>(count);
  let next = 0;
  const worker = async () => {
    while (next < count) {
      const index = next;
      next += 1;
      results[index] = await run(file, index, cases[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 1) }, worker));
  return results;
}

/** Runs the cases, then a hydrate case for each server case that rendered. */
export async function runCold(name: string, documents: Record<string, { typemark: Tree; expected: string }>, cases: ColdCase[]): Promise<[ColdCase, ColdResult][]> {
  mkdirSync(scratch, { recursive: true });
  const first = `${scratch}${name}-${process.pid}.json`;
  writeFileSync(first, JSON.stringify({ documents, cases }));
  const results = await pool(first, cases);
  const hydrate: ColdCase[] = [];
  cases.forEach((spec, index) => {
    const html = results[index]?.html;
    if (spec.path === "server" && results[index]?.status === "ok" && html !== undefined) hydrate.push({ ...spec, path: "hydrate", server: html });
  });
  const second = `${scratch}${name}-${process.pid}-hydrate.json`;
  writeFileSync(second, JSON.stringify({ documents, cases: hydrate }));
  const hydrated = await pool(second, hydrate);
  return [...cases.map((spec, index): [ColdCase, ColdResult] => [spec, results[index] as ColdResult]), ...hydrate.map((spec, index): [ColdCase, ColdResult] => [spec, hydrated[index] as ColdResult])];
}
