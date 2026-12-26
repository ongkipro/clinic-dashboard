// A page rendered on the server may show a component of a "use client" file, never call a function of it: the import is only a reference there,
// and the call fails when the page is opened, not in the build or the type check (/stok/golongan took its date of today from ui/form-date.tsx).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

const SRC = resolve(import.meta.dirname, "../../src");
const text = new Map<string, string>();
const read = (f: string) => text.get(f) ?? text.set(f, readFileSync(f, "utf8")).get(f)!;
const isClient = (f: string) => /^(?:\s|\/\/.*\n|\/\*[\s\S]*?\*\/)*["']use client["']/.test(read(f));
function fileOf(from: string, to: string): string | undefined {
  const base = to.startsWith("@/") ? join(SRC, to.slice(2)) : to.startsWith(".") ? resolve(dirname(from), to) : undefined;
  return base && [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((f) => /\.tsx?$/.test(f) && existsSync(f) && statSync(f).isFile());
}
/** What a file takes from others at run time: types left out. */
function taken(f: string): { file: string; names: string[] }[] {
  return [...read(f).matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\s)([^;"']*?)\s*from\s*["']([^"']+)["']/g)].flatMap(([, what, to]) => {
    const file = fileOf(f, to);
    const names = (/\{([\s\S]*)\}/.exec(what)?.[1] ?? "").split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter((n) => n && !n.startsWith("type "));
    return file ? [{ file, names }] : [];
  });
}

it("no file of the server takes a function or a value from a client file", () => {
  const open = readdirSync(join(SRC, "app"), { recursive: true, encoding: "utf8" })
    .filter((f) => /(?:^|\/)(?:page|layout|template|loading|default|not-found|route)\.tsx?$/.test(f)).map((f) => join(SRC, "app", f));
  const server = new Set<string>();
  const wrong: string[] = [];
  for (let f = open.pop(); f; f = open.pop()) {
    if (server.has(f) || isClient(f)) continue;
    server.add(f);
    for (const { file, names } of taken(f)) {
      if (isClient(file)) wrong.push(...names.filter((n) => !/^[A-Z][A-Za-z0-9]*[a-z]/.test(n)).map((n) => `${relative(SRC, f!)}: ${n} of ${relative(SRC, file)}`));
      else open.push(file);
    }
  }
  expect(server.size).toBeGreaterThan(500); // the walk did reach the pages
  expect(wrong).toEqual([]);
});
