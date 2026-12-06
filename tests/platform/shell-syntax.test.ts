// Every tracked shell script parses (`bash -n`), HYG-AUDIT-73: an apostrophe inside ui-run.sh's single-quoted judge once broke
// every browser run (exit 2) and only a full nightly showed it.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const scripts = execFileSync("git", ["ls-files", "*.sh"], { encoding: "utf8" }).split("\n").filter(Boolean);

describe("shell scripts parse", () => {
  it("finds the scripts", () => expect(scripts).toContain("scripts/ui-run.sh"));
  it.each(scripts)("%s", (f) => {
    expect(() => execFileSync("bash", ["-n", f], { stdio: "pipe" })).not.toThrow();
  });
});
