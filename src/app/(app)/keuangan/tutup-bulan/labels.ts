// Words of Tutup Bulan (0286): what the check found, as a list a person can walk through. Pure; tested in tests/accounting/month-close-page.test.ts.
import type { CloseCheck } from "../../../../modules/accounting/close/close";
import { mayOpen } from "../../../../lib/may-open";
import { signed, SHIFT_STATE } from "../../kasir/tutup/labels";
import { day, rp, stuckText } from "../buku-besar/labels";
import { methodLabel } from "../mutasi/labels";

export const monthName = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
/** The first and the last day of a month. */
export const monthDays = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return { from: `${m}-01`, to: new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) };
};
const localDay = (iso: string) => day(new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }));

/** block: the month cannot be locked before it is settled. warn: look at it, the lock goes on. */
export type CheckState = "block" | "warn" | "done";
export type CheckRow = { key: string; text: string; detail?: string; href?: string };
export type CheckItem = { id: string; title: string; state: CheckState; found: string; help?: string; rows: CheckRow[]; link?: { href: string; label: string } };

const BATCH: Record<CloseCheck["batches"][number]["state"], string> = { draft: "Belum diajukan", pending_approval: "Menunggu persetujuan Owner", approved: "Disetujui, belum dibayar" };
const ORDER: CheckState[] = ["block", "warn", "done"];
// "3 barang", and what the page behind the link shows when that is more: it also holds what came after the month.
const beside = (part: string, here: number, there: number, show: (n: number) => string) => (there > here ? `${part}. Di halamannya tampil ${show(there)}, termasuk bulan berikutnya` : part);

export function checkItems(c: CloseCheck): CheckItem[] {
  const month = monthDays(c.period);
  if (c.running) month.to = c.today; // the pages behind the links refuse a day that has not come
  const period = `dari=${month.from}&sampai=${month.to}`;
  const to = (href: string) => (mayOpen(c.role, href) ? href : undefined);
  const link = (href: string, label: string) => (mayOpen(c.role, href) ? { href, label } : undefined);
  const stops = (b: CloseCheck["blockers"][number]): CheckState => (c.blockers.includes(b) && !c.locked && !c.before_start && !c.running ? "block" : "warn"); // nothing holds a month that is closed already
  const open = c.shifts.filter((s) => s.state === "open");
  const differ = c.shifts.filter((s) => s.state !== "open");
  const shift = (s: CloseCheck["shifts"][number]): CheckRow => ({
    key: s.id, text: s.cashier, detail: `${s.branch}, dibuka ${day(s.day)}${s.state === "open" ? "" : `. ${SHIFT_STATE[s.state].label}`}`, href: to(`/kasir/tutup/${s.id}`),
  });
  const waiting = c.waiting > 0 || c.import_waiting;
  const goods = c.receipts.reduce((n, r) => n + r.count, 0);
  const items: CheckItem[] = [
    {
      id: "shift", title: "Shift kasir yang belum ditutup", state: open.length ? stops("open_shifts") : "done", found: open.length ? `${open.length} shift` : "Semua shift sudah ditutup",
      help: "Kasirnya atau manajer cabang menghitung uang laci, lalu menutup shiftnya.", rows: open.map(shift),
    },
    {
      id: "jurnal", title: "Jurnal otomatis yang menunggu", state: waiting ? stops("postings_waiting") : "done",
      found: c.waiting > 0 ? `${c.waiting} transaksi` : waiting ? "Saldo awal yang diimpor" : "Semua transaksi sudah dijurnal",
      help: c.stuck ? stuckText(c.stuck) : "Biasanya selesai sendiri dalam beberapa menit. Muat ulang halaman ini. Kalau besok masih ada, hubungi KlinikMu.", rows: [],
      link: waiting ? link(`/keuangan/tutup-bulan?bulan=${c.period}`, "Muat Ulang") : undefined,
    },
    {
      id: "selisih", title: "Selisih kas yang belum diputuskan", state: differ.length + c.petty.length ? "warn" : "done",
      found: differ.length + c.petty.length ? `${differ.length + c.petty.length} selisih` : "Tidak ada selisih yang menunggu",
      help: "Selisih yang disetujui setelah bulan dikunci masuk ke bulan berikutnya.",
      rows: [...differ.map(shift), ...c.petty.map((p) => ({ key: p.branch_id, text: "Kas kecil", detail: `${p.branch}, dihitung ${day(p.day)}. Menunggu persetujuan`, href: to(`/keuangan/kas-kecil?cabang=${p.branch_id}`) }))],
      link: link("/persetujuan", "Buka Persetujuan"),
    },
    {
      id: "cair", title: "QRIS dan EDC yang belum dicatat cair", state: c.payouts.length ? "warn" : "done", found: c.payouts.length ? rp(c.payouts.reduce((n, p) => n + p.amount, 0)) : "Semua uang bulan ini sudah dicatat cair",
      help: "Catat pencairannya kalau uangnya sudah masuk rekening.",
      rows: c.payouts.map((p) => ({ key: `${p.branch}:${p.method}`, text: `${methodLabel(p.method)}, ${p.branch}`, detail: beside(rp(p.amount), p.amount, p.listed, rp) })),
      link: link(`/keuangan/mutasi?${period}`, "Buka Mutasi Pembayaran") ?? link(`/keuangan/kewajiban?${period}#h-gateway_clearing`, "Lihat Uang yang Belum Cair"),
    },
    {
      id: "faktur", title: "Barang diterima tanpa faktur pemasok", state: goods ? "warn" : "done", found: goods ? `${goods} barang` : "Semua barang sudah ada fakturnya",
      help: "Catat faktur pemasoknya, supaya utang bulan ini benar.",
      rows: c.receipts.map((r) => ({ key: r.branch_id, text: r.branch, detail: beside(`${r.count} barang, ${rp(r.amount)}`, r.count, r.listed, (n) => `${n} barang`), href: to(`/pembelian/utang?cabang=${r.branch_id}`) })),
    },
    {
      id: "produk", title: "Produk diserahkan tanpa tagihan", state: c.handovers ? "warn" : "done", found: c.handovers ? `${c.handovers} produk` : "Semua produk sudah ditagih",
      help: "Harga modalnya belum tercatat di buku besar.", rows: [], link: link(`/keuangan/buku-besar/penyerahan?${period}`, "Buka Produk Belum Ditagih"),
    },
    {
      id: "komisi", title: "Komisi yang belum dibayar", state: c.batches.length || c.unbatched !== 0 ? "warn" : "done", found: c.batches.length ? `${c.batches.length} batch` : c.unbatched !== 0 ? "Batch bulan ini belum dibuat" : "Tidak ada yang menunggu",
      help: "Komisinya sudah tercatat sebagai utang. Pembayaran setelah bulan dikunci masuk ke bulan pembayarannya.",
      rows: [
        ...c.batches.map((b) => ({ key: b.id, text: `Batch ${monthName(b.period)}`, detail: `${BATCH[b.state]}${b.state === "draft" ? "" : `, ${rp(b.net_payable)}`}${b.pay_on ? `, rencana bayar ${day(b.pay_on)}` : ""}`, href: to(`/komisi/batch/${b.id}`) })),
        ...(c.unbatched !== 0 && !c.running ? [{ key: "tanpa", text: "Belum masuk batch", detail: beside(rp(c.unbatched), c.unbatched, c.unbatched_listed, rp), href: to("/komisi") }] : []),
      ],
    },
    {
      id: "bank", title: "Saldo rekening bank", state: c.bank.accounts === 0 || c.bank.missing > 0 || (c.bank.difference ?? 0) !== 0 ? "warn" : "done",
      found: c.bank.accounts === 0 ? "Belum ada rekening yang dicatat" : c.bank.missing > 0 ? `${c.bank.missing} rekening belum diisi` : c.bank.difference === null ? "Semua rekening sudah diisi"
        : c.bank.difference === 0 ? "Cocok dengan buku besar" : signed(c.bank.difference),
      help: "Isi saldo akhir dari rekening koran, lalu cari sebab selisihnya.", rows: [], link: link(`/keuangan/rekon/bank?bulan=${c.period}`, "Buka Saldo Bank"),
    },
  ];
  // a running month has no bank statement and no commission batch yet: both come after its last day
  return items.filter((i) => !c.running || (i.id !== "bank" && (i.id !== "komisi" || c.batches.length > 0))).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}

const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
export type LockState = { kind: "running"; text: string } | { kind: "locked"; text: string } | { kind: "read"; text: string } | { kind: "blocked"; text: string } | { kind: "ready"; ask: string };
/** What the lock card says: closed already, not this role, what comes first, or the question before the lock. */
export function lockState(c: CloseCheck, items: CheckItem[] = checkItems(c)): LockState {
  const name = monthName(c.period);
  if (c.running) return { kind: "running", text: `${name} masih berjalan. Bulan ini bisa dikunci mulai ${day(nextDay(monthDays(c.period).to))}.` };
  if (c.locked) return { kind: "locked", text: `${name} dikunci ${localDay(c.locked.at)}${c.locked.by ? ` oleh ${c.locked.by}` : ""}.` };
  if (c.before_start) return { kind: "locked", text: `${name} sebelum buku resmi dimulai, jadi sudah tertutup.` };
  if (c.role !== "finance") return { kind: "read", text: "Keuangan yang mengunci bulan ini." };
  const first = items.filter((i) => i.state === "block");
  if (first.length) return { kind: "blocked", text: `Belum dapat dikunci. Selesaikan dulu: ${first.map((i) => i.title.toLowerCase()).join(" dan ")}.` };
  const left = items.filter((i) => i.state === "warn").length;
  return { kind: "ready", ask: `Kunci ${name}?${left ? ` Masih ada ${left} hal yang perlu diperiksa.` : ""} Bulan yang dikunci tidak dapat dibuka lagi.` };
}
