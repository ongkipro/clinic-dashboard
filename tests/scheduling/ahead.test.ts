// Janji Baru & Lead Buat Janji: what this patient already has (wave 39 row 2). Server-rendered with useActionState stubbed and DB layer
// mocked (real DB checks are in tests/scheduling/course.test.ts).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({ answers: {} as Record<string, object> }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: (run: { name: string }) => [stub.answers[run.name] ?? {}, () => undefined, false] };
});
const io = vi.hoisted(() => ({ ctx: null as unknown, ahead: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }),
  appPool: async () => ({}),
}));
vi.mock("../../src/db/rls/context", async (orig) => ({
  ...(await orig<object>()),
  withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}),
}));
vi.mock("../../src/modules/scheduling/booking/ahead", () => ({ patientAhead: io.ahead }));

const { BookForm } = await import("../../src/app/(app)/jadwal/janji-forms");
const { LeadBookForm } = await import("../../src/app/(app)/lead/[id]/janji/form");
const { aheadAction } = await import("../../src/app/(app)/jadwal/baru/ahead-action");
const { renderedContext } = await import("../../src/modules/org/context/context");

const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const ctx = renderedContext((io.ctx = { tenantId: U(1), actingRole: "fo_cashier", activeBranchId: U(2), staffId: U(3) }) as never);
const patient = { id: U(7), mrn: "RM-000007", fullName: "Sari Sintetis", birthYear: 1990, maskedPhone: null };
const ASKED = `${U(7)}|${U(2)}`;

const bookForm = (p: object = {}) => renderToStaticMarkup(createElement(BookForm as never, {
  ctx, branch: U(2), tz: "Asia/Jakarta", date: "2027-01-05", today: "2027-01-05",
  services: [{ versionId: U(4), itemId: U(5), name: "Facial" }],
  performers: [], patient, canSearch: true, register: false, back: "/jadwal", ...p,
} as never));

const leadForm = (p: object = {}) => renderToStaticMarkup(createElement(LeadBookForm as never, {
  ctx, lead: U(9), patient: U(7), branch: U(2), tz: "Asia/Jakarta", today: "2027-01-05", channel: "whatsapp",
  services: [{ versionId: U(4), name: "Facial" }], wanted: null, performers: [], ...p,
} as never));

const post = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: ctx.t, ctx_r: ctx.r, ctx_b: ctx.b, ...o })) f.set(k, v);
  return f;
};

const visit = (n: number, day = "2027-01-05", extra: object = {}) => ({
  id: U(100 + n), day, date: "Sel, 5 Jan 2027", when: "10.00 WIB",
  service: `Facial ${n}`, branch: "Cabang Senopati", performer: "Sari", state: "booked", ...extra,
});

beforeEach(() => { stub.answers = {}; io.ahead.mockReset(); });

describe("Ahead & SameDay on booking forms", () => {
  it("shows visits (new-tab link + status badge), hidden-branch visit, packages, and empty state", () => {
    expect(bookForm()).not.toContain("Yang sudah dimiliki pasien ini"); // not read yet

    stub.answers = { aheadAction: { asked: ASKED, visits: [], packages: [] } };
    expect(bookForm()).toContain("Belum ada janji mendatang atau sisa sesi paket.");

    stub.answers = {
      aheadAction: {
        asked: ASKED,
        visits: [
          visit(1, "2027-01-05", { service: "Facial" }),
          { id: null, day: "2027-01-06", date: "Rab, 6 Jan 2027", when: "14.00 WIB", service: null, branch: null, performer: null, state: null },
        ],
        packages: [{ key: "p1:i1", owing: true, text: "Paket Facial: 3 sesi Facial belum dipakai, 1 sudah punya janji, berlaku sampai 12 Jan 2027, belum lunas" }],
      },
    };
    const html = bookForm();
    expect(html).toContain("Yang sudah dimiliki pasien ini");
    expect(html).toContain(`href="/jadwal/${U(101)}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener"');
    expect(html).toContain(" (tab baru)");
    expect(html).toContain("Facial · Cabang Senopati · Sari");
    expect(html).toContain("Terjadwal");
    expect(html).toContain("Rab, 6 Jan 2027, 14.00 WIB · di cabang lain");
    expect(html).toContain("Paket Facial: 3 sesi Facial belum dipakai, 1 sudah punya janji, berlaku sampai 12 Jan 2027, belum lunas");
    // SameDay shows on 2027-01-05 even without a service chosen
    expect(html).toContain('data-slot="same-day"');
    expect(html).toContain("Pasien ini sudah punya janji Facial jam 10.00 WIB di Cabang Senopati pada tanggal ini. Periksa dulu. Janji lain pada hari itu tetap bisa dibuat, asal jamnya tidak sama.");
    // LeadBookForm also shows Ahead and SameDay
    const lead = leadForm();
    expect(lead).toContain("Yang sudah dimiliki pasien ini");
    expect(lead).toContain('data-slot="same-day"');
  });

  it("caps visits at 5 and reports the rest, and hides SameDay on another day", () => {
    stub.answers = {
      aheadAction: {
        asked: ASKED,
        visits: [1, 2, 3, 4, 5, 6].map((n) => visit(n, `2027-01-${String(4 + n).padStart(2, "0")}`)),
        packages: [],
      },
    };
    const same = bookForm({ date: "2027-01-05" });
    expect(same).toContain("Facial 5");
    expect(same).not.toContain("Facial 6");
    expect(same).toContain("dan 1 janji lagi");
    expect(same).toContain('data-slot="same-day"');

    const other = bookForm({ date: "2027-01-20" });
    expect(other).not.toContain('data-slot="same-day"');
  });

  it("caps packages at 5 and says how many of the rest are not fully paid", () => {
    const some = (owing: (n: number) => boolean) => ({ aheadAction: { asked: ASKED, visits: [], packages: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ key: `p${n}`, text: `Paket ${n}`, owing: owing(n) })) } });
    stub.answers = some(() => true);
    expect(bookForm()).toContain("dan 2 layanan paket lagi, 2 belum lunas");
    stub.answers = some((n) => n === 1);
    expect(bookForm()).toContain("dan 2 layanan paket lagi<");
  });

  it("shows hidden-branch SameDay text on matching day", () => {
    stub.answers = {
      aheadAction: {
        asked: ASKED,
        visits: [{ id: null, day: "2027-01-05", date: "Sel, 5 Jan 2027", when: "10.00 WIB", service: null, branch: null, performer: null, state: null }],
        packages: [],
      },
    };
    const html = bookForm({ date: "2027-01-05" });
    expect(html).toContain("Pasien ini sudah punya janji jam 10.00 WIB di cabang lain pada tanggal ini. Periksa dulu. Janji lain pada hari itu tetap bisa dibuat, asal jamnya tidak sama.");
  });

  it("a visit whose service is not known here still warns, without a hole in the sentence", () => {
    stub.answers = { aheadAction: { asked: ASKED, visits: [visit(1, "2027-01-05", { service: null, performer: null })], packages: [] } };
    const html = bookForm();
    expect(html).toContain("Pasien ini sudah punya janji jam 10.00 WIB di Cabang Senopati pada tanggal ini.");
    expect(html).toContain(" · Cabang Senopati</span>");
  });

  it("ignores a late answer for another patient and keeps the form usable on failure", () => {
    stub.answers = { aheadAction: { asked: `${U(8)}|${U(2)}`, visits: [visit(1)], packages: [] } };
    const late = bookForm();
    expect(late).not.toContain("Yang sudah dimiliki pasien ini");
    expect(late).not.toContain('data-slot="same-day"');

    stub.answers = { aheadAction: { asked: ASKED, failed: true } };
    const fail = bookForm();
    expect(fail).toContain("Janji dan sisa paket pasien ini belum dapat ditampilkan. Janji tetap bisa dibuat.");
    expect(fail).toContain("Simpan Janji");
  });
});

describe("aheadAction", () => {
  it("formats visits in their own branch timezone, hidden visits in form timezone, and gives the appointments of a service in two packages to neither of them", async () => {
    io.ahead.mockResolvedValue({
      visits: [
        { id: U(50), startsAt: new Date("2027-01-05T03:00:00Z"), timezone: "Asia/Makassar", branch: "Cabang Bali", service: "Facial", performer: "Sari", state: "confirmed" },
        { id: U(51), startsAt: new Date("2027-01-05T04:00:00Z"), timezone: null, branch: null, service: null, performer: null, state: null },
      ],
      packages: [
        { kind: "package", id: U(60), itemId: U(5), versionId: U(4), title: "Paket A", service: "Facial", stage: null, left: 3, booked: 2, open: 1, lastDay: "2027-01-12", from: "2027-01-05", minDays: null, planDays: null, offered: true, owing: true },
        { kind: "package", id: U(61), itemId: U(5), versionId: U(4), title: "Paket B", service: "Facial", stage: null, left: 5, booked: 2, open: 5, lastDay: "2027-02-12", from: "2027-01-05", minDays: null, planDays: null, offered: true, owing: false },
      ],
    });
    const res = await aheadAction({}, post({ patient: U(7), branch: U(2), tz: "Asia/Jakarta" }));
    expect(res.asked).toBe(ASKED);
    expect(res.visits).toEqual([
      { id: U(50), day: "2027-01-05", date: "Sel, 5 Jan 2027", when: "11.00 WITA", service: "Facial", branch: "Cabang Bali", performer: "Sari", state: "confirmed" },
      { id: null, day: "2027-01-05", date: "Sel, 5 Jan 2027", when: "11.00 WIB", service: null, branch: null, performer: null, state: null },
    ]);
    expect(res.packages).toEqual([
      { key: `${U(60)}:${U(5)}`, text: "Paket A: 3 sesi Facial belum dipakai, sudah ada 2 janji untuk semua paket Facial, berlaku sampai 12 Jan 2027, belum lunas", owing: true },
      { key: `${U(61)}:${U(5)}`, text: "Paket B: 5 sesi Facial belum dipakai, sudah ada 2 janji untuk semua paket Facial, berlaku sampai 12 Feb 2027", owing: false },
    ]);
  });

  it("puts what is not fully paid first, however late the package ends", async () => {
    const pack = (n: number, owing: boolean) => ({ kind: "package", id: U(70 + n), itemId: U(80 + n), versionId: U(4), title: `Paket ${n}`, service: `Layanan ${n}`, stage: null, left: 1, booked: n === 1 ? 1 : 0, open: 1, lastDay: null, from: "2027-01-05", minDays: null, planDays: null, offered: true, owing });
    io.ahead.mockResolvedValue({ visits: [], packages: [1, 2, 3, 4, 5, 6].map((n) => pack(n, n === 6)) });
    const res = await aheadAction({}, post({ patient: U(7), branch: U(2), tz: "Asia/Jakarta" }));
    expect(res.packages!.map((p) => p.text)).toEqual([
      "Paket 6: 1 sesi Layanan 6 belum dipakai, belum lunas", "Paket 1: 1 sesi Layanan 1 belum dipakai, sudah ada 1 janji",
      ...[2, 3, 4, 5].map((n) => `Paket ${n}: 1 sesi Layanan ${n} belum dipakai`),
    ]);
    stub.answers = { aheadAction: res };
    const html = bookForm();
    expect(html).toContain("Paket 6: 1 sesi Layanan 6 belum dipakai, belum lunas");
    expect(html).toContain("dan 1 layanan paket lagi<");
  });

  it("answers {} for a form of another clinic, role or branch and reads nothing", async () => {
    const stales: Record<string, string>[] = [{ ctx_t: U(99) }, { ctx_r: "owner" }, { ctx_b: U(99) }];
    for (const stale of stales) {
      expect(await aheadAction({}, post({ patient: U(7), branch: U(2), tz: "Asia/Jakarta", ...stale }))).toEqual({});
    }
    expect(await aheadAction({}, post({ patient: "not-uuid", branch: U(2), tz: "Asia/Jakarta" }))).toEqual({});
    expect(io.ahead).not.toHaveBeenCalled();
  });
});
