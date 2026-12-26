// Tindak Lanjut: whoever does the task reaches the patient from the row. The conversation first, then the number for a role that sees it in
// full; a masked role gets no number, and a patient the list hides or who refused promotion is not even looked up.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ role: "manager", sql: [] as { q: string; ids: string[] }[], list: { can_write: true, followups: [] as object[] } }));
const db = { query: async (q: string, v?: [string[]]) => {
  if (!v) return { rows: [] }; // the zones of the branches: no person in it
  if (q.includes("clinic_message_facts")) return { rows: [{ r: { clinic: "Klinik Uji", contact: null, site_slug: null, vendor: null, officer: null } }] }; // the clinic's own words for the texts
  io.sql.push({ q, ids: v[0] });
  return { rows: q.includes("conversations") ? v[0].filter((id) => id === "p-chat").map((id) => ({ patient_id: id, id: "c1" })) : v[0].map((id) => ({ patient_id: id, value: "+6281100000001" })) };
} };
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/lead" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { actingRole: io.role } } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), renderedContext: () => ({}) }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (d: unknown) => unknown) => fn(db) }));
vi.mock("../../src/modules/crm/followups/followups", async (real) => ({ ...(await real<object>()), followupList: async () => io.list, followupPage: async () => io.list }));
const { loadFollowups } = await import("../../src/app/(app)/lead/data");
const { FollowupItem } = await import("../../src/app/(app)/lead/forms");

const f = (patient_id: string | null, over: object = {}) => ({ patient_id, consent_masked: false, promo_blocked: false, ...over });
const contact = async (role: string) => {
  io.role = role;
  const r = await loadFollowups("open", "all");
  if (r.kind !== "ok") throw new Error(r.kind);
  return r.contact;
};
beforeEach(() => { io.sql = []; io.list = { can_write: true, followups: [f("p-chat"), f("p-phone"), f("p-hidden", { consent_masked: true }), f("p-no-promo", { promo_blocked: true }), f(null)] }; });

it("reads the way to the patient, never for a hidden patient or one who refused promotion", async () => {
  const c = await contact("manager");
  expect(Object.keys(c).sort()).toEqual(["p-chat", "p-phone"]);
  expect(c["p-chat"].conversation).toBe("c1");
  expect(c["p-phone"].phone).toBe("+6281100000001");
});
it("a masked role gets no number", async () => {
  const c = await contact("central_cs");
  expect(io.sql.some((x) => x.q.includes("contact_points"))).toBe(false);
  expect(c["p-phone"]).toEqual({ conversation: null, phone: null, masked: true });
});
it("a reader who does not do the task gets nothing", async () => {
  io.list.can_write = false;
  expect(await contact("finance")).toEqual({});
  expect(io.sql).toEqual([]);
});
it("the row shows the way, and no button without one", () => {
  const html = (contact: unknown) => renderToStaticMarkup(createElement(FollowupItem, { ctx: {}, id: "f1", name: "Pasien Uji", detail: "", cells: [], me: "s1", assignee: null, snoozeMin: "2026-12-25", snoozeMax: "2027-03-01", view: "terbuka", scope: "all", contact } as never));
  expect(html({ conversation: "c1", phone: "+62811", masked: false })).toContain('href="/pesan/c1"');
  expect(html({ conversation: null, phone: "+62811", masked: false })).toContain('href="tel:+62811"');
  expect(html({ conversation: null, phone: null, masked: true })).not.toContain("Hubungi");
});
it("the complaint of a low score stands in the row's menu, under the daily actions, and never on the row", async () => {
  const { complaintWay } = await import("../../src/app/(app)/lead/complaint-link");
  const row = (complaint: object) => renderToStaticMarkup(createElement(FollowupItem, { ctx: {}, id: "f1", name: "Pasien Uji", detail: "", cells: [], me: "s1", assignee: null, snoozeMin: "2026-12-25", snoozeMax: "2027-03-01", view: "terbuka", scope: "all", complaint } as never));
  expect(row({ survey: "v1" })).not.toMatch(/Keluhan/);
  expect(row({ survey: "v1" })).toContain('aria-label="Aksi lain untuk Pasien Uji"');
  expect(complaintWay({ survey: "v1" })).toEqual({ label: "Laporkan Keluhan", href: "/keluhan/lapor?survei=v1" });
  expect(complaintWay({ survey: "v1", reported: "k1" })).toEqual({ label: "Buka Keluhan", href: "/keluhan/k1" }); // never a second report
});
