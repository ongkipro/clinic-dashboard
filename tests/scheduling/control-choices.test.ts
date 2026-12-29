// Janji Baru and the control visits the treatment room asked for (0280): which requests are shown and ticked, what is sent, and what a refusal says. Rendered on
// the server with useActionState stubbed, the request, database and booking layers replaced; the database side is tests/treatment/treatment-record.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({ answers: {} as Record<string, object> }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: (run: { name: string }) => [stub.answers[run.name] ?? {}, () => undefined, false] };
});
const io = vi.hoisted(() => ({ ctx: null as unknown, book: vi.fn(), requests: vi.fn(), to: "", dp: 1 }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), redirect: (to: string) => { io.to = to; throw new Error("NEXT_REDIRECT"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }), appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async () => ({ rowCount: io.dp }) }) }));
vi.mock("../../src/modules/scheduling/booking/booking", async (orig) => ({ ...(await orig<object>()), book: io.book }));
vi.mock("../../src/modules/treatment/record", async (orig) => ({ ...(await orig<object>()), controlRequests: io.requests }));

const { BookForm } = await import("../../src/app/(app)/jadwal/janji-forms");
const { createAction } = await import("../../src/app/(app)/jadwal/actions");
const { controlChoicesAction } = await import("../../src/app/(app)/jadwal/baru/control-action");
const { AfterControl } = await import("../../src/app/(app)/jadwal/kontrol/after-booking");
const { DONE } = await import("../../src/app/(app)/jadwal/janji-text");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { SafetyError } = await import("../../src/modules/safety/safety");

const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const ctx = renderedContext((io.ctx = { tenantId: U(1), actingRole: "fo_cashier", activeBranchId: U(2), staffId: U(3) }) as never);
const patient = { id: U(7), mrn: "RM-000007", fullName: "Sari Sintetis", birthYear: 1990, maskedPhone: null };
const row = (n: number, treatment: string) => ({ id: U(n), treatment, treatedOn: "2026-12-10", wantedOn: "2026-12-24" });
const form = (p: object = {}) => renderToStaticMarkup(createElement(BookForm as never, { ctx, branch: U(2), tz: "Asia/Jakarta", date: "2026-12-24", today: "2026-12-24", services: [{ versionId: U(4), itemId: U(5), name: "Facial" }],
  performers: [], patient, canSearch: true, register: false, back: "/jadwal", ...p } as never));
const boxes = (html: string) => [...html.matchAll(/<input(?=[^>]*type="checkbox")(?=[^>]*name="control")[^>]*>/g)].map((m) => [/value="([^"]+)"/.exec(m[0])![1], /checked/.test(m[0]), /form="([^"]+)"/.exec(m[0])![1]]);
const post = (o: Record<string, string>, controls: string[] = []) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: ctx.t, ctx_r: ctx.r, ctx_b: ctx.b, ...o })) f.set(k, v);
  for (const c of controls) f.append("control", c);
  return f;
};
beforeEach(() => { stub.answers = {}; io.to = ""; io.book.mockReset(); io.requests.mockReset(); });

describe("the form", () => {
  it("ticks the request the person came for and no other, and sends them with the booking", () => {
    stub.answers = { controlChoicesAction: { asked: U(7), requests: [row(11, "Peeling"), row(12, "Facial")] } };
    const html = form({ control: U(11) });
    const id = /<form id="([^"]+)"[^>]*aria-label="Simpan janji"/.exec(html)![1];
    expect(boxes(html)).toEqual([[U(11), true, id], [U(12), false, id]]);
    expect(html).toContain("Peeling 10 Des 2026, diminta kembali 24 Des 2026");
    expect(boxes(form()).map((b) => b[1])).toEqual([false, false]); // opened from the profile: the person decides
  });
  it("before the list is read the request still goes along; a settled one and a failed read are said", () => {
    expect(form({ control: U(11) })).toMatch(new RegExp(`<input(?=[^>]*type="hidden")(?=[^>]*name="control")[^>]*value="${U(11)}"`));
    stub.answers = { controlChoicesAction: { asked: U(7), requests: [] } };
    expect(form({ control: U(11) })).toContain("Permintaan kontrol ini sudah diselesaikan.");
    expect(form()).not.toMatch(/name="control"|diminta ruang tindakan/);
    stub.answers = { controlChoicesAction: { asked: U(7), failed: true } };
    expect(form()).toContain("belum dapat ditampilkan");
    expect(form()).not.toContain('name="control"');
    stub.answers = { controlChoicesAction: { asked: U(8), requests: [row(11, "Peeling")] } }; // a late answer for another patient
    expect(form()).not.toContain("Peeling");
  });
  it("a role without the list sees and sends nothing", () => {
    stub.answers = { controlChoicesAction: { asked: U(7), requests: [row(11, "Peeling")] } };
    expect(form({ canSearch: false, control: U(11) })).not.toContain('name="control"');
  });
});

describe("after the control appointment is saved", () => {
  it("who may plan a free control is led there, since the request has left the list; nobody else is, and no other result shows it", () => {
    const html = (role: string, done?: string) => renderToStaticMarkup(createElement(AfterControl, { done, role, patient: U(7) }));
    expect(html("fo_cashier", "dibuat-kontrol")).toContain(`href="/jadwal/kontrol/gratis?pasien=${U(7)}"`);
    expect(html("central_cs", "dibuat-kontrol")).toBe("");
    expect(html("fo_cashier", "dibuat")).toBe("");
    expect(html("fo_cashier")).toBe("");
  });
});

describe("Tahan jam sampai DP dibayar (0651)", () => {
  const services = [{ versionId: U(4), itemId: U(5), name: "Facial", dp: { amount: 150_000, newOnly: false } }];
  const tick = (html: string) => /<input(?=[^>]*name="dp")[^>]*>/.exec(html)?.[0] ?? "";
  it("offered only for a service with a DP; ticked for another day, not for today", () => {
    expect(tick(form({ service: U(4) }))).toBe("");
    const today = form({ services, service: U(4) }), later = form({ services, service: U(4), date: "2026-12-26" });
    expect(today).toContain("Tahan jam sampai DP Rp150.000 dibayar");
    expect([tick(today).includes("checked"), tick(later).includes("checked")]).toEqual([false, true]);
  });
});

describe("the actions", () => {
  const good = { key: crypto.randomUUID(), branch: U(2), patient: U(7), version: U(4), channel: "phone", start: `2027-01-04T03:00:00.000Z|${U(3)}`, tz: "Asia/Jakarta" };
  it("Simpan Janji sends the ticked requests and says that they are settled", async () => {
    io.book.mockResolvedValue({ appointmentId: U(20) });
    await createAction({}, post(good, [U(11), "bukan-id", U(12)])).catch(() => {});
    expect(io.book.mock.calls[0][2]).toMatchObject({ patientId: U(7), controls: [U(11), U(12)] });
    expect(io.to).toBe(`/jadwal/${U(20)}?hasil=dibuat-kontrol`);
    expect(DONE["dibuat-kontrol"]).toMatch(/Permintaan kontrol/);
    await createAction({}, post(good)).catch(() => {});
    expect(io.to).toBe(`/jadwal/${U(20)}?hasil=dibuat`);
    expect(io.book.mock.calls[1][2]).toMatchObject({ hold: false });
    await createAction({}, post({ ...good, dp: "1" })).catch(() => {});
    expect(io.book.mock.calls[2][2]).toMatchObject({ hold: true });
    io.dp = 0; // the service has no DP: booked at once, whatever the form says
    await createAction({}, post({ ...good, dp: "1" })).catch(() => {});
    io.dp = 1;
    expect(io.book.mock.calls[3][2]).toMatchObject({ hold: false });
  });
  it("the server refuses an empty form in words, whatever its button does (NH-09)", async () => {
    const s = await createAction({}, post({ key: crypto.randomUUID(), branch: U(2) }));
    expect(s.fields).toMatchObject({ patient: "Pilih pasien.", version: "Pilih layanan.", start: "Pilih jam.", channel: "Pilih lewat apa janji dibuat." });
    expect(io.book).not.toHaveBeenCalled();
  });
  it("a request settled by somebody else: nothing booked, said so, and a new key", async () => {
    io.book.mockRejectedValue(new SafetyError("ERR_VERSION_CONFLICT", "control_closed"));
    const s = await createAction({ n: 2 }, post(good, [U(11)]));
    expect(s).toMatchObject({ n: 3 });
    expect(s.error).toContain("janji ini belum dibuat");
  });
  it("the list holds this patient's requests only; a refusal is no list", async () => {
    const r = (n: number, p: string) => ({ id: U(n), patient_id: p, patient_name: "X", patient_mrn: "RM", treatment: "Peeling", treated_on: "2026-12-10", wanted_on: "2026-12-24", asked_by: "Y" });
    io.requests.mockResolvedValue({ today: "2026-12-24", requests: [r(11, U(7)), r(12, U(8))] });
    expect(await controlChoicesAction({}, post({ patient: U(7), branch: U(2) }))).toEqual({ asked: U(7), requests: [row(11, "Peeling")] });
    io.requests.mockRejectedValue(new SafetyError("ERR_FORBIDDEN", "role"));
    expect(await controlChoicesAction({}, post({ patient: U(7), branch: U(2) }))).toEqual({ asked: U(7), failed: true });
    expect(await controlChoicesAction({}, post({ patient: "x", branch: U(2) }))).toEqual({});
  });
});
