// HYG-AUDIT-84: one Node and one pnpm version everywhere. package.json (engines, devEngines: pnpm refuses another Node; CI's
// setup-node reads it; packageManager: pnpm/action-setup reads it), the Dockerfile (base image and its pnpm install) and the
// restore drill's migration container must name the same versions, so a bump in one place cannot leave CI, the image and the
// drill on different runtimes. No mise.toml on purpose: a project Node pin takes the developers' global npm CLIs (claude, codex,
// wrangler … installed under another Node) off PATH inside the repository (REVIEW HYG-AUDIT-84 round 1).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
const pkg = JSON.parse(read("package.json")) as {
  engines: { node: string };
  devEngines: { runtime: { name: string; version: string } };
  packageManager: string;
};
const node = pkg.engines.node;
const pnpm = pkg.packageManager.split("+")[0].replace(/^pnpm@/, ""); // "pnpm@x.y.z+sha512.…" is a valid packageManager value
const dockerfile = read("Dockerfile");
const drill = read("ops/pgbackrest/restore-drill.sh");

describe("toolchain pin (HYG-AUDIT-84)", () => {
  it("package.json pins one exact Node and one exact pnpm", () => {
    expect(node).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.devEngines.runtime).toMatchObject({ name: "node", version: node });
    expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+(\+.+)?$/);
  });
  it("the Docker image runs that Node and installs that pnpm", () => {
    expect(dockerfile.match(/^ARG NODE_IMAGE=node:(\d+\.\d+\.\d+)-/m)?.[1]).toBe(node);
    expect(dockerfile.match(/^RUN npm install -g pnpm@(\S+)$/m)?.[1]).toBe(pnpm);
    // Every stage builds FROM the pinned image, never a literal node tag of its own.
    const stages: string[] = [];
    for (const [, image, as] of dockerfile.matchAll(/^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/gim)) {
      expect(/^\$\{NODE_IMAGE\}$/.test(image) || stages.includes(image), image).toBe(true);
      if (as) stages.push(as);
    }
  });
  it("the restore drill migrates with the same Node image", () => {
    const tags = [...drill.matchAll(/\bnode:([^\s-]+)/g)].map((m) => m[1]);
    expect(tags.length).toBeGreaterThan(0);
    for (const t of tags) expect(t).toBe(node);
  });
});
