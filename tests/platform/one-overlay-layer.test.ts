// Sheets (vaul), searchable selects (cmdk) and dialogs (radix-ui) know of each other only through one shared copy of the Radix packages. With two copies a date
// or an option inside a sheet can no longer be picked (dependabot PR 42, 28 December 2026). A copy is a version, or one version installed for two sets of peers:
// `packages` of the lockfile lists the first, `snapshots` the second. Repair: `pnpm dedupe`.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const lock = readFileSync(new URL("../../pnpm-lock.yaml", import.meta.url), "utf8");
it.each(["packages", "snapshots"])("one copy of every Radix package in %s", (section) => {
  // The file holds two documents (pnpm's own tools first), so the section is there twice.
  const part = lock.split(new RegExp(`^${section}:$`, "m")).slice(1).map((x) => x.split(/^\S/m)[0]).join("");
  const names = [...part.matchAll(/^ {2}'?(@radix-ui\/[^@]+)@/gm)].map((m) => m[1]);
  expect(names).toEqual(expect.arrayContaining(["dismissable-layer", "focus-scope", "dialog"].map((n) => `@radix-ui/react-${n}`)));
  expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
});
