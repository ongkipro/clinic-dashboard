// The demo requests and the notices built from the shared library (DEC-384, V-04, V-23): facts before forms, what changes them folded, the deletion of
// an applicant last and in two steps, the urgency above the list. No database: the gate and the readers are replaced, the pages are the real ones.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ app: {} as Record<string, unknown>, rows: [] as unknown[], notice: {} as Record<string, unknown>, updates: [] as unknown[] }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/vendor" }));
vi.mock("../../src/app/vendor/_lib/server", () => ({
  consoleGate: async () => ({ kind: "ok", caller: {}, user: { staffId: "s", name: "Staf Sintetis", roles: ["platform_owner"] } }), vendorPool: async () => ({}), call: async () => ({ ok: true, data: { rows: [] } }),
}));
vi.mock("../../src/modules/vendor/demo/demo", () => ({
  demoApplication: async () => ({ ok: true, data: { application: h.app, events: [], staff: [] } }),
  demoApplications: async () => ({ ok: true, data: { rows: h.rows, counts: { baru: h.rows.length }, cleared: 0 } }),
}));
vi.mock("../../src/modules/vendor/notices/notices", () => ({ listNotices: async () => ({ ok: true, data: { rows: [h.notice] } }), readNotice: async () => ({ ok: true, data: { notice: h.notice, updates: h.updates } }) }));

import NoticePage from "../../src/app/vendor/gangguan/[id]/page";
import NoticeNewPage from "../../src/app/vendor/gangguan/baru/page";
import GangguanPage from "../../src/app/vendor/gangguan/page";
import DetailPage from "../../src/app/vendor/pengajuan-demo/[id]/page";
import ByHandPage from "../../src/app/vendor/pengajuan-demo/baru/page";
import ListPage from "../../src/app/vendor/pengajuan-demo/page";

const ID = "0193a000-0000-7000-8000-000000000001";
const DAY = 86_400_000;
const wib = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + ms));
const APP = {
  id: ID, clinic_name: "Klinik Sintetis", city: "Bandung", branch_band: "2-3", contact_name: "Sinta Sintetis", contact_role: "owner", whatsapp: "+6281234567890", email: "sinta@contoh.test",
  current_system: null, notes: null, state: "baru", created_at: "2026-12-20T03:00:00Z", state_changed_at: new Date().toISOString(), consent_at: "2026-12-20T03:00:00Z", consent_channel: null, privacy_version: "2026-12-15",
  source: "situs", cleared_at: null, told_at: null, told_channel: null, tell_after: false, tenant_id: null, follow_up_on: null, assigned_id: null, assigned_to: null,
};
const NOTICE = {
  id: ID, version: 2, kind: "incident", state: "investigating", title: "WhatsApp terlambat", body: "Pesan terlambat terkirim.", audience: "all", clinics: [], parts: [], starts_at: "2026-12-20T03:00:00Z", ends_at: null,
  published_at: "2026-12-20T03:00:00Z", published_by: "Rani", closed_at: null, created_at: "2026-12-20T02:00:00Z", created_by: "Rani", personal_data: null, known_at: null, told_at: null, told_how: null, told_to: null,
};
beforeEach(() => { h.app = { ...APP }; h.rows = [h.app]; h.notice = { ...NOTICE }; h.updates = []; });
const draw = async (page: Promise<React.ReactNode>) => /<main[^>]*>([\s\S]*)<\/main>/.exec(renderToStaticMarkup(await page))![1];
const none = Promise.resolve({});
const detail = () => draw(DetailPage({ params: Promise.resolve({ id: ID }) }));
const order = (html: string, ...ids: string[]) => { const at = ids.map((x) => html.indexOf(`id="${x}"`)); expect(at.every((x) => x >= 0), at.join()).toBe(true); expect(at).toEqual([...at].sort((a, b) => a - b)); };

describe("one demo request", () => {
  it("facts first, then the folded forms, the deletion last with its first step only", async () => {
    const html = await detail();
    order(html, "pengajuan-kontak", "pengajuan-klinik", "pengajuan-persetujuan", "pengajuan-riwayat", "pengajuan-lanjut", "pengajuan-ubah", "pengajuan-hapus");
    expect(html.match(/<details[^>]*data-slot="disclosure"/g)).toHaveLength(2);
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toContain("Hapus Data Pemohon");
    expect(html).not.toContain("Ya, Hapus Data");
    expect(html).not.toContain('id="pengajuan-kabari"');
    // 12: ready first message inside Kontak with staff name, clinic name, and two time option blanks.
    expect(html).toContain("Pesan pertama");
    expect(html).toContain("Halo Sinta Sintetis, saya Staf Sintetis dari KlinikMu.");
    expect(html).toContain("pengajuan demo untuk Klinik Sintetis");
    expect(html).toContain("[isi: pilihan hari dan jam 1]");
    expect(html).toContain("[isi: pilihan hari dan jam 2]");
    expect(html).not.toContain("alamat email Owner");
  });
  it("the first message asks for the Owner email when missing and stays hidden on closed/rejected applications (12, 17)", async () => {
    Object.assign(h.app, { email: null });
    expect(await detail()).toContain("alamat email Owner");
    for (const state of ["demo", "ditolak"]) {
      Object.assign(h.app, { state });
      expect(await detail(), state).not.toContain("Pesan pertama");
    }
  });
  it("what is late is said above the facts and leads to its card, which is not folded", async () => {
    Object.assign(h.app, { follow_up_on: wib(-3 * DAY), state_changed_at: "2024-01-01T00:00:00Z" });
    const html = await detail();
    expect(html.indexOf('href="#pengajuan-kabari"')).toBeLessThan(html.indexOf('id="pengajuan-kontak"'));
    expect(html).toContain('href="#pengajuan-lanjut"');
    expect(html.slice(html.indexOf('id="pengajuan-kabari"'), html.indexOf('id="pengajuan-lanjut"'))).not.toContain('data-slot="disclosure"');
  });
  it("a clinic that joined keeps neither the follow-up nor the deletion; a cleared one only the message", async () => {
    Object.assign(h.app, { state: "jadi_tenant", tenant_id: ID });
    for (const x of ["lanjut", "ubah", "hapus", "kabari"]) expect(await detail(), x).not.toContain(`id="pengajuan-${x}"`);
    Object.assign(h.app, { state: "ditolak", tenant_id: null, cleared_at: "2026-12-21T03:00:00Z", tell_after: true });
    const html = await detail();
    for (const x of ["lanjut", "ubah", "hapus"]) expect(html, x).not.toContain(`id="pengajuan-${x}"`);
    expect(html).toContain('id="pengajuan-kabari"');
  });
});

it("the list counts what is urgent above it, and not under a filter, where the rows are only a part", async () => {
  h.rows = [APP, { ...APP, id: "b", follow_up_on: wib(-DAY) }, { ...APP, id: "c", follow_up_on: wib(0) }, { ...APP, id: "d", state: "ditolak", follow_up_on: wib(-DAY) }];
  const figure = (html: string, id: string) => /data-kpi="value"[^>]*>([^<]*)</.exec(html.slice(html.indexOf(`data-metric="${id}"`)))![1];
  const html = await draw(ListPage({ searchParams: none }));
  expect(["terlambat", "hari-ini", "belum", "dikabari"].map((x) => figure(html, x))).toEqual(["1", "1", "1", "0"]);
  expect(await draw(ListPage({ searchParams: Promise.resolve({ status: "baru" }) }))).not.toContain("data-metric");
});

it("a published notice asks for its record of personal data and can be told on; a draft is published or discarded, never told on", async () => {
  const page = () => draw(NoticePage({ params: Promise.resolve({ id: ID }), searchParams: none }));
  order(await page(), "isi", "kabar", "riwayat", "ringkasan", "data-pribadi");
  Object.assign(h.notice, { state: "draft", published_at: null });
  const draft = await page();
  order(draft, "isi", "terbit", "riwayat", "ringkasan");
  expect(draft).toContain("Buang Draf");
  expect(draft).not.toMatch(/id="(kabar|data-pribadi)"/);
  expect(draft).not.toContain("Semua staf klinik itu langsung melihatnya."); // the question comes after the press
});

it("no style attribute on any of these pages", async () => {
  for (const p of [ListPage({ searchParams: none }), DetailPage({ params: Promise.resolve({ id: ID }) }), ByHandPage(), GangguanPage({ searchParams: none }), NoticeNewPage({ searchParams: none }), NoticePage({ params: Promise.resolve({ id: ID }), searchParams: none })]) {
    expect(await draw(p)).not.toMatch(/ style=/);
  }
});
