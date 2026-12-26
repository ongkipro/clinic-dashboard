// HYG-AUDIT-85 — runtime action sweep: every control inside <main> on every menu page is exercised once, by the first role (in
// ORDER below) whose menu holds the page, at 1440 px. It answers the owner's "does every button do what it says" (2026-12-15) for
// the controls the per-feature specs never click: links are opened (status, not-found, error boundary, console, a bounce to the
// sign-in or lock page), buttons / summaries / tabs are clicked on the live page and judged by what happened — a navigation, a
// dialog, a server action, a download, a change inside <main> or a new overlay — and a control that did none of these is DEAD. A
// click that raises a page error, a console error or the error boundary, or ends on the sign-in or lock page, is ERROR.
// `native-validation` means the browser stopped an empty required form: that submit is not exercised here (the per-feature specs
// fill their forms). Synthetic tenant of the nav-sweep seed (16 roles, mostly empty lists: row actions are the per-feature specs'
// job); every write lands in the throwaway database. Session-ending controls (Keluar, Kunci, …) and a confirmation whose question
// says it ends a person's sessions (ending a duty or membership, revoking a role or sessions: the sweep's own roles would be signed
// out) are listed, never clicked.
// SHARD=k/n sweeps every n-th page (the nightly runs `SHARD=1/4` to `4/4`, each one seed and well inside its per-spec cap);
// ACTION_SWEEP_BUDGET_S (default 780) counts from the seed's sign-in (the oldest storage state) and stops starting new controls
// after that many seconds: every role's session idle-locks 15 min after the seed unless used (SET-35 default), so no role starts
// late enough to meet its lock, and the run stays under the nightly's 1200 s cap. An overrun fails the "within budget" flow.
// Seed: tests/ui/seeds/nav-sweep.seed.ts — run: pnpm ui:run tests/ui/action-sweep.spec.ts SHARD=1/4 (then SHARD=2/4) (then SHARD=3/4) (then SHARD=4/4)
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loaded } from "./support/loaded.ts";

type Kind = "link" | "button" | "summary" | "tab";
type Control = { idx: number; key: string; kind: Kind; name: string; href: string; external: boolean; download: boolean; submit: boolean; endsSessions: boolean; disabled: boolean; selected: boolean; reason: string; anchor: "" | "ok" | "missing" };
type Outcome = "nav" | "dialog" | "submit" | "change" | "download" | "file" | "print" | "native-validation" | "current" | "anchor" | "skipped" | "DEAD" | "ERROR";
type Row = { role: string; page: string; control: string; kind: Kind; outcome: Outcome; note: string };
type Req = { method(): string; headers(): Record<string, string> };

// fo_cashier first: its DEC-010 server-side idle lock must not lapse while earlier roles run (as in nav-sweep).
const ORDER = ["fo_cashier", "owner", "manager", "admin_pusat", "finance", "bc", "doctor", "nurse", "therapist", "pharmacist",
  "purchasing", "marketing", "central_cs", "records_officer", "facility_head", "auditor"] as const;
// Never clicked: they end or lock the sweep's own session.
const SESSION_ENDING = /^(keluar|kunci( layar)?|keluar dari semua perangkat|akhiri semua sesi|cabut semua sesi)\b/i;
// The app's error boundaries and not-found page (src/app/error.tsx, src/app/(app)/error.tsx, src/app/not-found.tsx).
const BROKEN = /halaman ini belum dapat ditampilkan|data halaman ini belum (?:dapat|bisa) dimuat|halaman tidak ditemukan|this page could not be found|application error/i;
// Where a lost or locked session lands (src/app/(auth)): reaching one of these without asking for it is ERROR.
const SIGNED_OUT = /^\/(masuk|terkunci|aktifkan-2fa|verifikasi|undangan)(\/|$)/;
const NOISE = /status of 40[134]\b|caret-color|net::ERR_NETWORK_CHANGED/; // expected refusals and a known benign warning (nav-sweep)
const CAP = 200; // controls per page (Jadwal Staf: four time pickers per person per day); more fails a flow instead of passing unswept
// A new child of <body> counts as a change only when it is an overlay (a portal left behind or a stray node is not an outcome).
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';

// Five minutes pass for the exports made so far: their rows in the audit log are the counter (export_allowance, 0214). Only in this run's own
// throwaway database, whose log otherwise refuses a change.
async function laterForExports() {
  const url = process.env.BOOKING_OTP_DB_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\/rls_[0-9a-f]{12}$/.test(url)) return;
  const { testClient } = await import("../rls/harness");
  const db = testClient({ connectionString: url });
  await db.connect();
  try {
    await db.query("set session_replication_role = replica");
    await db.query("update audit_events set at = at - interval '6 minutes' where action = 'export' and at > now() - interval '5 minutes'");
  } finally {
    await db.end();
  }
}

async function run() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const nav = await import("../../src/components/shell/nav");
  const BASE = process.env.BASE_URL ?? "http://localhost:3911";
  const STATES = process.env.SWEEP_STATES ?? "";
  const OUT = process.argv[2] ?? "/tmp/action-sweep";
  const SHOTS = join(OUT, "shots");
  mkdirSync(SHOTS, { recursive: true });
  const [shardK, shardN] = (process.env.SHARD ?? "1/1").split("/").map(Number);
  const budgetMs = Number(process.env.ACTION_SWEEP_BUDGET_S ?? 780) * 1000;
  const t0 = Date.now();

  // One sweeping role per page: the first role in ORDER whose menu (or Saya list) holds it.
  const missingStates = ORDER.filter((r) => !existsSync(join(STATES, `${r}.json`)));
  // The seed's sign-in time: the oldest storage state (each role's session was last active when its state was written).
  const started = Math.min(t0, ...ORDER.filter((r) => !missingStates.includes(r)).map((r) => statSync(join(STATES, `${r}.json`)).mtimeMs));
  const owner = new Map<string, string>();
  for (const role of ORDER.filter((r) => !missingStates.includes(r))) {
    for (const p of [...nav.menuFor(role).flatMap((g) => g.pages), ...nav.sayaFor(role)]) if (!owner.has(p.href)) owner.set(p.href, role);
  }
  const pages = [...owner.entries()].filter((_, i) => i % shardN === shardK - 1);
  const rows: Row[] = [];
  const consoleErrors: string[] = [];
  const capped: string[] = [];
  const redirected: string[] = []; // menu pages that answered on another path (allowed: some entries redirect by design)
  const empty: string[] = []; // pages with no control in <main>
  const visitedLinks = new Map<string, string>(); // role|href → outcome note: a link shared by many pages is opened once per role
  let limited = 0; // exports refused by RATE-5, each fetched again after its five minutes
  let budgetExceeded = false;
  let crashed = "";

  const browser = await chromium.launch();
  try {
    for (const role of ORDER) {
      if (budgetExceeded) break;
      const mine = pages.filter(([, r]) => r === role).map(([href]) => href);
      if (!mine.length) continue;
      const ctx = await browser.newContext({ storageState: JSON.parse(readFileSync(join(STATES, `${role}.json`), "utf8")), viewport: { width: 1440, height: 900 }, acceptDownloads: true });
      try {
        const page = await ctx.newPage();
        let stepErrors: string[] = [];
        page.on("console", (m: { type(): string; text(): string }) => { if (m.type() === "error" && !NOISE.test(m.text())) stepErrors.push(`console: ${m.text().slice(0, 160)}`); });
        page.on("pageerror", (e: Error) => stepErrors.push(`pageerror: ${e.message.slice(0, 160)}`));
        let nativeDialog = "";
        // A beforeunload question (an editor with unsaved edits, HYG-AUDIT-86) is accepted so the sweep moves on; other dialogs are dismissed.
        page.on("dialog", (d: { type(): string; message(): string; accept(): Promise<void>; dismiss(): Promise<void> }) => {
          if (d.type() === "beforeunload") { void d.accept(); return; }
          nativeDialog = `native ${d.type()}: ${d.message().slice(0, 80)}`; void d.dismiss();
        });
        // A file button opens the browser's file window, a print button its print window: neither leaves a mark on the page.
        let chooser = false;
        page.on("filechooser", () => { chooser = true; });
        await page.addInitScript(() => { window.print = () => { (window as unknown as { __printed: boolean }).__printed = true; }; });
        let serverActions = 0;
        let inflight = 0; // server actions still running: one that lands later would be credited to the next control
        const isAction = (r: Req) => r.method() === "POST" && !!r.headers()["next-action"];
        page.on("request", (r: Req) => { if (isAction(r)) { serverActions++; inflight++; } });
        const ended = (r: Req) => { if (isAction(r)) inflight = Math.max(0, inflight - 1); };
        page.on("requestfinished", ended);
        page.on("requestfailed", ended);

        const pathOf = (url: string) => new URL(url, BASE).pathname;
        // Landing on the sign-in or lock page without asking for it: the session was lost (expired, locked or ended by the control).
        const bounced = (asked: string) => SIGNED_OUT.test(pathOf(page.url())) && pathOf(page.url()) !== pathOf(asked);
        const settle = async () => {
          for (let i = 0, last = page.url(); i < 10; i++) { await page.waitForTimeout(150); if (page.url() === last) break; last = page.url(); }
          await page.waitForLoadState("load", { timeout: 10_000 }).catch(() => {});
          await page.locator("main:visible h1, main:visible h2").first().waitFor({ timeout: 10_000 }).catch(() => {}); await loaded(page).catch(() => {});
          for (let i = 0; inflight > 0 && i < 100; i++) await page.waitForTimeout(100);
        };
        // networkidle: hydration and streamed sections are in before the first click (a click before hydration would read DEAD).
        const open = async (href: string) => {
          const go = () => page.goto(`${BASE}${href}`, { waitUntil: "load" }).catch(() => null);
          // No answer at all: a redirect of the page before cut in, or the network of the machine changed (net::ERR_NETWORK_CHANGED). Asked once more;
          // a page that has none again reads as status 0 and is an ERROR.
          const res = (await go()) ?? (await go());
          await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
          await settle();
          return res?.status() ?? 0;
        };
        // The text of <main> without a running clock (role="timer", the Ruang stage time), which changes on its own.
        const mainText = async () => (await page.evaluate(() => {
          const m = document.querySelector<HTMLElement>("main");
          if (!m) return "";
          let t = m.innerText;
          for (const el of m.querySelectorAll<HTMLElement>('[role="timer"]')) if (el.innerText) t = t.split(el.innerText).join("");
          return t;
        }).catch(() => "")).trim();
        const controls = async (): Promise<Control[] | null> =>
          page.evaluate((origin: string) => {
            const main = document.querySelector("main");
            if (!main) return null;
            const seen = new Map<string, number>();
            const out: Control[] = [];
            let idx = 0;
            // The app's questions before ending someone's sessions (staf/forms.tsx, pengguna-akses, staf/[id]): the question is a
            // <p> child of the confirm button's grandparent (ConfirmSubmit's box, or the inline form). Only that paragraph is read,
            // so a nearby heading or column label never hides another button.
            const endsSessions = /\bsesi\S*\b[^.?\n]*\b(dicabut|berakhir)|keluar (dari sesi|pada permintaan)|perlu masuk lagi|\bcabut (semua )?sesi/i;
            for (const el of main.querySelectorAll<HTMLElement>('a[href], button, summary, [role="tab"], input[type="submit"], input[type="button"]')) {
              el.removeAttribute("data-sweep");
              // checkVisibility is also false inside a closed <details>: its content keeps client rects but is not rendered (no name,
              // and a click times out under whatever is drawn there).
              if (!el.getClientRects().length || !el.checkVisibility({ visibilityProperty: true })) continue;
              const a = el instanceof HTMLAnchorElement ? el : null;
              const raw = a?.getAttribute("href") ?? "";
              const role = el.getAttribute("role") ?? "";
              const kind: Kind = a ? (raw.startsWith("#") ? "button" : "link") : el.tagName === "SUMMARY" ? "summary" : role === "tab" ? "tab" : "button";
              // Accessible name in accname order (aria-labelledby, aria-label, label, content, title), so a picker labelled by
              // <label for> is not reported as unnamed.
              const byIds = (ids: string | null) => (ids ?? "").split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.innerText ?? "").join(" ");
              const label = (el.id ? document.querySelector<HTMLElement>(`label[for="${CSS.escape(el.id)}"]`) : null) ?? el.closest("label");
              const name = (byIds(el.getAttribute("aria-labelledby")) || el.getAttribute("aria-label") || label?.innerText || el.innerText
                || (el as HTMLInputElement).value || el.title || "").trim().replace(/\s+/g, " ").slice(0, 80);
              const href = a ? a.href : "";
              const base = `${kind}|${name}|${href.replace(origin, "")}`;
              const n = (seen.get(base) ?? 0) + 1;
              seen.set(base, n);
              const btn = el as HTMLButtonElement;
              el.setAttribute("data-sweep", String(idx));
              const described = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.innerText ?? "").join(" ");
              const chosen = ["aria-checked", "aria-selected"].some((x) => el.getAttribute(x) === "true") || ["on", "active", "checked"].includes(el.getAttribute("data-state") ?? "");
              out.push({ idx: idx++, key: `${base}|${n}`, kind, name, href: href.replace(origin, ""), external: !!a && !href.startsWith(origin),
                download: !!a && (a.hasAttribute("download") || /\/unduh[/?]|\/ekspor\/berkas\?|\/api\/|\/kewajiban\/ekspor\?|\.(pdf|csv|xml|zip)(\?|$)/i.test(href)),
                submit: (el.tagName === "BUTTON" && btn.type === "submit") || (el as HTMLInputElement).type === "submit",
                endsSessions: ((el.tagName === "BUTTON" && btn.type === "submit") || (el as HTMLInputElement).type === "submit")
                  && endsSessions.test(el.parentElement?.parentElement?.querySelector(":scope > p")?.textContent ?? ""),
                disabled: btn.disabled === true || el.matches(":disabled") || el.getAttribute("aria-disabled") === "true" || getComputedStyle(el).pointerEvents === "none",
                // The option already chosen in a one-of-many group (a tab, a segment) or the current page: pressing it again changes
                // nothing, which is right. A checkbox, switch or toggle button must still change when pressed, so it is not "chosen".
                selected: (["tab", "radio", "option", "menuitemradio"].includes(role) && chosen) || ["page", "step", "location", "true"].includes(el.getAttribute("aria-current") ?? ""),
                reason: (el.title || described).trim().replace(/\s+/g, " ").slice(0, 80),
                // An in-page link (#section) is judged by its target: clicking the current section changes nothing, which is right.
                anchor: ((h) => {
                  if (!h.startsWith("#") || h.length < 2) return "";
                  let id = h.slice(1);
                  try { id = decodeURIComponent(id); } catch { /* keep the raw fragment */ }
                  return document.getElementById(id) ? "ok" : "missing";
                })(raw) });
            }
            return out;
          }, new URL(BASE).origin) as Promise<Control[] | null>;

        for (const href of mine) {
          if (Date.now() - started > budgetMs) { budgetExceeded = true; break; }
          stepErrors = [];
          const status = await open(href);
          for (const e of stepErrors) consoleErrors.push(`${role} ${href} (load): ${e}`);
          stepErrors = [];
          if (status === 0 || status >= 400 || BROKEN.test(await mainText()) || bounced(href)) {
            rows.push({ role, page: href, control: "(page)", kind: "link", outcome: "ERROR", note: `status ${status}${bounced(href) ? ` sign-in or lock page ${pathOf(page.url())}` : ""}` });
            await page.screenshot({ path: join(SHOTS, `${role}-${href.replace(/\W+/g, "_")}-page.png`), fullPage: true }).catch(() => {});
            continue;
          }
          if (pathOf(page.url()) !== pathOf(href)) redirected.push(`${href} -> ${pathOf(page.url())}`);
          const done = new Set<string>();
          for (let n = 0; ; n++) {
            if (Date.now() - started > budgetMs) { budgetExceeded = true; break; }
            // A read that fails (no <main>, or the page re-rendered or redirected under it) is retried once on a settled page; a
            // second failure is ERROR, never a page that silently ends early.
            let list = await controls().catch(() => null);
            if (!list) { await settle(); list = await controls().catch(() => null); }
            if (!list) { rows.push({ role, page: href, control: "(controls)", kind: "button", outcome: "ERROR", note: `controls read failed at ${pathOf(page.url())}` }); break; }
            if (n === 0 && !list.length) empty.push(href);
            const next = list.find((c) => !done.has(c.key));
            if (!next) break;
            if (n >= CAP) { capped.push(`${role} ${href}`); break; }
            done.add(next.key);
            const label = next.name || "(tanpa nama)";
            try {
              if (next.disabled) { rows.push({ role, page: href, control: label, kind: next.kind, outcome: "skipped", note: next.reason ? `disabled: ${next.reason}` : "disabled, no reason given" }); continue; }
              if (SESSION_ENDING.test(next.name)) { rows.push({ role, page: href, control: label, kind: next.kind, outcome: "skipped", note: "session-ending" }); continue; }
              if (next.endsSessions) { rows.push({ role, page: href, control: label, kind: next.kind, outcome: "skipped", note: "ends a person's sessions" }); continue; }
              if (next.anchor) { rows.push({ role, page: href, control: label, kind: next.kind, outcome: next.anchor === "ok" ? "anchor" : "DEAD", note: `${next.anchor === "ok" ? "in-page" : "missing target"} ${next.href.replace(/^[^#]*/, "")}` }); continue; }
              if (next.kind === "link") {
                if (next.external) { rows.push({ role, page: href, control: label, kind: "link", outcome: "skipped", note: `external ${next.href.slice(0, 60)}` }); continue; }
                if (next.download) {
                  // A file: an attachment or a non-HTML body, not empty, and not the sign-in page a lost session redirects to.
                  let r = await ctx.request.get(`${BASE}${next.href}`).catch(() => null);
                  // RATE-5: the sixth export in five minutes is refused. Then five minutes pass, and the file must come.
                  if (r?.status() === 429) { limited++; await laterForExports(); r = await ctx.request.get(`${BASE}${next.href}`).catch(() => null); }
                  const h = r?.headers() ?? {};
                  const size = r && r.status() < 400 ? (await r.body().catch(() => Buffer.alloc(0))).length : 0;
                  const landed = r ? pathOf(r.url()) : "";
                  const file = /attachment/i.test(h["content-disposition"] ?? "") || !/text\/html/i.test(h["content-type"] ?? "");
                  const ok = !!r && r.status() < 400 && size > 0 && file && !(SIGNED_OUT.test(landed) && landed !== pathOf(next.href));
                  rows.push({ role, page: href, control: label, kind: "link", outcome: ok ? "download" : "ERROR", note: `GET ${r?.status() ?? 0} ${h["content-type"] ?? ""} ${size} B at ${landed}`.trim() });
                  continue;
                }
                const target = next.href.split("#")[0];
                const key = `${role}|${target}`;
                if (!visitedLinks.has(key)) {
                  stepErrors = [];
                  const s = await open(target);
                  const out = bounced(target);
                  const broken = s === 0 || s >= 400 || BROKEN.test(await mainText()) || out;
                  visitedLinks.set(key, broken || stepErrors.length ? `ERROR status ${s}${out ? ` sign-in or lock page ${pathOf(page.url())}` : ""} ${stepErrors.join("; ")}`.trim() : `nav ${s}`);
                  if (broken) await page.screenshot({ path: join(SHOTS, `${role}-${target.replace(/\W+/g, "_")}.png`), fullPage: true }).catch(() => {});
                  stepErrors = [];
                  await open(href);
                }
                const v = visitedLinks.get(key)!;
                rows.push({ role, page: href, control: label, kind: "link", outcome: v.startsWith("ERROR") ? "ERROR" : "nav", note: `${target} ${v}` });
                continue;
              }
              // Buttons, summaries, tabs: click on the live page and see what happened.
              const before = { url: page.url(), dialogs: await page.locator('[role="dialog"], [role="alertdialog"]').count(), text: await mainText() };
              // A required field left empty stops the submit in the browser (unless the form or button opts out of validation).
              const invalid = next.submit
                ? await page.evaluate((idx: number) => {
                    const el = document.querySelector<HTMLButtonElement>(`main [data-sweep="${idx}"]`);
                    const f = el?.form;
                    return !!f && !f.noValidate && !el!.formNoValidate && !f.checkValidity();
                  }, next.idx)
                : false;
              await page.evaluate((sel: string) => {
                const w = window as unknown as { __m: number; __mo?: MutationObserver };
                w.__m = 0;
                w.__mo?.disconnect();
                const main = document.querySelector("main");
                const ATTRS = ["open", "aria-expanded", "aria-selected", "aria-checked", "aria-pressed", "aria-current", "data-state", "hidden", "aria-invalid"];
                // Counted: a change inside <main> (a running clock excepted) or a new overlay at the <body> root (dialog, menu, list,
                // popover). The shell around <main> (sidebar, header) does not count.
                w.__mo = new MutationObserver((ms) => {
                  for (const m of ms) {
                    const overlay = m.target === document.body && m.type === "childList"
                      && [...m.addedNodes].some((x) => x instanceof Element && (x.matches(sel) || !!x.querySelector(sel)));
                    const t = m.target instanceof Element ? m.target : m.target.parentElement;
                    if (!overlay && (!t || !main?.contains(t) || t.closest('[role="timer"]'))) continue;
                    if (m.type !== "attributes" || ATTRS.includes(m.attributeName ?? "")) w.__m++;
                  }
                });
                w.__mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
              }, OVERLAY);
              stepErrors = [];
              nativeDialog = "";
              chooser = false;
              await page.evaluate(() => { (window as unknown as { __printed: boolean }).__printed = false; });
              const actionsBefore = serverActions;
              let downloaded = false;
              // One 900 ms window for every outcome (a 2.5 s download wait held every button click): a slower download behind a
              // server action still counts as a submit, and any other slow one shows as DEAD, never as a pass.
              const dl = page.waitForEvent("download", { timeout: 900 }).then(() => { downloaded = true; }).catch(() => {});
              const clicked = await page.locator(`main:visible [data-sweep="${next.idx}"]`).first().click({ timeout: 4000 }).then(() => true).catch((e: Error) => { stepErrors.push(`click: ${e.message.split("\n")[0].slice(0, 120)}`); return false; });
              await Promise.all([page.waitForTimeout(900), dl]);
              await settle();
              const mutations = await page.evaluate(() => (window as unknown as { __m?: number }).__m ?? 0).catch(() => 0);
              const printed = await page.evaluate(() => (window as unknown as { __printed?: boolean }).__printed === true).catch(() => false);
              const after = { url: page.url(), dialogs: await page.locator('[role="dialog"], [role="alertdialog"]').count(), text: await mainText() };
              const feedback = (await page.locator('main:visible [role="status"], main:visible [role="alert"], main:visible [aria-live]').allInnerTexts().catch(() => [] as string[])).join(" ").replace(/\s+/g, " ").slice(0, 120);
              let outcome: Outcome;
              if (!clicked) outcome = "ERROR";
              else if (stepErrors.length || BROKEN.test(after.text) || bounced(before.url)) outcome = "ERROR";
              else if (after.url !== before.url) outcome = "nav";
              else if (after.dialogs > before.dialogs || nativeDialog) outcome = "dialog";
              else if (downloaded) outcome = "download";
              else if (chooser) outcome = "file";
              else if (printed) outcome = "print";
              else if (serverActions > actionsBefore) outcome = "submit";
              else if (invalid) outcome = "native-validation";
              else if (mutations > 0 || after.text !== before.text) outcome = "change";
              else outcome = next.selected ? "current" : "DEAD";
              rows.push({ role, page: href, control: label, kind: next.kind, outcome, note: [stepErrors.join("; "), nativeDialog, after.url !== before.url ? after.url.replace(BASE, "") : "", feedback].filter(Boolean).join(" | ") });
              if (outcome === "DEAD" || outcome === "ERROR") await page.screenshot({ path: join(SHOTS, `${role}-${href.replace(/\W+/g, "_")}-${rows.length}.png`), fullPage: true }).catch(() => {});
              // Leave overlays and navigations behind: the next control is read on a fresh copy of the page.
              // A Radix popover (picker list, calendar, menu) is not a dialog, but while open it sets pointer-events: none on the
              // body, so every later click would time out: close it, and reload when it stays.
              const blocking = () => page.evaluate(() => getComputedStyle(document.body).pointerEvents === "none"
                || !!document.querySelector("[data-radix-popper-content-wrapper], [role='listbox'], [role='menu']")).catch(() => false);
              if (after.dialogs > before.dialogs || (await blocking())) { await page.keyboard.press("Escape").catch(() => {}); await page.waitForTimeout(200); }
              // A dialog Escape closed leaves the page as it was: no reload (a picker grid would otherwise reload per cell).
              const closed = (await page.locator('[role="dialog"], [role="alertdialog"]').count()) <= before.dialogs && !(await blocking());
              if (after.url !== before.url || outcome === "ERROR" || !closed) await open(href);
            } catch (e) {
              // A re-render or redirect mid-step (an execution context destroyed, a detached node): ERROR for this control, then a
              // fresh copy of the page, instead of losing the whole shard's report.
              rows.push({ role, page: href, control: label, kind: next.kind, outcome: "ERROR", note: `sweep step: ${(e as Error).message.split("\n")[0].slice(0, 120)}` });
              await open(href).catch(() => 0);
            }
          }
          for (const e of stepErrors) consoleErrors.push(`${role} ${href}: ${e}`);
          if (budgetExceeded) break;
        }
      } finally {
        await ctx.close().catch(() => {});
      }
    }
  } catch (e) {
    crashed = (e as Error).message.split("\n")[0].slice(0, 200);
  } finally {
    await browser.close().catch(() => {});
    const bad = rows.filter((r) => r.outcome === "DEAD" || r.outcome === "ERROR");
    const count = (o: Outcome) => rows.filter((r) => r.outcome === o).length;
    const noReason = rows.filter((r) => r.note === "disabled, no reason given").length;
    const sessionsSkipped = rows.filter((r) => r.note === "ends a person's sessions").length;
    const secs = Math.round((Date.now() - t0) / 1000);
    const fromSeed = Math.round((Date.now() - started) / 1000);
    writeFileSync(join(OUT, "sweep.json"), JSON.stringify({ shard: `${shardK}/${shardN}`, pages: pages.length, seconds: secs, secondsFromSeed: fromSeed, redirected, empty, rows }, null, 2));
    writeFileSync(join(OUT, "report.json"), JSON.stringify({
      error: crashed || null,
      layout: {},
      console: consoleErrors,
      flow: [
        [`action-sweep shard ${shardK}/${shardN}: ${pages.length} pages (${redirected.length} redirected, ${empty.length} without a control), ${rows.length} controls in ${secs} s, ${fromSeed} s after the seed's sign-in (nav ${count("nav")}, submit ${count("submit")}, dialog ${count("dialog")}, change ${count("change")}, download ${count("download")} of which ${limited} first refused by the export limit, file ${count("file")}, print ${count("print")}, native-validation ${count("native-validation")} (submit not exercised), current ${count("current")}, anchor ${count("anchor")}, skipped ${count("skipped")} of which disabled without a reason ${noReason} and ending a person's sessions ${sessionsSkipped})`, true],
        [`every role has a signed-in state${missingStates.length ? ` (missing: ${missingStates.join(", ")})` : ""}`, missingStates.length === 0],
        ["the shard has pages to sweep", pages.length > 0],
        ["every page swept within ACTION_SWEEP_BUDGET_S", !budgetExceeded],
        [`no page over ${CAP} controls${capped.length ? ` (${capped.join(", ")})` : ""}`, capped.length === 0],
        [`the sweep ran to the end${crashed ? ` (${crashed})` : ""}`, !crashed],
        [`no dead or broken control (${bad.length})`, bad.length === 0],
        ...bad.slice(0, 60).map((r) => [`${r.outcome} ${r.role} ${r.page} "${r.control}" (${r.kind}) ${r.note}`.slice(0, 240), false]),
      ],
    }, null, 2));
    console.log(`action-sweep ${shardK}/${shardN}: ${rows.length} controls on ${pages.length} pages; ${bad.length} dead/broken; ${OUT}/sweep.json`);
  }
}

// Entry last: the top-level await must not run before the constants above exist (TDZ).
if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}
