// Ruang and Permintaan Klinis as rendered (package P10). No database, no server: the page's reader is replaced by a fake.
// - the room list puts the open patient who can start first and names the allergy; finished visits are one closed part at the end;
//   allergies that could not be read are said, never shown as "none";
// - Usul Permintaan selects no patient by itself, and a request without a patient is refused before any database call.
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ list: null as unknown, contexts: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/app/(app)/cek-online/today", () => ({ ChecksToday: () => null })); // a read of its own that arrives with the page
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../../src/app/(app)/ruang/data", () => ({ loadList: async () => io.list }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => { io.contexts += 1; return { kind: "blocked" }; }, appPool: async () => ({}) }));

const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const steps = { intake: "done", doctor: "done", selection: "done", consent: "done", payment: "done", preparation: "done", treatment: "not_started", dispensing: "not_needed" };
const visit = (name: string, at: string, over: object = {}) => ({
  visit_id: name, checked_in_at: `2026-12-23T0${at}:00:00Z`, closed: false, patient_name: name, patient_mrn: `RM-${name}`, blocker: null, steps, room: null,
  items: [{ plan_item_id: `i-${name}`, name: "Facial Hidrasi", stage: 1, execution: null }], ...over,
});
async function ruang(d: object, tampil?: string) {
  io.list = { kind: "ok", ...d };
  const { default: Page } = await import("../../src/app/(app)/ruang/page");
  type Q = { searchParams: Promise<{ tampil?: string }> };
  type Part = { type: (p: Q) => Promise<React.ReactElement>; props: Q };
  const page = Page({ searchParams: Promise.resolve({ tampil }) }) as unknown as { props: { children: { props: { children?: Part | Part[] } }[] } };
  const body = page.props.children.flatMap((c) => [c.props.children].flat()).find((c) => c?.props && "searchParams" in c.props)!; // the list, beside the online checks and the refresh
  return renderToStaticMarkup(await body.type(body.props));
}
const list = (visits: object[]) => ({ now: "2026-12-23T05:00:00Z", today: "2026-12-23", branch_name: "Cabang A", visits });

describe("Ruang Tindakan list", () => {
  const visits = [visit("Selesai", "1", { closed: true }), visit("Tunggu", "2"), visit("Siap", "3", { room: { id: "r2", name: "Ruang 2" } })];
  const waits = new Map([["Tunggu", ["consent_missing"]], ["Siap", []]]);

  it("who can start is first, also over a room that sorts earlier; the other says what is missing; the finished visit is last", async () => {
    const html = await ruang({ list: list(visits), waits, allergies: new Map([["Siap", ["Lidokain"]], ["Tunggu", ["Tidak ada"]]]) });
    const out = text(html);
    expect(out).toMatch(/Ruang 2 1 pasien SI Siap 1 catatan alergi Siap dimulai .*Ruang belum ditentukan 1 pasien TU Tunggu Alergi: tidak ada Belum siap: persetujuan .*Selesai \(1\)/);
    const tones = [...html.matchAll(/<[^>]*data-slot="status-badge"[^>]*>/g)].map((m) => /data-tone="([^"]+)"/.exec(m[0])?.[1]);
    expect(tones).toEqual(["danger", "success", "neutral", "neutral"]); // the allergy comes first; a real one is red, "Tidak ada" is not
    expect(html).toMatch(/<details id="selesai" data-slot="disclosure"/); // closed while someone is open
    expect(out).toContain("Facial Hidrasi (tidak dilakukan)");
  });
  it("a finished treatment without a room is not waiting for one: it stands apart until the visit is closed", async () => {
    const done = visit("Usai", "1", { steps: { ...steps, treatment: "done" }, items: [{ plan_item_id: "i-Usai", name: "Facial Hidrasi", stage: 1, execution: { state: "finished", stage: "finish" } }] });
    const out = text(await ruang({ list: list([done, visits[1]]), waits, allergies: new Map() }));
    expect(out).toMatch(/Ruang belum ditentukan 1 pasien TU Tunggu .*Tindakan sudah selesai 1 pasien US Usai/);
    expect(out).toContain("Tinggal ditutup");
  });
  it("start rule or allergies not read: nobody is called ready, and the page says the allergies are missing", async () => {
    const out = text(await ruang({ list: list(visits), waits: null, allergies: null }));
    expect(out).toContain("Catatan alergi belum bisa dibaca.");
    expect(out).not.toMatch(/Siap dimulai|Belum siap/);
    expect(out).toContain("Belum dimulai");
  });
  it("the additions could not be read: the page says so, and an unpaid treatment is not called left out", async () => {
    const half = visit("Tambah", "1", { items: [{ plan_item_id: "a", name: "Laser", stage: 1, execution: { state: "finished", stage: "finish" } }, { plan_item_id: "b", name: "Peeling", stage: 1, execution: null }] });
    const page = async (additions: Set<string> | null) => text(await ruang({ list: list([half]), waits: new Map([["Tambah", ["payment_unpaid"]]]), allergies: new Map(), additions }));
    const unread = await page(null);
    expect(unread).toContain("Tindakan tambahan belum bisa dibaca");
    expect(unread).toContain("Belum siap: pembayaran");
    expect(unread).not.toMatch(/Tidak dikerjakan hari ini|Tindakan sudah selesai/);
    const read = await page(new Set());
    expect(read).toContain("Tidak dikerjakan hari ini");
    expect(read).not.toContain("belum bisa dibaca");
  });
  it("only finished visits left: that part is open", async () => {
    const html = await ruang({ list: list([visits[0]]), waits: null, allergies: null });
    expect(html).toMatch(/<details id="selesai" open=""/);
    expect(text(html)).not.toContain("Catatan alergi belum bisa dibaca");
  });
});

describe("Usul Permintaan", () => {
  const plan = { visit_id: randomUUID(), plan_id: randomUUID(), label: "Intan · RM-1 · Rencana Wajah", items: [] };
  const form = async (preset: string | null) => {
    const { NewRequestForm } = await import("../../src/app/(app)/permintaan/forms");
    return renderToStaticMarkup(createElement(NewRequestForm, { ctx: { tenantId: "t", actingRole: "bc", branchId: "b" } as never, plans: [plan], catalog: [], preset, canDose: false }));
  };
  const hidden = (html: string, name: string) => [...html.matchAll(/<input[^>]*type="hidden"[^>]*>/g)].map((m) => m[0]).filter((x) => x.includes(`name="${name}"`)).map((x) => /value="([^"]*)"/.exec(x)?.[1] ?? "");
  it("selects no patient by itself; ?visit= does", async () => {
    const none = await form(null);
    expect(none).toContain("Pilih pasien dan rencana");
    expect([...hidden(none, "visit"), ...hidden(none, "plan")]).toEqual(["", ""]);
    const chosen = await form(plan.plan_id);
    expect([...hidden(chosen, "visit"), ...hidden(chosen, "plan")]).toEqual([plan.visit_id, plan.plan_id]);
  });
  it("without a patient the server refuses before it reads anything, and keeps the count that holds the typed fields", async () => {
    const { createRequestAction } = await import("../../src/app/(app)/permintaan/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ key: randomUUID(), visit: "", plan: "", kind: "addition", version: randomUUID(), stage: "1", qty: "1", reason: "Butuh tambahan" })) f.set(k, v);
    io.contexts = 0;
    expect(await createRequestAction({ n: 2, saved: 1 }, f)).toEqual({ error: "Pilih pasien dan rencana.", n: 2, saved: 1 });
    expect(io.contexts).toBe(0);
  });
});

describe("Bahan Tambahan", () => {
  it("a refusal keeps the count that holds the typed fields; no database call for a missing quantity", async () => {
    const { extraMaterialAction } = await import("../../src/app/(app)/ruang/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ key: randomUUID(), visit: randomUUID(), item: randomUUID(), depot: randomUUID(), stock: randomUUID(), qty: "0" })) f.set(k, v);
    io.contexts = 0;
    expect(await extraMaterialAction({ n: 3, saved: 2 }, f)).toMatchObject({ error: expect.stringContaining("Jumlah harus lebih dari 0."), n: 3, saved: 2 });
    expect(io.contexts).toBe(0);
  });
});
