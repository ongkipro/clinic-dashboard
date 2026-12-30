// Review A15 in the staff area: a step that cannot be taken yet says why at its button (12, 13), prepared goods lead on to their own handover (daily task
// 2), a cost to its own invoice in the words of who may pay (task 4), the log of KlinikMu's access in names instead of ids (23), a kind of record by its
// name (21), and a table without rows as a sentence (24). Rendered on the server with the actions and readers stood in for (no DOM library here).
import { createElement as h } from "react";
import { renderToReadableStream, renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Act = (p: object, f: FormData) => Promise<object>;
const io = vi.hoisted(() => ({ acts: [] as unknown[], said: [] as unknown[][], expense: null as unknown, biayaRows: [] as unknown[] }));
vi.mock("react", async (o) => {
  const r = await o<typeof import("react")>();
  return { ...r, useActionState: (fn: unknown, init: unknown) => { io.acts.push(fn); return [init, () => {}, false]; } };
});
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn(), usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => null, requestContext: async () => ({ kind: "blocked" }) }));
vi.mock("../../src/components/ui/announcer", () => ({ useAnnounce: () => (...a: unknown[]) => { io.said.push(a); }, Announcement: () => null, Announcer: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("../../src/app/(app)/apotek/actions", async (o) => ({ ...(await o<object>()), prepareAction: async () => ({ ok: "Disiapkan." }) }));
vi.mock("../../src/app/(app)/jadwal/janji-forms", () => ({ Slots: () => null }));
vi.mock("../../src/app/(app)/jadwal/baru/caller-form", () => ({ CallerForm: () => null }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("../../src/app/(app)/keuangan/biaya/data", () => ({
  READERS: ["owner", "finance", "manager", "auditor"], loadExpense: async () => io.expense,
  today: () => "2026-12-28", filters: (p: object) => ({ from: "2026-12-01", to: "2026-12-28", ...p }),
  loadBiaya: async () => ({ kind: "ok", ctx: { b: "kemang" }, d: { role: "owner", categories: [], branches: [], rows: io.biayaRows, sums: [] } }),
}));
vi.mock("../../src/app/(app)/keuangan/mesin/data", () => ({
  loadMachinePage: async () => ({ kind: "ok", ctx: { t: "00000000-0000-4000-8000-000000000001", r: "owner", b: "" }, machines: [], branches: [{ id: "00000000-0000-4000-8000-000000000004", name: "Kemang" }], providers: null }),
}));
const { default: Expenses } = await import("../../src/app/(app)/keuangan/biaya/@daftar/page");
const { default: MesinPage } = await import("../../src/app/(app)/keuangan/mesin/page");

const { StageForms } = await import("../../src/app/(app)/lead/forms");
const { LeadBookForm } = await import("../../src/app/(app)/lead/[id]/janji/form");
const { leadBookAction } = await import("../../src/app/(app)/lead/[id]/janji/actions");
const { CHART_FORMAT } = await import("../../src/components/dashboard/chart-format");
const { rp } = await import("../../src/app/(app)/ringkasan/owner/model");
const { PrepareForm } = await import("../../src/app/(app)/apotek/forms");
const { NoteFields } = await import("../../src/app/(app)/ruang/note-fields");
const { default: ExpensePage } = await import("../../src/app/(app)/keuangan/biaya/[id]/page");
const { consentOpen } = await import("../../src/app/(app)/ruang/labels");
const { SCREEN } = await import("../../src/components/shell/connection");
const { shownLog } = await import("../../src/app/(app)/saya/akses-vendor/data");
const { objectLabel } = await import("../../src/app/(app)/audit/labels");
const { ReportView } = await import("../../src/app/(app)/laporan/_components/report-view");
const { SubjectSection } = await import("../../src/app/(app)/persetujuan/[id]/subject");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ctx = { t: U(1), r: "owner", b: "" } as never;
/** The button with this text: its attributes, and the text its description points at. */
const button = (out: string, name: string) => {
  const b = [...out.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].find((m) => m[2].replace(/<[^>]+>/g, "") === name);
  expect(b, name).toBeTruthy();
  const by = /aria-describedby="([^"]+)"/.exec(b![1])?.[1];
  const why = by && (new RegExp(`id="${by}"[^>]*>(?:<svg[\\s\\S]*?</svg>)?<div[^>]*>([\\s\\S]*?)</div></div>`).exec(out)?.[1] ?? new RegExp(`id="${by}"[^>]*>([\\s\\S]*?)</p>`).exec(out)?.[1])?.replace(/<[^>]+>/g, "");
  return { off: /aria-disabled="true"/.test(b![1]), dead: /\sdisabled=/.test(b![1]), why };
};

beforeEach(() => { io.acts = []; io.said = []; io.biayaRows = []; });

it("no expenses: reset clears even a period alone, and the header branch alone offers no empty reset", async () => {
  const list = async (p: Record<string, string>) => {
    const stream = await renderToReadableStream(Expenses({ searchParams: Promise.resolve(p) }));
    await stream.allReady;
    return new Response(stream).text();
  };
  const past = { from: "2026-10-01", to: "2026-10-05" };
  for (const filters of [past, { ...past, funding: "cash" }]) {
    expect(await list(filters)).toMatch(/<a[^>]*href="\/keuangan\/biaya"[^>]*>Hapus Filter<\/a>/);
  }
  expect(await list({})).not.toContain("Hapus Filter");
});

describe("a step that cannot be taken yet", () => {
  const stage = (ready: boolean) => html(h(StageForms, { ctx, lead: U(2), stage: "arrived", next: { to: "converted", label: "Tandai Bayar" }, ready, blocker: ready ? null : "Pasien ini belum membayar." }));
  it("the next status of a lead: in reach, off, and described by its reason (12)", () => {
    expect(button(stage(false), "Tandai Bayar")).toEqual({ off: true, dead: false, why: "Pasien ini belum membayar." });
    expect(button(stage(true), "Tandai Bayar")).toEqual({ off: false, dead: false, why: undefined });
  });
  it("Simpan Janji without an hour: the same, and it names what is missing (13)", () => {
    const form = (wanted: string | null) => html(h(LeadBookForm, { ctx, lead: U(2), patient: U(3), branch: U(4), tz: "Asia/Jakarta", today: "2026-12-28", channel: "whatsapp", services: [{ versionId: U(5), name: "Facial" }], wanted, performers: [] }));
    expect(button(form(null), "Simpan Janji")).toEqual({ off: true, dead: false, why: "Pilih layanan dan jam lebih dulu." });
    expect(button(form(U(5)), "Simpan Janji").why).toBe("Pilih jam lebih dulu.");
  });
  it("the server refuses the same in words, whatever the button does (13)", async () => {
    const post = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ key: U(8), lead: U(2), patient: U(3), branch: U(4), channel: "whatsapp", ...o })) f.set(k, v);
      return leadBookAction({}, f);
    };
    expect(await post({})).toMatchObject({ error: "Pilih layanan.", n: 0 });
    expect(await post({ version: U(5) })).toMatchObject({ error: "Pilih slot.", n: 0 });
  });
});

it("a negative week reads the same above the chart, in its table and on the cards (Ringkasan Owner)", () => {
  expect([CHART_FORMAT.rupiah.full(-600_000), rp(-600_000)]).toEqual(["\u2212Rp600.000", "\u2212Rp600.000"]);
  expect(rp(600_000)).toBe("Rp600.000");
});

it("a prepared medicine leads to its own handover, not from that page to itself (task 2)", async () => {
  const depots = [{ id: U(7), name: "Apotek", kind: "apotek" }];
  const press = async (main?: string) => {
    io.acts = []; io.said = [];
    html(h(PrepareForm, { ctx, dispensing: U(6), name: "Serum", depots, depot: U(7), main }));
    await (io.acts[0] as Act)({}, new FormData());
    return io.said;
  };
  expect(await press()).toEqual([["Disiapkan.", { href: `/apotek/serahkan/${U(6)}`, label: "Serahkan Serum" }]]);
  expect(await press("Siapkan")).toEqual([["Disiapkan.", undefined]]);
});

it("an unpaid cost opens its own invoice; only who may pay reads Bayar (task 4)", async () => {
  const link = async (role: string, state: "open" | "paid" = "open") => {
    io.expense = { kind: "ok", role, ctx, d: { can_reverse: false }, e: { id: U(8), state: "recorded", amount: 100_000, business_date: "2026-12-20", funding: "unpaid", description: "Listrik", recorded_by: "Ani", recorded_as: "finance", has_receipt: false,
      branch: { name: "Kemang" }, category: { name: "Listrik" }, supplier: null, payable: { invoice_id: U(9), number: "F-1", state, due_date: "2026-12-30", paid: 0, credited: 0 } } };
    const s = await renderToReadableStream(ExpensePage({ params: Promise.resolve({ id: U(8) }), searchParams: Promise.resolve({}) }), { onError: (e) => { throw e; } });
    await s.allReady;
    const out = await new Response(s).text();
    return new RegExp(`href="/pembelian/utang/${U(9)}"[^>]*>([^<]*)`).exec(out)?.[1];
  };
  expect(await link("finance")).toBe("Bayar di Pembelian › Utang");
  expect(await link("finance", "paid")).toBe("Lihat di Pembelian › Utang");
  expect(await link("manager")).toBe("Lihat di Pembelian › Utang");
  expect(await link("auditor")).toBeUndefined();
});

it("the log of KlinikMu's access: a branch by its name, and no id leaves the server (23)", () => {
  const read = (object_kind: string, id?: string) => ({ kind: "read" as const, at: "2026-12-20T03:00:00Z", object_kind, id, row_found: true });
  const log = shownLog({ totals: { windows: 0, refused: 0, reads: 4 }, events: [read("public.branches", U(10)), read("branches", U(11)), read("public.staff", U(12)), read("branches")] }, [{ id: U(10), name: "Kemang" }]);
  expect(log.events.map((e) => ("name" in e ? e.name : null))).toEqual(["Kemang", null, null, null]);
  expect(JSON.stringify(log)).not.toMatch(/00000000-0000/);
});

it("Log Audit names a medical record (21)", () => { expect(objectLabel("medical_record")).toBe("Rekam medis"); });

it("a table of a report without rows is a sentence (24)", () => {
  const part = (rows: Record<string, string>[]) => html(h(ReportView, { state: { kind: "ok" }, props: { title: "Laporan", period: { label: "Desember", from: "2026-12-01", to: "2026-12-28" }, kpis: [], clearHref: "/laporan",
    filter: { path: "/laporan/pasien", from: "2026-12-01", to: "2026-12-28", max: "2026-12-28", branchId: null }, table: { caption: "Per metode", columns: [{ id: "a", label: "Metode" }], rows } } } as never));
  expect(part([])).toContain("Tidak ada yang tercatat pada periode ini.");
  expect(part([])).not.toContain("<table");
  expect(part([{ a: "Tunai" }])).toContain("<table");
});

it("Ekstraksi with its long answer is a menu; short answers stay buttons (19)", () => {
  const out = html(h(NoteFields, { category: "facial", value: {}, onChange: () => {}, missing: false, signing: false }));
  const at = out.indexOf("Ekstraksi");
  expect(at).toBeGreaterThan(-1);
  expect(out.slice(at, at + 1500)).not.toContain('role="radio"');
});

it("the consent is not offered before the examination is signed", () => {
  expect([["consent_missing"], ["examination_unsigned", "consent_missing"], ["package_unreserved"]].map(consentOpen)).toEqual([true, false, false]);
});

it("the line about typed fields is not drawn over a screen on the wall, and stays everywhere else (A8C-F6)", () => {
  expect(["/layar-antrean/abc", "/layar-kehadiran/abc", "/antrean", "/", "/aftercare/abc", "/pengaturan/layar-antrean/"].map((p) => SCREEN.test(p))).toEqual([true, true, false, false, false, false]);
});

it("who asked for the approval is not told to call the asker", () => {
  expect(html(h(SubjectSection, { v: null }))).toContain("Hubungi pengaju");
  expect(html(h(SubjectSection, { v: null, own: true }))).not.toContain("Hubungi pengaju");
});

it("a supplier-debt expense that is paid reads Lewat utang pemasok beside Utang lunas, never Belum Dibayar", async () => {
  io.biayaRows = [{
    id: U(15), state: "recorded", amount: 250_000, business_date: "2026-12-20", funding: "unpaid", description: "Servis AC",
    has_receipt: true, branch: { id: U(4), name: "Kemang" }, category: { id: U(5), name: "Perawatan" }, supplier: null,
    payable: { invoice_id: U(9), number: "F-2", state: "paid", due_date: "2026-12-30", paid: 250_000, credited: 0 },
  }];
  const stream = await renderToReadableStream(Expenses({ searchParams: Promise.resolve({}) }));
  await stream.allReady;
  const out = await new Response(stream).text();
  const tbody = out.slice(out.indexOf("<tbody"), out.indexOf("</tbody>"));
  expect(tbody).toContain("Lewat utang pemasok");
  expect(tbody).toContain("Utang lunas");
  expect(tbody).not.toContain("Belum Dibayar");
  io.expense = { kind: "ok", role: "owner", ctx, d: { can_reverse: false }, e: { ...io.biayaRows[0] as object, recorded_by: "Ani", recorded_as: "finance" } };
  const detail = await renderToReadableStream(ExpensePage({ params: Promise.resolve({ id: U(15) }), searchParams: Promise.resolve({}) }));
  await detail.allReady;
  const detailOut = await new Response(detail).text();
  expect(detailOut).toContain("Lewat utang pemasok");
  expect(detailOut).not.toContain("Belum Dibayar");
});

it("Mesin EDC & QRIS empty state says Tutup Kasir, not Tutup Kas", async () => {
  const stream = await renderToReadableStream(MesinPage());
  await stream.allReady;
  const out = await new Response(stream).text();
  expect(out).toContain("Tutup Kasir berjalan seperti biasa");
  expect(out).not.toContain("Tutup Kas berjalan");
});
