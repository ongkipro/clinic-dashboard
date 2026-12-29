// The acts of a console row (DEC-384, V-05, V-20): one button, the others in its "..." menu, the one that ends something last; no question or form
// stands in the row before it is asked, and a domain offers exactly the steps its state allows.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ refresh: vi.fn() }) }));
import { DomainActions } from "../../src/app/vendor/domain/actions";
import { SessionRowActions } from "../../src/app/vendor/sesi/session-actions";
import { WithdrawForm } from "../../src/app/vendor/sambungan-api/actions";

const words = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
/** The row's buttons, and those of its menu. */
function acts(html: string) {
  const [row, menu = ""] = html.replace(/<dialog[\s\S]*?<\/dialog>/g, "").split(/(?=<div[^>]*popover="auto")/);
  return { row: words(row).filter(Boolean), menu: words(menu) };
}
const domain = (x: object, mayStop = true) => renderToStaticMarkup(h(DomainActions, { scope: "all", mayStop, d: { id: "d", name: "klinik.test", state: "checking", step: null, mine: false, slot: 1, noted: "all", ...x } }));

it("a domain offers the steps of its state, one of them as the button", () => {
  expect(acts(domain({ step: "record" }))).toEqual({ row: ["Catat Sudah Dipasang"], menu: ["Periksa Ulang", "Hentikan"] });
  expect(acts(domain({ step: "record", slot: null }))).toEqual({ row: ["Periksa Ulang"], menu: ["Hentikan"] });
  expect(acts(domain({ step: "confirm" }))).toEqual({ row: ["Pastikan"], menu: ["Batalkan Catatan", "Hentikan"] });
  expect(acts(domain({ step: "confirm", mine: true }))).toEqual({ row: ["Batalkan Catatan"], menu: ["Hentikan"] }); // who recorded never confirms
  expect(acts(domain({ step: "clean", state: "removed" }))).toEqual({ row: ["Catat Sudah Dihapus"], menu: [] });
  expect(acts(domain({ state: "active" }, false))).toEqual({ row: ["Periksa Ulang"], menu: [] }); // may not stop
  expect(acts(domain({ state: "removed" }))).toEqual({ row: [], menu: [] });
});

it("a session is extended once, and ending stands last", () => {
  const of = (extended: boolean) => acts(renderToStaticMarkup(h(SessionRowActions, { sessionId: "s", clinic: "Klinik Sintetis", extended }))).menu;
  expect(of(false)).toEqual(["Perpanjang", "Akhiri Sesi"]);
  expect(of(true)).toEqual(["Akhiri Sesi"]);
});

it("no form stands in a row before it is asked for", () => {
  for (const html of [domain({ step: "record" }), renderToStaticMarkup(h(WithdrawForm, { id: "k", name: "Situs" })), renderToStaticMarkup(h(SessionRowActions, { sessionId: "s", clinic: "Klinik Sintetis", extended: false }))]) {
    expect(html).not.toMatch(/<form|<input| style=/);
  }
});
