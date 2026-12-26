// Browser specs never wait for the app root "/" itself (docs/ui-runs.md, HYG-AUDIT-70/74): "/" streams a redirect (a meta-refresh
// hard navigation) to the role's landing page or /aktifkan-2fa, which can overtake the spec's next goto on a slower runner — the
// nightly's situs run got a null response from `goto("/situs")`. A sign-in wait must end past "/" (a URL pattern after the root, or
// a predicate that excludes it). lazy: a line check; a wait split across lines or built from a variable is not seen.
import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const specs = execFileSync("git", ["ls-files", "tests/ui/*.spec.ts"], { encoding: "utf8" }).split("\n").filter((f) => f && existsSync(f));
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

// A page whose loading state shows its heading: a wait for that heading ends before the page's content is there, so the spec also waits
// with loaded() (tests/ui/support/loaded.ts) unless its next step waits by itself (reported: lead.spec.ts read the skeleton in 5 of 8
// runs). lazy: text rules; a wait split across lines, a heading taken from a variable of another spec, or a page that hides its
// title in a component of its own beside the fallback is not seen.
// The list beside its record is the slot @daftar (ADAPTIVE.md section 13): it is shown at the address of the list. A heading may also
// come from a constant that is spread: const HEAD = { title: "Antrean", ... }, then <ListPage {...HEAD}>.
const loadingRoutes: RegExp[] = [];
const loadingTitles = new Set<string>();
for (const f of globSync("src/app/(app)/**/{page,report-page}.tsx")) {
  const s = readFileSync(f, "utf8");
  for (const m of s.matchAll(/<Suspense\s+fallback=\{/g)) {
    let end = m.index + m[0].length;
    for (let depth = 1; depth > 0; end++) depth += s[end] === "{" ? 1 : s[end] === "}" ? -1 : 0;
    const fallback = s.slice(m.index + m[0].length, end - 1);
    const component = s.slice(Math.max(...["\nexport ", "\nfunction ", "\nasync function "].map((x) => s.lastIndexOf(x, m.index))), m.index);
    // the heading is in the fallback, or beside it
    const shown = /PageTitle|<h1|DashboardSkeleton|state=\{\{ kind: "loading"/.test(fallback) ? fallback : /PageTitle|<h1|DashboardHeader/.test(component) ? component : null;
    if (shown === null) continue;
    const route = f.replace("src/app/(app)", "").replace("/@daftar/", "/").replace("/_components/", "/[report]/").replace(/\/[^/]+$/, "");
    loadingRoutes.push(new RegExp(`^${route.replace(/\[[^\]]+\]/g, "[^/]+")}$`));
    const constant = (name?: string) => new RegExp(`const ${name} = "([^"]+)"`).exec(s)?.[1];
    for (const t of shown.matchAll(/title=(?:"([^"]+)"|\{(\w+)\})|\{\.\.\.(\w+)\}/g)) {
      const spread = t[3] ? new RegExp(`const ${t[3]} = \\{[^}]*?\\btitle: (?:"([^"]+)"|(\\w+))`).exec(s) : null;
      const title = t[1] ?? spread?.[1] ?? constant(t[2] ?? spread?.[2]);
      if (title) loadingTitles.add(title);
    }
  }
}
const whileLoading = (path: string) => loadingRoutes.some((r) => r.test(path.replace(/\$\{[^}]+\}/g, "x").replace(/[?#].*/, "")));
const HEADING_WAIT = /await [\w.]+\.(?:locator\("main(?::visible)?"\)\.)?(?:getByRole\("heading"[^;]*?|locator\("[^"]*h1[^;]*?)\.waitFor\([^)]*\)(?:\.catch\([^;]*\))?;/g;
const WAITS_ITSELF = /^(await )?[^;]*\.(waitFor\(|waitForURL|waitForSelector|click\(|fill\(|check\(|setInputFiles|goto\(|reload\()|^(const \w+ = )?await (pickOption|loaded)\(|Date\.now\(\)|^const \w+ = await admin\.query/;
const MAY_NOT_WAIT = /^[^;]*\.waitFor\([^;]*\.catch\(/; // a wait whose time limit is swallowed: the step after it reads whatever is there
function readsWhileLoading(text: string): string[] {
  const lines = text.split("\n");
  // a sweep takes its pages from the menu
  const visits = /\bmenuFor\(/.test(text) || [...text.matchAll(/["'`](?:\$\{\w+\})?(\/[a-z][^"'`\s]*)["'`]/g)].some((m) => whileLoading(m[1]));
  return lines.flatMap((l, i) => [...l.matchAll(HEADING_WAIT)].flatMap((m) => {
    const rest = l.slice(m.index + m[0].length).trim();
    const next = rest && !rest.startsWith("//") ? rest : (lines.slice(i + 1).map((x) => x.trim()).find((x) => x && !x.startsWith("//")) ?? "");
    if (WAITS_ITSELF.test(next) && !MAY_NOT_WAIT.test(next)) return [];
    const name = /name: "([^"]+)"/.exec(m[0])?.[1];
    const path = lines.slice(Math.max(0, i - 3), i + 1).flatMap((x) => [...x.matchAll(/goto\(["'`]\$\{\w+\}(\/[^"'`]*)["'`]/g)]).at(-1)?.[1];
    const early = name ? loadingTitles.has(name) : /name: \/|level: [2-6]/.test(m[0]) ? false : path ? whileLoading(path) : visits;
    return early ? [`${i + 1}: ${m[0]}`] : [];
  }));
}

describe("browser specs do not read a page that is still loading", () => {
  const all = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "tests/ui/*.spec.ts"], { encoding: "utf8" }).split("\n")
    .filter((f) => f && existsSync(f) && !/\/(vendor|tenant-provisioning|templates)[\w-]*\.spec\.ts$/.test(f)); // the vendor console and the dev gallery, not src/app/(app)
  it("knows the pages that show their heading while loading", () => {
    expect([...loadingTitles]).toEqual(expect.arrayContaining(["Lead & Pipeline", "Antrean", "Saya"]));
    expect([whileLoading("/lead?tahap=all"), whileLoading("/pendampingan/${seed.visit}"), whileLoading("/stok/item")]).toEqual([true, true, false]);
  });
  it.each([
    ['await p.goto(`${BASE}/lead`);\nawait p.getByRole("heading", { level: 1 }).waitFor();\nconst t = await main(p);', 1],
    ['await p.getByRole("heading", { name: "Antrean" }).waitFor(); // the board\nconst t = await main(p);', 1],
    ['await p.goto(`${BASE}/lead`);\nawait p.getByRole("heading", { level: 1 }).waitFor(); await loaded(p);\nconst t = await main(p);', 0],
    ['await p.goto(`${BASE}/lead`);\nawait p.getByRole("heading", { level: 1 }).waitFor();\nawait p.getByRole("table").waitFor();', 0],
    ['await p.goto(`${BASE}/lead`);\nawait p.getByRole("heading", { level: 1 }).waitFor().catch(() => undefined);\nconst t = await main(p);', 1],
    ['await p.goto(`${BASE}/lead`);\nawait p.getByRole("heading", { level: 1 }).waitFor();\nawait p.locator("svg").waitFor({ timeout: 10_000 }).catch(() => undefined);', 1],
    ['const pages = nav.menuFor(role);\nawait p.goto(`${BASE}${href}`);\nawait p.locator("main h1, main h2").first().waitFor({ timeout: 10_000 }).catch(() => {});\nconst t = await main(p);', 1],
    ['await p.goto(`${BASE}/stok/item`);\nawait p.getByRole("heading", { level: 1 }).waitFor();\nconst t = await main(p);', 0],
  ] as const)("the rule judges %s", (t, n) => expect(readsWhileLoading(t)).toHaveLength(n));
  it.each(all)("%s", (f) => expect(readsWhileLoading(readFileSync(f, "utf8")), `add \`await loaded(page);\` (tests/ui/support/loaded.ts) after`).toEqual([]));
});

// After a press on a link the page before stays in the document, hidden: cacheComponents (next.config.ts) keeps it in React <Activity>
// with display: none (node_modules/next/dist/docs/01-app/02-guides/preserving-ui-state.md). A screen reader meets one main (measured
// 25 Dec 2026: one main in the accessibility tree, never two visible in a frame), so the pages are right; a spec that asks for a bare
// "main" finds two and stops (nightly runs of 21 to 24 Dec: cabang, katalog, layanan), or reads the page before. So: main:visible, or
// getByRole("main"). lazy: a selector kept in a variable and document.querySelector inside evaluate() are not seen.
const SELECTOR = /(?:locator|\$\$?eval|waitForSelector)(?:<[^>]*>)?\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g;
const bareMain = (l: string) => [...l.matchAll(SELECTOR)].some((m) =>
  /(?:^|[\s,(>+~])main(?![\w-]|:visible)/.test(m[2].replace(/\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]/g, "[]").replace(/"[^"]*"|'[^']*'/g, '""')));

describe("browser specs ask for the main that is shown", () => {
  it.each([
    ['const main = (p: Page) => p.locator("main").innerText();', true],
    ["await p.locator(`main form[aria-label='${x}']`).click();", true],
    ['await p.locator("main:visible h1, main h2").first().waitFor();', true],
    ['await p.locator("main:visible").innerText();', false],
    ['await p.getByRole("main").innerText();', false],
    ['await p.locator("[data-area=main] a, #main-menu a").click();', false],
  ] as const)("the rule judges %s", (l, expected) => expect(bareMain(l)).toBe(expected));
  it.each(specs)("%s", (f) => {
    const hits = readFileSync(f, "utf8").split("\n").flatMap((l, i) => (bareMain(l) ? [`${f}:${i + 1}: ${l.trim()}`] : []));
    expect(hits, "write main:visible").toEqual([]);
  });
});
