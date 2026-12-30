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

const REFUSED = /^\s{2,4}'?((?:@sentry(?:-internal)?\/|@vercel\/(?:analytics|speed-insights)|@next\/third-parties|@segment\/|@fullstory\/|@hotjar\/|@openreplay\/|@logrocket\/|@datadog\/browser-|@microsoft\/clarity|@amplitude\/|@smartlook\/|@mouseflow\/|@highlight-run\/)[\w./-]*|rrweb[\w-]*|posthog-[\w-]+|logrocket[\w-]*|fullstory|hotjar[\w-]*|smartlook[\w-]*|mixpanel[\w-]*|inspectlet|sessionstack[\w-]*|highlight\.run|react-hotjar|clarity-js|plausible-tracker|react-ga4?|react-facebook-pixel)@/gm;
const recorders = (lock: string) => [...new Set([...lock.matchAll(REFUSED)].map((m) => m[1]))];
const TELEMETRY_URL = /\b(?:static\.cloudflareinsights\.com|googletagmanager\.com|google-analytics\.com|connect\.facebook\.net|static\.hotjar\.com|clarity\.ms|posthog\.com|cdn\.mxpnl\.com|cdn\.segment\.com|browser\.sentry-cdn\.com)\b/i;
const APPLE_FONT = /@font-face|\b(?:SF Pro|San Francisco|SF Symbols|sf-symbols)\b/i;
const PIXEL_POLICY = "src/app/(public)/_pixel-policy.ts";
const telemetryIn = (root: string) =>
  globSync("src/**/*.{ts,tsx,css}", { cwd: root }).filter((f) => f !== PIXEL_POLICY && TELEMETRY_URL.test(code(readFileSync(join(root, f), "utf8")))).sort();
const appleFontsIn = (root: string) =>
  globSync("src/**/*.{ts,tsx,css}", { cwd: root }).filter((f) => APPLE_FONT.test(code(readFileSync(join(root, f), "utf8")))).sort();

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

it("no SaaS telemetry, screen recorder or ad SDK in the lockfile or src (outside _pixel-policy), and no Apple fonts or SF Symbols", () => {
  const lock = readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8");
  expect(lock).toMatch(/^ {2}'?next@/m); // the names stand where the rule looks
  expect(recorders(lock)).toEqual([]);
  expect(recorders(`${lock}\n  rrweb@2.0.0:\n    resolution: {}\n  '@sentry-internal/replay@9.1.0':\n  '@vercel/analytics@1.5.0':\n`)).toEqual(["rrweb", "@sentry-internal/replay", "@vercel/analytics"]);
  expect(telemetryIn(ROOT)).toEqual([]);
  expect(appleFontsIn(ROOT)).toEqual([]);
  const dir = mkdtempSync(join(tmpdir(), "sdk-font-rule-"));
  try {
    const put = (f: string, s: string) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); };
    put("src/app/(app)/layout.tsx", `<script src="https://static.cloudflareinsights.com/beacon.min.js" />`);
    put(PIXEL_POLICY, `const u = "https://www.google-analytics.com/g/collect";`);
    put("src/styles/extra.css", `@font-face { font-family: "SF Pro"; }`);
    put("src/components/icon.tsx", `export const X = () => <span>SF Symbols</span>;`);
    expect(telemetryIn(dir)).toEqual(["src/app/(app)/layout.tsx"]);
    expect(appleFontsIn(dir)).toEqual(["src/components/icon.tsx", "src/styles/extra.css"]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
