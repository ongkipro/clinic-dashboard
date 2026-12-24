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
const { SelectionForm } = await import("../../src/app/(app)/pendampingan/forms");
const { controlStep } = await import("../../src/app/(app)/keluhan/data");
const { safetyFormId } = await import("../../src/app/(app)/pemeriksaan/forms");
const { CommandError } = await import("../../src/lib/command");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const draw = (n: ReactNode) => renderToStaticMarkup(n);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const ctx = { t: U(1), r: "doctor", b: U(2) } as never;
const ids = { ctx, visit: U(3), exam: U(4) } as never;

describe("answers typed but not saved", () => {
  it("the signature waits for the safety questions and offers to save them", () => {
    const sign = () => draw(h(SignExam, { ids, parts: "", items: 1 }));
    expect(sign()).not.toContain("Simpan Jawaban");
    io.unsaved = [safetyFormId(U(4))];
    const waiting = sign();
    expect(waiting).toContain("Jawaban pertanyaan keselamatan belum disimpan.");
    expect(waiting).toMatch(new RegExp(`<button[^>]*form="${safetyFormId(U(4))}"[^>]*>Simpan Jawaban`));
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
    io.unsaved = [safetyFormId(U(4))];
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
