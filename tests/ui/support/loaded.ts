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
