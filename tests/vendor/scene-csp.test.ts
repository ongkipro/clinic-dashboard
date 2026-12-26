// The console's CSP refuses a style attribute (SEC-21). A drawing sent as server output can be streamed in pieces, each hidden by React with
// style="display:none" inside the <svg>; from a client component it arrives whole. Seen on /vendor/tim and /vendor/sesi, 24 December 2026.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : []));
const scene = join("src", "app", "vendor", "_lib", "scene.tsx");

it("every console page takes its scenes from the one client component", () => {
  expect(readFileSync(scene, "utf8").startsWith('"use client";')).toBe(true);
  const direct = files(join("src", "app", "vendor")).filter((f) => f !== scene && readFileSync(f, "utf8").includes("components/art/scenes"));
  expect(direct).toEqual([]);
});
