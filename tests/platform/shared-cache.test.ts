// TEN-6: nothing a clinic or the console reads goes into a cache that outlives the request: its key could miss the clinic. AGENTS.md: no session
// replay and no product analytics SDK, whoever pulls it in (the lockfile names every package).
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const CLINIC = ["src/app/(app)", "src/app/vendor", "src/modules"];
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const cached = (root: string) =>
  CLINIC.flatMap((d) => globSync("**/*.{ts,tsx}", { cwd: join(root, d) }).map((f) => join(d, f)))
    .filter((f) => /\bunstable_cache\b|["']use cache(: *\w+)?["']/.test(code(readFileSync(join(root, f), "utf8")))).sort();

const REFUSED = /^\s{2,4}'?((?:@sentry(?:-internal)?\/(?:replay|feedback)|@fullstory\/|@hotjar\/|@openreplay\/|@logrocket\/|@datadog\/browser-|@microsoft\/clarity|@amplitude\/|@smartlook\/|@mouseflow\/|@highlight-run\/)[\w./-]*|rrweb[\w-]*|posthog-[\w-]+|logrocket[\w-]*|fullstory|hotjar[\w-]*|smartlook[\w-]*|mixpanel[\w-]*|inspectlet|sessionstack[\w-]*|highlight\.run|react-hotjar|clarity-js)@/gm;
const recorders = (lock: string) => [...new Set([...lock.matchAll(REFUSED)].map((m) => m[1]))];

it("no shared cache in the clinic app, the console and the modules", () => {
  expect(cached(ROOT)).toEqual([]);
});

it("the rule sees a page and a module that cache", () => {
  const dir = mkdtempSync(join(tmpdir(), "cache-rule-"));
  try {
    const put = (f: string, s: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); };
    put("src/app/(app)/pasien/page.tsx", `import { unstable_cache } from "next/cache";\n`);
    put("src/app/vendor/tim/data.ts", `export async function f() {\n  'use cache';\n}\n`);
    put("src/modules/org/a.ts", `"use cache: remote";\n`);
    put("src/modules/org/b.ts", `// never 'use cache' here\nexport const a = 1;\n`);
    put("src/app/(public)/page.tsx", `"use cache";\n`); // no clinic's data of its own
    expect(cached(dir)).toEqual(["src/app/(app)/pasien/page.tsx", "src/app/vendor/tim/data.ts", "src/modules/org/a.ts"]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it("no screen recorder in the lockfile", () => {
  const lock = readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8");
  expect(lock).toMatch(/^ {2}'?next@/m); // the names stand where the rule looks
  expect(recorders(lock)).toEqual([]);
  expect(recorders(`${lock}\n  rrweb@2.0.0:\n    resolution: {}\n  '@sentry-internal/replay@9.1.0':\n`)).toEqual(["rrweb", "@sentry-internal/replay"]);
});
