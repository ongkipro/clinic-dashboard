// HYG-AUDIT-85: the nightly's runs come from each spec's `// Seed:` header: its base VAR=value arguments, then one more run per
// `(then VAR=value)` note (other parenthesised notes are ignored). A mis-parse would silently run fewer action-sweep shards (pages
// nobody sweeps), so the plan (`UI_NIGHTLY_PLAN=1`: no build, no browser) is pinned here.
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const plan = (...specs: string[]) =>
  execFileSync("bash", ["scripts/ui-nightly.sh", ...specs], { encoding: "utf8", env: { ...process.env, UI_NIGHTLY_PLAN: "1" } }).trim().split("\n");

const shard = (part: string, ...specs: string[]) =>
  spawnSync("bash", ["scripts/ui-nightly.sh", ...specs], { encoding: "utf8", env: { ...process.env, UI_NIGHTLY_PLAN: "1", UI_NIGHTLY_SHARD: part } });

describe("ui-nightly run plan", () => {
  it("runs every action-sweep shard", () => {
    expect(plan("tests/ui/action-sweep.spec.ts")).toEqual(["1/4", "2/4", "3/4", "4/4"].map((k) => `tests/ui/action-sweep.spec.ts SHARD=${k}`));
  });

  it("keeps the two-phase spec and ignores a note that is not a (then …)", () => {
    expect(plan("tests/ui/tagihan-server.spec.ts")).toEqual(["tests/ui/tagihan-server.spec.ts PHASE=A", "tests/ui/tagihan-server.spec.ts PHASE=B"]);
  });

  it("passes base arguments and runs a plain spec once (a leading ./ is dropped)", () => {
    expect(plan("tests/ui/public-pixels.spec.ts", "./tests/ui/biaya.spec.ts")).toEqual([
      expect.stringMatching(/^tests\/ui\/public-pixels\.spec\.ts PIXEL_TEST_STUB_ORIGIN=\S+$/),
      "tests/ui/biaya.spec.ts",
    ]);
  });

  it("plans every browser spec, plus its (then …) runs, when none is named: no spec in tests/ui is started by nothing", () => {
    const runs = plan();
    const all = readdirSync("tests/ui").filter((f) => /\.(spec\.ts|mjs)$/.test(f)).map((f) => `tests/ui/${f}`);
    expect(new Set(runs.map((r) => r.split(" ")[0]))).toEqual(new Set(all));
    expect(runs.filter((r) => r.startsWith("tests/ui/action-sweep.spec.ts "))).toHaveLength(4);
  });

  it("a spec with a block for its error state names what the runner breaks, on a database of the harness alone", () => {
    const text = (f: string) => readFileSync(`tests/ui/${f}`, "utf8");
    const specs = readdirSync("tests/ui").filter((f) => f.endsWith(".spec.ts"));
    const hooked = specs.filter((f) => text(f).includes("process.env.ERROR_HOOK"));
    expect(hooked).toHaveLength(4);
    expect(specs.filter((f) => /^\/\/ Breaks: (table|function) [a-z0-9_]+ /m.test(text(f)))).toEqual(hooked);
    for (const args of [["postgres", "table", "approvals", "/dev/null", "break"], ["rls_0123456789ab", "table", "a; drop table b", "/dev/null", "break"]])
      expect(spawnSync("node", ["scripts/ui-break.mjs", ...args], { env: { ...process.env, ADMIN_URL: "postgres://nobody@127.0.0.1:1/x" } }).status, args.join(" ")).toBe(2);
  });

  it("splits the plan over shards without losing or repeating a run", () => {
    const parts = [1, 2, 3, 4].map((k) => shard(`${k}/4`).stdout.trim().split("\n"));
    expect(parts.flat().sort()).toEqual(plan().sort());
    expect(parts.map((p) => p.filter((r) => r.startsWith("tests/ui/action-sweep.spec.ts ")).length)).toEqual([1, 1, 1, 1]);
  });

  it("passes a shard without runs and refuses a wrong shard", () => {
    expect(shard("1/4", "tests/ui/biaya.spec.ts")).toMatchObject({ status: 0, stdout: "tests/ui/biaya.spec.ts\n" });
    expect(shard("2/4", "tests/ui/biaya.spec.ts")).toMatchObject({ status: 0, stdout: "" });
    for (const bad of ["0/4", "5/4", "1", "x/4"]) expect(shard(bad).status, bad).toBe(2);
  });
});
