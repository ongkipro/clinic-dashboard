// What makes an answer unsafe stands first (lead's decision B2-F3): on Cek Kondisi Online and Rincian Penyerahan the emergency, the open complaint and the
// allergies come before everything else in the page, so they are also first on a phone. And Akan Habis: a proposal that lowers a limit is never ticked beforehand.
import { createElement as h, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ check: null as unknown, one: null as unknown, cautions: [] as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta" }));
vi.mock("../../src/app/(app)/cek-online/data", () => ({ loadCheck: async () => io.check }));
vi.mock("../../src/app/(app)/cek-online/forms", () => ({ AnswerForm: () => h("form", null, "FORM-JAWAB"), CallForm: () => null }));
vi.mock("../../src/app/(app)/pemeriksaan/own-read", () => ({ ownRead: async (name: string) => (/cautions/.test(name) ? io.cautions : []) }));
vi.mock("../../src/app/(app)/pemeriksaan/_media/panel", () => ({ MediaPanel: () => h("p", null, "FOTO-LAMA") }));
vi.mock("../../src/app/(app)/pasien/[id]/rutinitas-part", () => ({ RoutinePart: () => null }));
vi.mock("../../src/app/(app)/keluhan/open-mark", () => ({ OpenComplaint: () => h("p", null, "KELUHAN-TERBUKA") }));
vi.mock("../../src/app/(app)/apotek/data", () => ({ loadDispensing: async () => io.one }));
vi.mock("../../src/app/(app)/stok/akan-habis/actions", () => ({ acceptLimits: async () => ({}) }));

const { default: Cek } = await import("../../src/app/(app)/cek-online/[id]/page");
const { default: Serahkan } = await import("../../src/app/(app)/apotek/serahkan/[id]/page");
const { LimitForm } = await import("../../src/app/(app)/stok/akan-habis/forms");

const ID = "00000000-0000-4000-8000-000000000001";
/** The whole page as text in its order, every part that loads later in its place. */
const draw = async (node: ReactNode) => {
  const s = await renderToReadableStream(node, { progressiveChunkSize: 1e9 });
  await s.allReady;
  return (await new Response(s).text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};
const inOrder = (page: string, words: string[]) => {
  const at = words.map((w) => page.indexOf(w));
  expect(at.every((n) => n >= 0), `${words.map((w, i) => `${w}: ${at[i]}`).join(", ")}`).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
};
beforeEach(() => { io.cautions = [{ factId: "c", kind: "allergy", value: "Alergi udang", provenance: "clinician_verified", sentAt: new Date("2026-12-01T03:00:00Z") }]; });

const check = { id: ID, patient_id: ID, patient_name: "Pasien Uji", patient_mrn: "RM-1", birth_date: "1990-01-01", phone: "+6281200000000", at: "2026-12-25T03:00:00Z", due_at: "2026-12-26T03:00:00Z", timezone: "Asia/Jakarta",
  red: ["napas"], calls: [], called_at: null, answered_at: null, photos: [], replies: [], answers: { keluhan: "KELUHAN-PASIEN", sejak: "kemarin", rasa: "memburuk", produk: null, tanda: ["napas"] } };

it("Cek Kondisi Online: emergency, open complaint and allergies, then what the patient sent, the earlier photos, and only then the answer", async () => {
  const { RED } = await import("../../src/modules/clinical/online/words");
  const red = Object.keys(RED)[0];
  io.check = { kind: "ok", ctx: { t: "t", b: "b", r: "doctor", s: "s" }, role: "doctor", check: { ...check, red: [red] } };
  inOrder(await draw(h(Cek, { params: Promise.resolve({ id: ID }) })), ["Pasien Uji", "119", "KELUHAN-TERBUKA", "Alergi udang", "KELUHAN-PASIEN", "FOTO-LAMA", "FORM-JAWAB"]);
});

it("Cek Kondisi Online: allergies that cannot be read say so in the same place", async () => {
  io.cautions = null;
  io.check = { kind: "ok", ctx: { t: "t", b: "b", r: "doctor", s: "s" }, role: "doctor", check };
  inOrder(await draw(h(Cek, { params: Promise.resolve({ id: ID }) })), ["Alergi belum bisa dibaca", "KELUHAN-PASIEN", "FORM-JAWAB"]);
});

it("Rincian Penyerahan: the allergy stands before the item, the batches and the button", async () => {
  const patient = { visit_id: "v", patient_id: null, name: "Pasien Uji", mrn: null, checked_in_at: "2026-12-24T16:20:00Z", payment: "done" };
  io.one = { kind: "ok", ctx: { t: "t", b: "b", r: "pharmacist", s: "s" }, release: null, depots: [], others: [], label: { clinic: "PT Uji", branch: "Uji", address: null, timezone: "Asia/Jakarta", pharmacist: "Apt. Uji" }, storage: null,
    d: { id: "1", state: "prepared", queued_at: "2026-12-24T16:20:00Z", prepared_at: "2026-12-24T16:25:00Z", handed_at: null, source: "counter", has_visit: false, patient, item: { stock_item_id: "i", name: "Serum", code: "S", unit: "botol" }, quantity: 1,
      external_use: false, declined: null, release: null, group: "cosmetic", supply_days: 30, part: 1, days_needed: false, checks_needed: [], compounded: false, blocker: null, depot: null, label: null,
      suggestion: [{ batch_id: "x", batch_no: "BATCH-7", expiry: "2027-12-23", quantity: 1 }], batches: [], birth_date: null, cautions: [{ fact_id: "c", value: "Alergi udang" }], allergy_history: "asked", class: null, sipa: null, sipa_stops: false,
      receiver: null, prescription: null, compounding: null, compounding_old: false, splits: [], checks: null } };
  const page = await draw(h(Serahkan, { params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) } as never));
  inOrder(page, ["Pasien Uji", "Alergi udang", "BATCH-7"]);
});

it("Akan Habis: what lowers a limit starts unticked and is counted; the button names the number", () => {
  const r = { unit: "botol", weekly: 1, basis: "" };
  const out = html(h(LimitForm, { ctx: { t: "t", b: "b", r: "pharmacist" } as never, branch: "b", rows: [
    { ...r, id: "baru", name: "Baru", min: null, target: null, minNew: 4, targetNew: 8, move: "new" },
    { ...r, id: "naik", name: "Naik", min: 2, target: 4, minNew: 4, targetNew: 8, move: "up" },
    { ...r, id: "turun", name: "Turun", min: 10, target: 30, minNew: 4, targetNew: 8, move: "down" },
  ] }));
  expect([...out.matchAll(/name="pick" value="([^"]+)"/g)].map((m) => m[1])).toEqual(["baru:4:8", "naik:4:8"]);
  expect(out).toContain("2 dari 3 usulan dicentang");
  expect(out).toContain("Pakai 2 Usulan");
});
