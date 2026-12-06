// Browser specs never wait for the app root "/" itself (docs/ui-runs.md, HYG-AUDIT-70/74): "/" streams a redirect (a meta-refresh
// hard navigation) to the role's landing page or /aktifkan-2fa, which can overtake the spec's next goto on a slower runner — the
// nightly's situs run got a null response from `goto("/situs")`. A sign-in wait must end past "/" (a URL pattern after the root, or
// a predicate that excludes it). lazy: a line check; a wait split across lines or built from a variable is not seen.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const specs = execFileSync("git", ["ls-files", "tests/ui/*.spec.ts"], { encoding: "utf8" }).split("\n").filter(Boolean);
const rootTemplate = /waitForURL\(\s*`\$\{[\w.]+\}\/`/; //            waitForURL(`${BASE}/`)
const rootTernary = /waitForURL\([^;]*(:\s*"\/"|"\/"\s*:)/; //         waitForURL(`${BASE}${x ? "/a" : "/"}`)
const signInPredicate = /waitForURL\(\(\w+(: URL)?\) =>[^;]*(masuk|verifikasi|aktifkan-2fa)/; // must also exclude "/"
const bad = (l: string) => rootTemplate.test(l) || rootTernary.test(l) || (signInPredicate.test(l) && !l.includes('!== "/"'));

describe("browser specs never wait for the app root", () => {
  it("finds the specs", () => expect(specs).toContain("tests/ui/situs.spec.ts"));
  it.each([
    ["await p.waitForURL(`${APP}/`);", true],
    ["await p.waitForURL(`${process.env.APP_URL}/`, { timeout: 1 });", true],
    ['await p.waitForURL(`${BASE}${t ? "/aktifkan-2fa" : "/"}`);', true],
    ['page.waitForURL((u) => !/\\/masuk$/.test(u.pathname), { timeout: 1 })', true],
    ['page.waitForURL((u) => u.pathname !== "/" && !/^\\/masuk/.test(u.pathname))', false],
    ["await p.waitForURL(new RegExp(`^${BASE}/(?!masuk)[^?#]`));", false],
    ['page.waitForURL((u: URL) => !u.pathname.startsWith("/terkunci"))', false],
  ] as const)("the rule judges %s", (l, expected) => expect(bad(l)).toBe(expected));
  it.each(specs)("%s", (f) => {
    const hits = readFileSync(f, "utf8").split("\n").map((l, i) => [i + 1, l] as const).filter(([, l]) => bad(l));
    expect(hits.map(([n, l]) => `${f}:${n}: ${l.trim()}`)).toEqual([]);
  });
});
