// Many pages show their heading while the rest still loads (a Suspense fallback of the page title and LoadingList or DashboardSkeleton,
// and React may reveal the content some time after the load event). A spec that waits for the heading alone then reads the
// skeleton: "not in the list" passes on nothing, and a value is missing on a slow run. So after waiting for a heading:
//   await page.getByRole("heading", { level: 1 }).waitFor(); await loaded(page);
// It ends when no loading placeholder (components/ui/states.tsx, components/dashboard/skeleton.tsx) is visible, and fails at the
// page's own time limit. tests/platform/ui-spec-waits.test.ts names the waits that need it.
type Page = { locator(s: string): { first(): { waitFor(o: { state: "hidden" }): Promise<void> } } };

// `page` is a Playwright Page (the specs type it by hand, so it is taken structurally, like targets()).
export async function loaded(page: object): Promise<void> {
  await (page as Page).locator('[role="status"][aria-busy="true"]:visible').first().waitFor({ state: "hidden" });
}

// For a page that may still send the browser on after its load event (a redirect inside a Suspense boundary leaves as a new document about a
// second later): between the two documents no placeholder is visible, so loaded() alone ends there. This ends when the shown <main> has text,
// nothing in it loads, and the address and the state are the same twice in a row. false: it did not within `ms`.
type Settling = { evaluate<T>(f: () => T): Promise<T>; waitForTimeout(ms: number): Promise<void> };
export async function arrived(p: object, ms = 20_000): Promise<boolean> {
  const page = p as Settling;
  for (let end = Date.now() + ms, last = ""; Date.now() < end; await page.waitForTimeout(150)) {
    const now = await page.evaluate(() => {
      const main = [...document.querySelectorAll<HTMLElement>("main")].find((m) => m.checkVisibility({ visibilityProperty: true }));
      const busy = [...document.querySelectorAll('[role="status"][aria-busy="true"]')].some((e) => e.checkVisibility({ visibilityProperty: true }));
      return document.readyState === "complete" && main?.innerText.trim() && !busy ? `${performance.timeOrigin} ${location.href}` : "";
    }).catch(() => ""); // the document was replaced under the question
    if (now && now === last) return true;
    last = now;
  }
  return false;
}

// A key or a press before hydration does nothing. This ends when React holds the shown element and its listeners stand (two frames later).
type Hydrating = { waitForFunction(f: (s: string) => boolean, a: string, o?: { timeout?: number }): Promise<unknown>; evaluate<T>(f: () => T | Promise<T>): Promise<T> };
export async function hydrated(p: object, selector = 'nav[aria-label="Menu utama"] a[href], nav[aria-label="Menu utama"] button', ms = 20_000): Promise<void> {
  const page = p as Hydrating;
  await page.waitForFunction((s) => [...document.querySelectorAll(s)].some((e) => Object.keys(e).some((k) => k.startsWith("__reactProps"))), selector, { timeout: ms });
  await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(null))); setTimeout(() => r(null), 1000); })); // a tab that is not drawn has no frames
}
