// PLAN ranks 17 and 18: the server actions of Batalkan and Ubah Jadwal refuse a form that did not show the DP result, before any SQL (the
// check of the result itself is the database's: tests/scheduling/appointment-pages.test.ts); the list rows link to the appointment's page;
// Hubungi never sends a role that sees a masked number to a page where it cannot call. The request context and the database are fakes.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarRow } from "../../src/modules/scheduling/appointments/appointments";

const io = vi.hoisted(() => ({ ctx: null as unknown, sql: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.ctx, appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", () => ({
  withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) =>
    fn({ query: async (sql: string) => { io.sql.push(sql); return { rows: [] }; } }),
}));

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
beforeEach(() => {
  io.sql = [];
  io.ctx = { kind: "ok", active: { context: { tenantId: U(1), actingRole: "manager", staffId: U(2), activeBranchId: U(3) }, branches: [] } };
  vi.stubEnv("DEPLOY_ENV", "local");
});

describe("Batalkan and Ubah Jadwal without the DP result shown", () => {
  const base = { ctx_t: U(1), ctx_r: "manager", ctx_b: U(3), id: U(9), key: U(8), page: "1" };
  const calls = async () => {
    const a = await import("../../src/app/(app)/jadwal/actions");
    return [
      ["patient", (x: Record<string, string>) => a.cancelAction({}, form({ ...base, cause: "pasien", reason: "Pasien berhalangan", ...x }))],
      ["clinic", (x: Record<string, string>) => a.cancelAction({}, form({ ...base, cause: "klinik", reason: "Dokter berhalangan", ...x }))],
      ["move", (x: Record<string, string>) => a.rescheduleAction({}, form({ ...base, start: "2026-12-30T02:00:00.000Z", ...x }))],
    ] as const;
  };
  it("missing, empty or unknown: refused, no SQL, with or without the page mark", async () => {
    for (const [what, call] of await calls())
      for (const x of [{}, { shown: "" }, { shown: "apa saja" }, { page: "" }] as Record<string, string>[]) {
        expect((await call(x)).error, `${what} ${JSON.stringify(x)}`).toBe("Data sudah berubah. Muat ulang halaman.");
        expect(io.sql, what).toEqual([]);
      }
  });
  it("with it, the command that compares the result runs", async () => {
    for (const [what, call] of await calls()) {
      io.sql = [];
      await call({ shown: "none" }).catch(() => undefined);
      expect(io.sql.length, what).toBeGreaterThan(0);
    }
  });
});

describe("Batalkan oleh klinik with the DP to the balance", () => {
  const go = async (deposit: string) => (await import("../../src/app/(app)/jadwal/actions")).cancelAction({}, form({ ctx_t: U(1), ctx_r: "manager", ctx_b: U(3), id: U(9), key: U(8), page: "1", cause: "klinik",
    reason: "Dokter berhalangan", shown: "waiting", dp: "saldo", deposit }));
  it("without the DP it is refused, not half done; a DP of another appointment cancels nothing", async () => {
    expect((await go("")).error).toBe("Data sudah berubah. Muat ulang halaman.");
    expect(io.sql).toEqual([]);
    expect((await go(U(10))).ok).toBeUndefined(); // the fake database finds no such DP on this appointment
    expect(io.sql).toEqual(["select 1 from booking_deposits where id = $1 and appointment_id = $2"]);
  });
});

describe("links", () => {
  const row = (state: string) => ({ id: U(5), state, startsAt: new Date("2026-12-30T02:00:00Z"), endsAt: new Date("2026-12-30T02:30:00Z"), patientId: U(6), patientName: "Pasien Uji", patientMrn: "RM-1",
    serviceName: "Konsultasi", performerName: "dr. Uji", channel: "phone", rooms: [], devices: [] }) as unknown as CalendarRow;
  it("every row of Daftar Reservasi and Booking Online opens its appointment, in any state and for a reader too", async () => {
    const { AppointmentRow } = await import("../../src/app/(app)/jadwal/daftar/view");
    for (const state of ["held", "booked", "confirmed", "arrived", "cancelled", "rescheduled", "no_show"]) for (const write of [true, false])
      expect(renderToStaticMarkup(createElement(AppointmentRow, { a: row(state), tz: "Asia/Jakarta", write })), state).toContain(`href="/jadwal/${U(5)}"`);
  });
  it("Booking Online Masuk: a booked row is confirmed in place; a held one, a reader's and the other lists' rows are not", async () => {
    const { AppointmentRow } = await import("../../src/app/(app)/jadwal/daftar/view");
    const confirm = { ctx: { t: U(1), b: U(3), r: "fo_cashier", s: U(2) } as never, branch: U(3) };
    const html = (state: string, over: object) => renderToStaticMarkup(createElement(AppointmentRow, { a: row(state), tz: "Asia/Jakarta", write: true, open: true, confirm, ...over } as never));
    const out = html("booked", {});
    expect(out).toContain('aria-label="Konfirmasi Pasien Uji 09.00"');
    expect(out).toContain('name="page" value="online"');
    for (const other of [html("held", {}), html("confirmed", {}), html("booked", { write: false }), html("booked", { confirm: undefined })]) expect(other).not.toContain("Konfirmasi Pasien Uji");
  });
  it("Hubungi: the conversation, the number, else the profile; a masked role without a conversation is told who calls", async () => {
    const { ContactLinks } = await import("../../src/app/(app)/jadwal/janji-view");
    const html = (contact: { conversation: string | null; phone: string | null; masked: boolean }) => renderToStaticMarkup(createElement(ContactLinks, { contact, patientId: U(6), name: "Pasien Uji" }));
    expect(html({ conversation: U(7), phone: null, masked: true })).toContain(`href="/pesan/${U(7)}"`);
    expect(html({ conversation: null, phone: "+62811", masked: false })).toContain('href="tel:+62811"');
    expect(html({ conversation: null, phone: null, masked: false })).toContain(`href="/pasien/${U(6)}"`);
    const masked = html({ conversation: null, phone: null, masked: true });
    expect(masked).not.toContain("href=");
    expect(masked).toContain("Minta front office cabang menghubungi");
  });
});
