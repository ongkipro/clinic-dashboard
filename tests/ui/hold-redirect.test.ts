// P08, second pass: after Pesan Ulang the front office stands on the new appointment, after "DP masuk saldo" on the closed one with its next step; a refusal
// stays where it is. And the list of Booking Online Masuk shows late money with its next step, the Kasir link only for who may take money.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";
import type { LapsedHold } from "../../src/modules/cashier/deposits/holds";

const NEW = "0197f0a0-0000-7000-8000-000000000002", ID = "0197f0a0-0000-7000-8000-000000000001";
const io = vi.hoisted(() => ({ fail: null as Error | null, to: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ redirect(to: string) { io.to = to; throw new Error("REDIRECT"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "active", active: { context: { activeBranchId: null } } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (o) => ({ ...(await o<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (o) => ({ ...(await o<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: object) => unknown) => fn({}) }));
vi.mock("../../src/modules/cashier/deposits/holds", async (o) => ({ ...(await o<object>()),
  bookAgain: async () => { if (io.fail) throw io.fail; return { appointment_id: NEW }; }, noRoomToday: async () => { if (io.fail) throw io.fail; return {}; } }));
import { againAction, noRoomAction } from "../../src/app/(app)/jadwal/hold-actions";
import { DONE } from "../../src/app/(app)/jadwal/janji-text";
import { LapsedHolds } from "../../src/app/(app)/jadwal/online/lapsed";

const form = () => { const f = new FormData(); f.set("id", ID); f.set("key", ID); return f; };
beforeEach(() => { io.fail = null; io.to = ""; });

describe("the answer is a page", () => {
  it.each([[againAction, `/jadwal/${NEW}?hasil=dipesan-lagi`], [noRoomAction, `/jadwal/${ID}?hasil=tutup-saldo`]] as const)("goes there, and says why not on a refusal", async (act, to) => {
    await expect(act({}, form())).rejects.toThrow("REDIRECT");
    expect(io.to).toBe(to);
    expect(DONE[to.split("hasil=")[1]]).toBeTruthy();
    io.fail = new CommandError("ERR_VERSION_CONFLICT");
    io.to = "";
    expect((await act({}, form())).error).toBeTruthy();
    expect(io.to).toBe("");
  });
});

it("late money stands apart from lapsed bookings, with the page of its next step", () => {
  const now = new Date("2027-01-04T03:00:00Z");
  const row = (o: Partial<LapsedHold>): LapsedHold => ({ id: ID, patientId: NEW, patientName: "Sinta", patientMrn: "RM-1", serviceName: "Laser", startsAt: new Date("2027-01-05T03:00:00Z"), endsAt: new Date("2027-01-05T04:00:00Z"),
    holdUntil: new Date("2027-01-04T02:00:00Z"), amount: 200_000, step: "lapsed", lateAmount: null, reference: null, outcome: null, ...o });
  const late = { lateAmount: 200_000, reference: "TRF-1" };
  const html = (rows: LapsedHold[], pay: boolean) => renderToStaticMarkup(createElement(LapsedHolds, { ctx: { tenantId: ID } as never, rows, tz: "Asia/Jakarta", now, pay }));
  expect(html([], true)).toBe("");
  const one = html([row({})], true);
  expect(one).toContain("Lewat batas DP (1)");
  expect(one).not.toContain("Uang DP terlambat");
  const all = html([row({ ...late, step: "receive", outcome: "balance" }), row({ ...late, step: "receive", outcome: "other_time" }), row({ ...late, step: "refund", outcome: "refund" })], true);
  expect(all).toContain("Uang DP terlambat, belum selesai (3)");
  for (const x of ["#isi-saldo", "#dp", "/cairkan"]) expect(all).toContain(`/kasir/paket-saldo/${NEW}${x}"`);
  expect(html([row({ ...late, step: "refund", outcome: "refund" })], false)).not.toContain("/kasir/");
  expect(all).not.toContain("—");
});
