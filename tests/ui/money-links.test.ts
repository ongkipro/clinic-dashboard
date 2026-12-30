// Role-gated links on money pages (row 5): links whose target a role may not open become plain text while keeping the wording intact. No database.
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ receivable: null as unknown, bank: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect() {}, notFound() {} }));
vi.mock("@/components/ui/button", () => import("../../src/components/ui/button"));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta", branchZones: async () => () => "Asia/Jakarta" }));
vi.mock("../../src/app/(app)/kasir/tutup/actions", () => ({ doneNoteAction: async () => ({}), noteAction: async () => ({}), readNotesAction: async () => ({}) }));
vi.mock("../../src/app/(app)/piutang/data", async (real) => ({ ...(await real<object>()), loadReceivable: async () => io.receivable }));
vi.mock("../../src/app/(app)/keuangan/rekon/bank/data", async (real) => ({ ...(await real<object>()), loadBank: async () => io.bank }));
vi.mock("../../src/app/(app)/keuangan/rekon/bank/actions", () => ({ accountAction: async () => ({}), balanceAction: async () => ({}), closeAction: async () => ({}) }));

import { HandoverCard } from "../../src/app/(app)/kasir/tutup/handover";
import ReceivablePage from "../../src/app/(app)/piutang/[receivableId]/page";
import SaldoBankPage from "../../src/app/(app)/keuangan/rekon/bank/page";

const ID = "0197f0a0-0000-7000-8000-000000000001";
const html = (e: ReactElement) => renderToStaticMarkup(e);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
async function body(el: ReactElement) {
  const b = (el as ReactElement<{ children: ReactElement<{ children: ReactElement }> }>).props.children.props.children;
  return html(await (b.type as (p: unknown) => Promise<ReactElement>)(b.props));
}

beforeEach(() => { io.receivable = null; io.bank = null; });

describe("HandoverCard links follow mayOpen", () => {
  const handover = {
    branch_id: ID, staff_id: ID, can_write: false, people: [], notes: [],
    matters: { open_bills: 1, unbilled: 1, to_hand: 1, corrections: 1, recount: 1, unconfirmed_tomorrow: 1 },
  };
  const linksOf = (out: string) => [...out.matchAll(/<a[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  const LABELS = [
    "1 tagihan belum lunas",
    "1 kunjungan selesai belum ditagih",
    "1 produk atau obat belum diserahkan (obat lewat apoteker)",
    "1 koreksi pembayaran menunggu keputusan",
    "1 shift perlu dihitung ulang",
    "1 janji besok belum dikonfirmasi",
  ];
  it.each([
    ["fo_cashier", ["/kasir/terbuka", "/kasir", "/apotek/produk", "/kasir/tutup?status=recount", "/jadwal/daftar"]],
    ["manager", ["/kasir/terbuka", "/kasir", "/persetujuan", "/kasir/tutup?status=recount", "/jadwal/daftar"]],
    ["finance", ["/kasir/terbuka", "/kasir", "/kasir/tutup?status=recount"]],
    ["auditor", ["/kasir/terbuka", "/kasir", "/kasir/tutup?status=recount"]],
  ] as const)("role %s gets only the links it may open, and keeps all six texts", (role, expected) => {
    const out = html(h(HandoverCard, { ctx: { t: ID, s: ID, r: role, b: ID } as never, h: handover as never, branch: null, tz: "Asia/Jakarta" }));
    expect(linksOf(out)).toEqual([...expected]);
    const plain = text(out);
    for (const label of LABELS) expect(plain, `${role}: ${label}`).toContain(label);
  });
  it("a branch in the address changes nothing about who may open it", () => {
    const out = html(h(HandoverCard, { ctx: { t: ID, s: ID, r: "finance", b: "" } as never, h: handover as never, branch: ID, tz: "Asia/Jakarta" }));
    expect(linksOf(out)).toEqual([`/kasir/terbuka?cabang=${ID}`, `/kasir?cabang=${ID}`, "/kasir/tutup?status=recount"]);
  });
});

describe("Piutang detail Persetujuan link", () => {
  const open = (role: string) => {
    io.receivable = {
      kind: "ok", role, ctx: { t: ID, s: ID, r: role, b: ID }, tz: "Asia/Jakarta",
      r: { id: ID, branch_id: ID, patient: { id: ID, name: "Sinta", mrn: "RM-1" }, visit_id: ID, amount: 400_000, collected: 0, written_off: 0, open: 400_000, state: "open", age_days: 5, billed_on: null, created_at: "2026-12-20T03:00:00Z", collector: null, write_off_pending: true, lines: [] },
      lines: [], collections: [], source: { known: false, bills: [] }, invoices: [],
      schedule: { paid: 0, open: 400_000, today: "2026-12-25", can_set: false, schedules: [] },
      balance: 0, paylater: false, reminder: null,
    };
    return body(ReceivablePage({ params: Promise.resolve({ receivableId: ID }) }) as ReactElement);
  };
  it("links Persetujuan for owner, plain text for fo_cashier", async () => {
    const fo = await open("fo_cashier");
    expect(fo).not.toContain('href="/persetujuan"');
    expect(text(fo)).toContain("Owner memutuskannya di Persetujuan.");
    const own = await open("owner");
    expect(own).toContain('href="/persetujuan"');
  });
});

describe("Saldo Bank difference links", () => {
  const open = (role: string) => {
    io.bank = {
      kind: "ok", ctx: { t: ID, s: ID, r: role, b: "" }, last: "2026-12",
      d: { role, month: "2026-11", official: true, typed: 12_500_000, book: 10_000_000, difference: 2_500_000, typed_change: null, book_change: null, transit: 0, gateway: 0, waiting: 0, accounts: [{ id: ID, name: "BCA", last4: "1234", closed: false, balance: 12_500_000, before: null, recorded_at: "2026-12-01T03:00:00Z", by: "Keuangan", versions: 1, note: null }] },
    };
    return body(SaldoBankPage({ searchParams: Promise.resolve({}) }) as ReactElement);
  };
  it("links Mutasi Pembayaran for finance only; owner and auditor get plain text with Kas Kecil link", async () => {
    const fin = await open("finance");
    expect(fin).toContain('href="/keuangan/mutasi"');
    expect(fin).toContain('href="/keuangan/kas-kecil"');
    for (const role of ["owner", "auditor"]) {
      const out = await open(role);
      expect(out, role).not.toContain('href="/keuangan/mutasi"');
      expect(out, role).toContain('href="/keuangan/kas-kecil"');
      expect(out.replace(/<[^>]+>/g, ""), role).toContain("Keuangan mencatat pencairan di Mutasi Pembayaran. Setoran kasir ada di Kas Kecil.");
    }
  });
});
