// P19: the pure parts of Batalkan Penggabungan and of the check before a merge, and what the undo page says before and after.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apart, differ, mergeStop } from "../../src/app/(app)/pasien/gabung/model";
import { answersOf, choicesOf, itemName, movedText, openText, rowDay, rowKey, seenOf, unanswered } from "../../src/app/(app)/pasien/gabung/batal/[id]/model";
import type { MergeView } from "../../src/modules/patients/merge/merge";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const T = U(1);
const io = vi.hoisted(() => ({ view: null as unknown, calls: [] as string[], refresh: [] as string[], fail: null as Error | null }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); }, useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { io.refresh.push(p); } }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}),
  requestContext: async () => ({ kind: "ok", active: { context: { tenantId: T, actingRole: "records_officer", staffId: U(2), activeBranchId: "b1" }, branches: [{ id: "b1", name: "Cabang Satu", timezone: "Asia/Jakarta" }] } }) }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) => fn({}) }));
vi.mock("../../src/modules/patients/merge/merge", async (orig) => ({ ...(await orig<object>()),
  mergeView: async (_db: unknown, _id: string, choices: unknown[]) => { io.calls.push(`view ${choices.length}`); return io.view; },
  unmergeWithMoney: async () => { io.calls.push("undo"); if (io.fail) throw io.fail; return { result: {}, replayed: false }; } }));

const outcome = { moved: 250_000, left: 0, short: 150_000, short_person: "merged" as const, stamp: "a".repeat(32) };
const row = { kind: "visit", id: U(7), day: "2026-12-20T03:00:00Z", branch: "Cabang Satu", timezone: "Asia/Jakarta", person: "survivor" as const, asked: true, items: [{ item: "balance_entry" as const, kind: "use", amount: -150_000 }] };
const view: MergeView = { id: U(5), merged_at: "2026-12-19T03:00:00Z", undone_at: null, visits: 1, open_visits: 1, appointments: 2, survivor: { id: U(3), name: "Rani Uji", mrn: "RM-1" }, merged: { id: U(4), name: "Sari Uji", mrn: "RM-2" }, outcome, rows: [row] };
beforeEach(() => { io.view = view; io.calls = []; io.refresh = []; io.fail = null; });

describe("answers", () => {
  it("only the rows of the form count; an open row is counted; the choices are the second person's", () => {
    const f = new FormData();
    for (const k of [`visit:${U(7)}`, `invoice:${U(8)}`, "visit:bukan-id"]) f.append("row", k);
    f.set(`who:visit:${U(7)}`, "merged"); f.set(`who:invoice:${U(8)}`, "orang lain"); f.set(`who:visit:${U(9)}`, "merged");
    const a = answersOf(f);
    expect(a).toEqual({ [`visit:${U(7)}`]: "merged", [`invoice:${U(8)}`]: "" });
    expect(unanswered(a)).toBe(1);
    expect(choicesOf(a)).toEqual([{ kind: "visit", id: U(7) }]);
    expect(seenOf(a)).not.toBe(seenOf({ ...a, [`visit:${U(7)}`]: "survivor" }));
    expect(rowKey(row)).toBe(`visit:${U(7)}`);
    expect(itemName(row.items[0])).toBe("Bayar pakai saldo");
    expect([movedText({ package: 1, booking_deposit: 2, instalment_schedule: 1 }), movedText({})]).toEqual(["1 paket, 2 DP", null]);
    expect(["reserved", "started", "redeemed"].map((kind) => itemName({ item: "package_session", kind, amount: 1 }))).toEqual(["Sesi paket disiapkan untuk kunjungan ini", "Sesi paket sedang dipakai", "Sesi paket terpakai"]);
    expect([openText({ open_visits: 1, appointments: 2 }), openText({ open_visits: 0, appointments: 1 }), openText({ open_visits: 0, appointments: 0 })])
      .toEqual(["1 kunjungan yang masih berjalan dan 2 janji yang akan datang", "1 janji yang akan datang", null]);
  });
  it("a payment just after midnight stands on the new day of its branch", () => {
    expect(["Asia/Jakarta", "Asia/Jayapura", null].map((timezone) => rowDay({ day: "2026-12-20T16:59:00Z", timezone }))).toEqual(["20 Des 2026", "21 Des 2026", "20 Des 2026"]);
    expect(rowDay({ day: "2026-12-20T17:00:00Z", timezone: "Asia/Jakarta" })).toBe("21 Des 2026");
  });
  it("before a merge: a balance or an open bill stops it, a running package asks for one more look", () => {
    const c = { packages: 0, balance: false, receivable: false, apart: false };
    expect(mergeStop(c, false)).toBeNull();
    expect(mergeStop({ ...c, balance: true }, true)?.error).toContain("saldo");
    expect(mergeStop({ ...c, receivable: true }, true)?.error).toContain("piutang");
    expect(mergeStop({ ...c, packages: 1 }, false)).toMatchObject({ look: "packages" });
    expect(mergeStop({ ...c, packages: 1 }, true)).toBeNull();
  });
  it("two data that look like two people are asked about once, together with the packages; one tick answers both", () => {
    const c = { packages: 0, balance: false, receivable: false, apart: true };
    expect(mergeStop(c, false)).toEqual({ look: "people", error: "Tanggal lahir dan nomor HP keduanya berbeda. Pastikan keduanya benar orang yang sama, lalu centang di bawah." });
    expect(mergeStop({ ...c, packages: 2 }, false)).toMatchObject({ look: "both", error: expect.stringMatching(/berbeda\. Data yang akan digabung punya 2 paket/) });
    expect(mergeStop({ ...c, packages: 2 }, true)).toBeNull();
    expect(mergeStop({ ...c, balance: true }, true)?.error).toContain("saldo"); // the tick opens nothing else
  });
  it("differs: the name without case and spaces, the day of birth, and a number only where both have one", () => {
    const a = { fullName: "Sari  Dewi", birthDate: "1990-01-02", phone: "+6281211111111" };
    expect(differ(a, { ...a, fullName: "sari dewi " })).toEqual({ name: false, birth: false, phone: false });
    const other = { fullName: "Sri Dewi", birthDate: "1990-02-01", phone: "+6281211111112" };
    expect(differ(a, other)).toEqual({ name: true, birth: true, phone: true });
    expect([apart(differ(a, other)), apart(differ(a, { ...other, phone: null })), apart(differ(a, { ...other, birthDate: a.birthDate }))]).toEqual([true, false, false]);
  });
});

describe("the action never does what was not shown", () => {
  const send = async (o: Record<string, string>) => {
    const { undoAction } = await import("../../src/app/(app)/pasien/gabung/batal/[id]/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: T, ctx_r: "records_officer", ctx_b: "b1", merge: U(5), key: U(6), reason: "Dua orang berbeda", row: `visit:${U(7)}`, stamp: outcome.stamp, ...o })) f.set(k, v);
    return undoAction({}, f).catch((e: Error) => ({ error: e.message }) as { error: string; ok?: string; seen?: string; outcome?: unknown });
  };
  it("an open row refuses; Batalkan with uncomputed answers computes first; the same answers go through", async () => {
    expect((await send({ do: "batal" })).error).toContain("1 baris");
    expect(io.calls).toEqual([]);
    const who = { [`who:visit:${U(7)}`]: "merged" };
    const first = await send({ do: "batal", ...who });
    expect(first).toMatchObject({ outcome, seen: `visit:${U(7)}=merged` });
    expect(first.ok).toBe("Hasilnya sudah dihitung. Saldo Rp250.000 kembali ke Sari Uji. Kekurangan Rp150.000 untuk Sari Uji, diputuskan Owner. Bila sudah benar, tekan Batalkan Penggabungan sekali lagi.");
    expect(io.calls).toEqual(["view 1"]);
    expect((await send({ do: "batal", ...who, seen: first.seen! })).error).toBe(`redirect /pasien/gabung/batal/${U(5)}?ok=1`);
    expect(io.calls).toEqual(["view 1", "undo"]);
  });
  it("a payment that came in after the page was shown is asked before any result is given", async () => {
    io.view = { ...view, rows: [row, { ...row, kind: "balance_top_up", id: U(8) }] };
    const s = await send({ do: "hitung", [`who:visit:${U(7)}`]: "merged" });
    expect(s.error).toContain("Uang pasien berubah sejak halaman ini dibuka");
    expect(s.outcome).toBeUndefined();
    expect(io.refresh).toEqual([`/pasien/gabung/batal/${U(5)}`]);
  });
  it("the connection breaks: the form keeps its key, so a retry is answered with the first result", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    io.fail = new Error("Connection terminated unexpectedly");
    const who = { [`who:visit:${U(7)}`]: "merged", seen: `visit:${U(7)}=merged` };
    expect(await send({ do: "batal", ...who })).toMatchObject({ n: 0, error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya." });
  });
});

describe("the page", () => {
  const draw = async (ok?: string) => {
    const Page = (await import("../../src/app/(app)/pasien/gabung/batal/[id]/page")).default;
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: U(5) }), searchParams: Promise.resolve({ ok }) }));
  };
  it("before: every row is a question with both names and no answer filled in; after: what came back and the owner's part", async () => {
    vi.resetModules();
    const before = await draw();
    expect(before).toContain("Periksa setiap baris");
    expect(before).toContain("Bayar pakai saldo Rp150.000");
    expect(before).toContain("2 janji yang akan datang akan tetap atas nama Rani Uji");
    expect(before).not.toContain("checked");
    expect(before).not.toContain("Rp250.000"); // no result before the answers
    io.view = { ...view, outcome: undefined, rows: undefined, undone_at: "2026-12-20T04:00:00Z", moved: 250_000, counts: { package: 1 }, shortage: { person: "merged", amount: 150_000, state: "open" } };
    vi.resetModules();
    const after = await draw("1");
    for (const t of ["Rp250.000", "1 paket", "Rp150.000 untuk Sari Uji", "Menunggu owner", "adendum"]) expect(after).toContain(t);
    expect(after).not.toContain("<form");
  });
});
