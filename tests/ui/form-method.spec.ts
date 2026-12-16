// HYG-AUDIT-105 browser evidence (SEC-7): a sign-in submitted before React hydrates must not put what was typed into the
// address. JavaScript is off for the whole page, which holds the pre-hydration moment open: the staff sign-in on the app host and
// the vendor sign-in on the vendor host are filled with synthetic values and submitted natively. The request the browser sends is
// a POST whose URL has no query and neither value, and whose body has both. The app host answers the page again (Next.js renders a
// page for a URL-encoded POST that names no Server Action); the vendor host refuses it with its plain 404 (SEC-21: no form-encoded
// body on the vendor host). The request is what is checked, not page.url(): the browser shows its own error page for that 404.
// Red without the fix: both were bare GET forms, so the email and the password landed in the URL. The static rule for every form
// in src is tests/ui/form-method.test.ts.
// Runs on request: RUN_UI=1 BASE_URL=... VENDOR_URL=... PLAYWRIGHT_CORE=... node tests/ui/form-method.spec.ts out-dir
// Seed: tests/ui/seeds/vendor-team.seed.ts — run: pnpm ui:run tests/ui/form-method.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { mkdirSync, writeFileSync } from "node:fs";

if (!process.env.RUN_UI) {
  const { it } = await import("vitest");
  it.skip("browser evidence (RUN_UI=1)", () => {});
} else {
  await run();
}

async function run() {
  const { chromium } = await import(`${process.env.PLAYWRIGHT_CORE}/index.mjs`);
  const OUT = process.argv[2];
  mkdirSync(OUT, { recursive: true });
  const report: { flow: [string, unknown][]; console: string[]; error: string | null } = { flow: [], console: [], error: null };
  const email = "pra.hidrasi@klinik-sintetis.test"; // synthetic
  const password = "kata-sandi-sintetis-105"; // synthetic, never an account's
  const browser = await chromium.launch();
  try {
    const legs = [
      { host: "app", url: `${process.env.BASE_URL!}/masuk`, status: 200 },
      { host: "vendor", url: `${process.env.VENDOR_URL!}/vendor/masuk`, status: 404 },
    ];
    for (const leg of legs) {
      const check = (name: string, ok: boolean) => report.flow.push([`${leg.host}: ${name}`, ok]);
      const ctx = await browser.newContext({ javaScriptEnabled: false });
      const page = await ctx.newPage();
      let submitted = false;
      page.on("console", (m: { type(): string; text(): string }) => {
        // The vendor host's refusal of the submitted POST is the expected 404, nothing else is.
        if (m.type() !== "error" || (leg.status === 404 && submitted && /status of 404/.test(m.text()))) return;
        report.console.push(`${leg.host}: ${m.text()}`);
      });
      const opened = await page.goto(leg.url);
      check("the sign-in opens", opened?.status() === 200);
      const form = page.locator("form").filter({ has: page.getByLabel(/kata sandi/i) }).first();
      check('the sign-in form declares method="post"', (await form.getAttribute("method")) === "post");
      await page.getByLabel(/email/i).fill(email);
      await page.getByLabel(/kata sandi/i).fill(password);
      const answer = page.waitForResponse((r: { request(): { isNavigationRequest(): boolean } }) => r.request().isNavigationRequest());
      submitted = true;
      await page.getByRole("button", { name: /^masuk$/i }).click();
      const response = await answer;
      const request = response.request();
      const sent = new URL(request.url());
      const body = new URLSearchParams(request.postData() ?? "");
      check("the browser sends a POST", request.method() === "POST");
      check("to the page's own address, with no query", sent.href === leg.url);
      check("the password is not in the address", !decodeURIComponent(sent.href).includes(password));
      check("the email is not in the address", !decodeURIComponent(sent.href).includes(email));
      check("both values are in the body", body.get("email") === email && body.get("password") === password);
      check(`answered ${leg.status}`, response.status() === leg.status);
      if (leg.host === "vendor") check("refused by the host policy", response.headers()["x-host-policy"] === "refused");
      await ctx.close();
    }
  } catch (e) {
    report.error = String(e);
  } finally {
    await browser.close();
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  }
  if (report.error) process.exit(1);
}
