// HYG-AUDIT-85: the nightly's runs come from each spec's `// Seed:` header: its base VAR=value arguments, then one more run per
// `(then VAR=value)` note (other parenthesised notes are ignored). A mis-parse would silently run fewer action-sweep shards (pages
// nobody sweeps), so the plan (`UI_NIGHTLY_PLAN=1`: no build, no browser) is pinned here.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const plan = (...specs: string[]) =>
  execFileSync("bash", ["scripts/ui-nightly.sh", ...specs], { encoding: "utf8", env: { ...process.env, UI_NIGHTLY_PLAN: "1" } }).trim().split("\n");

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

  it("plans every seeded spec once, plus its (then …) runs, when none is named", () => {
    const runs = plan();
    const seeded = execFileSync("bash", ["-c", "grep -l '^// Seed: tests/ui/seeds/' tests/ui/*.spec.ts"], { encoding: "utf8" }).trim().split("\n");
    expect(new Set(runs.map((r) => r.split(" ")[0]))).toEqual(new Set(seeded));
    expect(runs.filter((r) => r.startsWith("tests/ui/action-sweep.spec.ts "))).toHaveLength(4);
  });
});
