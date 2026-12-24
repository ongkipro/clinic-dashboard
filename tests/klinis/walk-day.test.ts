// What a second walk of the clinical day repaired: refusals that name the field and its limits, the tap a colleague was faster with, an allergy answer
// that contradicts the list above it, the count of Ruang Saya, and what stops a treatment nobody may perform. No database.
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ paths: [] as string[], fail: null as unknown, asked: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { io.paths.push(p); } }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({ refresh() {} }), usePathname: () => "/ruang", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "doctor", activeBranchId: "b1" } } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async () => { io.asked++; if (io.fail) throw io.fail; return {}; } }));
beforeEach(() => { io.paths.length = 0; io.fail = null; io.asked = 0; });

const exam = await import("../../src/app/(app)/pemeriksaan/actions");
const room = await import("../../src/app/(app)/ruang/actions");
const { VITALS, outOfRange } = await import("../../src/app/(app)/pemeriksaan/labels");
const { SafetyForm } = await import("../../src/app/(app)/pemeriksaan/_serah/forms");
const { UnlicensedNote } = await import("../../src/app/(app)/pemeriksaan/section");
const { StartForm } = await import("../../src/app/(app)/ruang/forms");
const { RuangSayaView } = await import("../../src/app/(app)/ringkasan/peran/ruang-saya-view");
const { CommandError } = await import("../../src/lib/command");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const text = (n: ReactNode) => renderToStaticMarkup(n).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ key: U(9), visit: U(3), exam: U(4), ...o })) f.set(k, v); return f; };
const ctx = { t: U(1), r: "doctor", b: U(2) } as never;

describe("a refused value says which one and what it may be", () => {
  it("vital signs: at the limits it passes, one step outside it names the field, the range and the unit", () => {
    for (const v of VITALS) {
      expect(outOfRange(v.key, v.min), v.key).toBe("");
      expect(outOfRange(v.key, v.max), v.key).toBe("");
      expect(outOfRange(v.key, v.min - 1), v.key).toContain(v.label);
      expect(outOfRange(v.key, v.max + 1), v.key).toContain(v.label);
    }
  });
  it("a plan item outside its limits is not sent", async () => {
    const send = (stage: string, qty: string) => exam.itemAction({}, form({ plan: U(5), version: U(6), stage, qty }));
    for (const [s, q] of [["0", "1"], ["21", "1"], ["1", "0"], ["1", "1001"]]) expect((await send(s, q)).error).toBe("Tahap diisi 1 sampai 20, jumlah diisi 1 sampai 1000.");
    expect(io.asked).toBe(0);
    expect((await send("20", "1000")).error).toBeUndefined();
    expect(io.asked).toBe(1);
  });
});

describe("two people at one treatment", () => {
  const press = (next: string) => room.timerAction({}, form({ execution: U(7), next }));
  it("the slower tap is told that a colleague was first, and the page is drawn again", async () => {
    for (const code of ["ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT"] as const) for (const next of ["pause", "resume", "stage:recovery"]) {
      io.fail = new CommandError(code); io.paths.length = 0;
      expect((await press(next)).error, `${code} ${next}`).toContain("Petugas lain sudah mengubah tahap ini");
      expect(io.paths).toContain("/ruang");
    }
  });
  it("the slower Mulai reads that it may have begun already, on a page drawn again; a missing readiness keeps its own words", async () => {
    const start = () => room.startAction({}, form({ item: U(5), performer: U(6), identity: "on" }));
    io.fail = new CommandError("ERR_VERSION_CONFLICT");
    expect((await start()).error).toContain("mungkin sudah dimulai petugas lain");
    expect(io.paths).toContain("/ruang");
    io.fail = new CommandError("ERR_INVALID_INPUT");
    expect((await start()).error).not.toContain("petugas lain");
  });
  it("any other refusal keeps its own words", async () => {
    io.fail = new CommandError("ERR_FORBIDDEN");
    expect((await press("pause")).error).not.toContain("Petugas lain");
  });
});

describe("the allergy question beside the allergy list", () => {
  const ask = (a: "yes" | "no", allergies: string[]) => text(h(SafetyForm, { ctx, visit: U(3), exam: U(4), questions: ["allergy"], stored: { allergy: { a } }, allergies } as never));
  it("answered no while one is recorded, it names that allergy", () => {
    expect(ask("no", ["Tretinoin"])).toContain("Alergi Tretinoin masih tercatat");
    expect(ask("yes", ["Tretinoin"])).not.toContain("masih tercatat");
    expect(ask("no", [])).not.toContain("masih tercatat");
  });
});

describe("Ruang Saya", () => {
  it("counts a patient who is ready to start as not finished", () => {
    const slot = (id: string, label: string, done: boolean) => ({ id, href: "/ruang/a", at: "2026-12-24T02:00:00Z", atLabel: "Datang", patientName: id, patientMrn: id, serviceName: "Facial", status: { tone: "success", label }, done });
    const out = text(h(RuangSayaView, { branchName: "Kemang", today: "2026-12-24", timeZone: "Asia/Jakarta", nextPatient: { kind: "ok", data: null }, commission: { kind: "ok", data: { month: "2026-12", amount: 0, basis: "Perkiraan" } }, booking: { kind: "ok", data: null },
      schedule: { kind: "ok", data: [{ key: "a", roomName: "A", slots: [slot("Ani", "Siap dimulai", false), slot("Budi", "Selesai", true), slot("Cici", "Siap dimulai", false)] }] } } as never));
    expect(out).toContain("2 belum selesai");
  });
});

describe("a licence or a performer that is missing", () => {
  it("the doctor is told who checks the STR and SIP", () => {
    expect(text(h(UnlicensedNote))).toMatch(/STR atau SIP Anda .* Minta Penanggung Jawab Klinik/);
  });
  it("a treatment nobody may perform says who sets that and where", () => {
    expect(text(h(StartForm, { ctx, visit: U(3), item: { id: U(5), name: "Peeling" }, performers: [], supervisors: [], assistants: [], rooms: [], requests: [], blockers: [], me: U(8) } as never))).toMatch(/Belum ada staf yang berwenang .* Minta Penanggung Jawab Klinik .* Staf &amp; Delegasi/);
  });
});

describe("a call that is planned for another day is no work of today", () => {
  it("reads Terjadwal until its day, or once the clinic is closed on that day, or after a missed call", async () => {
    const { callState, waits } = await import("../../src/app/(app)/keluhan/telepon/labels");
    const c = { state: "open" as const, missed: 0, due_on: "2026-12-27", ahead: false };
    expect([waits(c, "2026-12-24"), callState(c, "2026-12-24").label]).toEqual([true, "Terjadwal"]);
    for (const x of [{ ...c, due_on: "2026-12-24" }, { ...c, due_on: "2026-12-20" }, { ...c, ahead: true }, { ...c, missed: 1 }])
      expect([waits(x, "2026-12-24"), callState(x, "2026-12-24").label]).toEqual([false, "Perlu ditelepon"]);
    expect(callState({ ...c, state: "done" }, "2026-12-24").label).toBe("Terhubung");
  });
});

describe("the step a row of Ruang names", () => {
  const steps = (o: object) => ({ intake: "not_started", doctor: "done", selection: "done", consent: "done", payment: "done", preparation: "done", treatment: "not_started", dispensing: "not_started", ...o }) as never;
  it("is never a step that was passed over: no Beauty Consultant spoke to this patient", async () => {
    const { standsAt, track } = await import("../../src/app/(app)/ruang/track");
    const at = (o: object) => standsAt({ steps: steps(o) }, track({ steps: steps(o), closed: false, blocker: null }).states);
    expect(at({ treatment: "done" })).toBe("Selesai");
    expect(at({ treatment: "done", dispensing: "in_progress" })).toBe("Serahkan");
    expect(at({})).toBe("Tindakan");
    expect(at({ payment: "not_started", preparation: "not_started", consent: "not_started" })).toBe("Persetujuan");
    expect(at({ doctor: "not_started", selection: "not_started", consent: "not_started", payment: "not_started", preparation: "not_started" })).toBe("Pendampingan");
  });
});
