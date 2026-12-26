// What the walk of the clinical day repaired on forms and pages: a signature and a hand-over that wait for what was typed, an item the doctor holds
// back, the step after a complaint that ends with a new date, and the allergies beside a decision. Pure rendering, no database.
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ unsaved: [] as string[], record: async (): Promise<unknown> => ({ items: [] }), asks: [] as ((f: FormData) => string | null)[], one: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); }, notFound: () => { throw new Error("not found"); }, useRouter: () => ({ refresh() {} }), usePathname: () => "/keluhan", useSearchParams: () => new URLSearchParams(), useSelectedLayoutSegments: () => [] }));
vi.mock("../../src/components/ui/unsaved", async (real) => ({ ...(await real<object>()), useUnsaved: (id: string) => io.unsaved.includes(id) }));
vi.mock("../../src/app/(app)/kasir/confirm", async (real) => ({ ...(await real<object>()), ConfirmSubmit: (p: { label: string; ask: (f: FormData) => string | null }) => { io.asks.push(p.ask); return h("button", {}, p.label); } }));
vi.mock("../../src/modules/treatment/record", async (real) => ({ ...(await real<object>()), visitRecord: () => io.record() }));
beforeEach(() => { io.unsaved = []; io.asks = []; });

const { SignExam, PlanCard, SendToKasir } = await import("../../src/app/(app)/pemeriksaan/forms");
const { MoveExam } = await import("../../src/app/(app)/pemeriksaan/_serah/forms");
const { isToxin } = await import("../../src/app/(app)/pemeriksaan/labels");
const { SelectionForm } = await import("../../src/app/(app)/pendampingan/forms");
const { controlStep } = await import("../../src/app/(app)/keluhan/data");
const { soapFormId } = await import("../../src/app/(app)/pemeriksaan/part-ids");
const { CommandError } = await import("../../src/lib/command");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const draw = (n: ReactNode) => renderToStaticMarkup(n);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const ctx = { t: U(1), r: "doctor", b: U(2) } as never;
const ids = { ctx, visit: U(3), exam: U(4) } as never;

describe("answers typed but not saved", () => {
  it("the signature waits for the examination form, where the safety questions stand, and offers to save it", () => {
    const sign = () => draw(h(SignExam, { ids, parts: "", items: 1 }));
    expect(sign()).not.toContain("Simpan Pemeriksaan");
    io.unsaved = [soapFormId(U(4))];
    const waiting = sign();
    expect(waiting).toContain("Ada perubahan yang belum disimpan.");
    expect(waiting).toMatch(new RegExp(`<button[^>]*form="${soapFormId(U(4))}"[^>]*>Simpan Pemeriksaan`));
    expect(waiting).toMatch(/<button[^>]*aria-disabled="true"[^>]*>(<[^>]*>)*Tanda Tangani/);
  });
  it("handing the examination over says that they are lost", () => {
    const ask = () => {
      io.asks = [];
      draw(h(MoveExam as never, { ctx, visit: U(3), exam: U(4), from: U(5), fromName: "dr. Satu", patient: "Pasien Uji", move: "give", doctors: [{ id: U(6), name: "dr. Dua" }] } as never));
      const f = new FormData(); f.set("to", U(6));
      return io.asks[0](f);
    };
    expect(ask()).toBe("Pindahkan pemeriksaan Pasien Uji dari dr. Satu ke dr. Dua?");
    io.unsaved = [soapFormId(U(4))];
    expect(ask()).toMatch(/^Ada isian yang belum disimpan dan akan hilang\. Pindahkan /);
  });
});

describe("an item the doctor holds back for a contraindication (0310)", () => {
  const item = (n: number, more: object) => ({ id: U(n), stage: 1, item_id: U(n + 20), version_id: U(n + 40), name: `Tindakan ${n}`, kind: "service", qty: 1, unit_price: 100000, line_total: 100000, ...more });
  const plans = [{ id: U(10), title: "Rencana Uji", state: "active", created_at: "2026-12-24T01:00:00Z", items: [item(11, {}), item(12, { held: true })] }] as never;
  const boxes = (s: string) => (s.match(/<input[^>]*name="item"[^>]*>/g) ?? []).map((x) => /disabled=""/.test(x));
  it("cannot be ticked, by the doctor or by the Beauty Consultant, and says why", () => {
    for (const out of [draw(h(SendToKasir, { ctx, visit: U(3), plans })), draw(h(SelectionForm, { ctx, visit: U(3), plans }))]) {
      expect(boxes(out)).toEqual([false, true]);
      expect(text(out)).toContain("ditahan dokter");
    }
  });
  it("is marked in the plan and left out of the estimate", () => {
    const out = text(draw(h(PlanCard as never, { ids, plan: plans[0], catalog: [], editable: false, consent: undefined } as never)));
    expect(out).toContain("Ditahan dokter");
    expect(out).toMatch(/Perkiraan total\s*Rp\s?100\.000/);
  });
});

// CW-4: the unit stood on ml, also for a toxin that is counted in units.
describe("the dose of a plan item", () => {
  it("proposes no unit before the treatment is chosen, and knows a toxin by its category or name", () => {
    const out = draw(h(PlanCard as never, { ids, plan: { id: U(10), title: "Rencana Uji", state: "active", created_at: "2026-12-24T01:00:00Z", items: [] }, catalog: [{ versionId: U(1), name: "Botox Dahi", kind: "service", category: "toxin" }], editable: true, consent: undefined } as never));
    expect((out.match(/<input[^>]*name="dose_unit"[^>]*>/) ?? [""])[0]).toMatch(/value=""/);
    expect([{ name: "Botox Dahi", category: "toxin" }, { name: "Toksin Botulinum 100", category: null }, { name: "Filler Bibir", category: "filler" }].map(isToxin)).toEqual([true, true, false]);
  });
  it("a dose without its unit is refused before the database", async () => {
    const { itemAction } = await import("../../src/app/(app)/pemeriksaan/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ plan: U(1), version: U(2), stage: "1", qty: "1", dose: "4", dose_unit: "" })) f.set(k, v);
    expect((await itemAction({}, f)).error).toBe("Pilih satuan dosis.");
  });
});

// CW-2: the second visit of a patient who paid the facial and took the peel; the present stage holds the facial and what is left of the laser.
describe("a choice form knows what was paid, given and is left (0455)", () => {
  const st = (done: number, paid: number, rest: number, more: object = {}) => ({ state: { done, paid, chosen: 0, rest, ready: paid > 0, sessions: 0, ...more } });
  const item = (n: number, more: object) => ({ id: U(n), stage: 1, item_id: U(n + 20), version_id: U(n + 40), name: `Tindakan ${n}`, kind: "service", qty: 1, unit_price: 785000, line_total: 785000, ...more });
  const plans = [{ id: U(10), title: "Rencana Uji", state: "active", created_at: "2026-12-24T01:00:00Z", items: [
    item(11, { stage: 2, ...st(0, 1, 0) }), item(12, st(1, 0, 0)), item(13, { stage: 2, qty: 3, ...st(1, 0, 2) }), item(14, { stage: 3, ...st(0, 0, 1) }), item(15, { stage: 2, ...st(0, 0, 1, { sessions: 2 }) }),
  ] }] as never;
  const both = () => [draw(h(SendToKasir, { ctx, visit: U(3), plans })), draw(h(SelectionForm, { ctx, visit: U(3), plans }))];
  it("lists what is still to be sold first, then what could only be bought again", () => {
    for (const out of both()) expect([...out.matchAll(/name="qty_([^"]+)"/g)].map((x) => x[1])).toEqual([13, 14, 15, 11, 12].map(U));
  });
  it("ticks only what is left of the present stage, never what a free package session can pay", () => {
    for (const out of both()) expect((out.match(/<input[^>]*name="item"[^>]*>/g) ?? []).map((x) => /checked=""/.test(x))).toEqual([true, false, false, false, false]); // what is still to be sold stands first
  });
  it("ticks nothing of the next stage while the present one is paid and still to be given", () => {
    const two = [{ ...(plans as { items: unknown[] }[])[0], items: [item(11, st(0, 1, 0)), item(14, { stage: 2, ...st(0, 0, 1) })] }] as never;
    expect(draw(h(SelectionForm, { ctx, visit: U(3), plans: two }))).not.toContain('checked=""');
  });
  it("says on top what is paid and can be given today, and what each item still holds", () => {
    for (const out of both()) {
      const t = text(out);
      expect(t.indexOf("Sudah dibayar, bisa dikerjakan hari ini")).toBeGreaterThanOrEqual(0);
      expect(t.indexOf("Sudah dibayar, bisa dikerjakan hari ini")).toBeLessThan(t.indexOf("Rencana Uji"));
      expect(t).toContain("sudah dikerjakan 1 dari 3 · sisa 2");
      expect(t).toContain("ada 2 sesi paket yang belum dipakai");
    }
  });
  it("offers the rest as the quantity, and anything beyond it only as Beli Lagi", () => {
    for (const out of both()) {
      expect(out).toMatch(new RegExp(`name="qty_${U(13)}"[^>]*value="2"|value="2"[^>]*name="qty_${U(13)}"`));
      expect(text(out)).toContain("Beli Lagi: Tindakan 11");
      const again = (n: number) => (out.match(/<input[^>]*>/g) ?? []).find((x) => x.includes(`name="again_${U(n)}"`));
      expect(again(11)).toContain('type="hidden"');
      expect(again(13)).toContain('type="checkbox"');
      expect(out).not.toContain(`again_${U(14)}`); // nothing of it was taken: more of it needs no second word
    }
  });
});

describe("a complaint that ends with a new date", () => {
  const task = (more: object) => ({ handler: true, state: "resolved", resolution_outcome: "kontrol_gratis", visit_id: U(3), branch_id: U(2), ...more }) as never;
  const db = { query: async () => ({ rows: [] }) } as never;
  const step = (role: string, more: object = {}) => controlStep(db, task(more), { actingRole: role, activeBranchId: U(2) });
  it("leads who books to the schedule, the doctor to the room with the treatment, and everyone else to front office", async () => {
    io.record = async () => ({ items: [{}] });
    expect(await step("fo_cashier")).toBe("book");
    expect(await step("doctor")).toBe("room");
    expect(await step("doctor", { visit_id: null })).toBe("ask");
    expect(await step("doctor", { branch_id: U(9) })).toBe("ask");
    io.record = async () => ({ items: [] });
    expect(await step("doctor")).toBe("ask");
    io.record = async () => { throw new CommandError("ERR_NOT_FOUND"); };
    expect(await step("doctor")).toBe("ask");
  });
  it("says nothing while it is open, for another outcome, or to who only reported it", async () => {
    for (const more of [{ state: "in_progress" }, { resolution_outcome: "edukasi" }, { handler: false }]) expect(await step("doctor", more)).toBeNull();
  });
});
