// What the app layout and a list with its open record hand to the parts of a page (contexts.ts) reaches them also when the part was evaluated
// again after its giver: `next dev` does that in the middle of an answer when a file is saved, and the server's HTML then lacked the plate of the
// title, the tabs, and the marks of the open row (hydration fault). A production server evaluates a module once per process.
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const ID = "019a29fd-05d8-750e-875b-4de1fb18d1da";
vi.mock("next/navigation", () => ({ usePathname: () => `/p/${ID}`, useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), useSelectedLayoutSegments: () => [ID] }));
const kept = () => Object.getOwnPropertySymbols(globalThis).filter((s) => s.description?.startsWith("clinic-dashboard.context."));

afterEach(() => {
  vi.unstubAllEnvs();
  for (const s of kept()) delete (globalThis as Record<symbol, unknown>)[s];
});

/** The parts, evaluated anew with everything they import. */
async function evaluated() {
  vi.resetModules();
  return { ...(await import("../../src/components/templates/title-tabs")), ...(await import("../../src/components/templates/list-record")) };
}
type Parts = Awaited<ReturnType<typeof evaluated>>;
const title = (gives: Parts, reads: Parts) =>
  renderToStaticMarkup(h(gives.TitleTabsProvider, { bar: "TABS", mark: "PLATE", children: [h(reads.TitleMark, { key: 1 }), h(reads.TitleTabs, { key: 2 })] }));
const row = (gives: Parts, reads: Parts) => renderToStaticMarkup(h(gives.ListRecord, { label: "Daftar", list: h(reads.RecordLink, { href: `/p/${ID}` }, "Baris"), children: "ISI" }));

describe("under next dev, a part evaluated after its giver", () => {
  it("a title still has the plate and the tabs of the layout", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const [before, after] = [await evaluated(), await evaluated()];
    expect(after.TitleMark).not.toBe(before.TitleMark);
    expect(title(before, after)).toBe(title(before, before));
    expect(title(before, after)).toMatch(/PLATE.*TABS/);
  });
  it("a row still knows that it stands in the list and that its record is open", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const [before, after] = [await evaluated(), await evaluated()];
    expect(row(before, after)).toBe(row(before, before));
    expect(/<a[^>]*>Baris/.exec(row(before, after))![0]).toMatch(/(?=.*data-record="")(?=.*aria-current="page")/);
  });
});

it("in production they are plain contexts, nothing is kept on the process", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const parts = await evaluated();
  expect(title(parts, parts)).toMatch(/PLATE.*TABS/);
  expect(kept()).toEqual([]);
});

it("the parts take their contexts from contexts.ts and make none of their own", () => {
  for (const f of ["title-tabs.tsx", "list-record.tsx"]) expect(readFileSync(new URL(`../../src/components/templates/${f}`, import.meta.url), "utf8")).not.toContain("createContext");
});
