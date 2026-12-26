// The first rows behind the figures of Ringkasan Klinis, Ringkasan Apotek and Ringkasan Pembelian (ADAPTIVE.md section 13), as HomeLists draws them. Pure: waiting.ts
// read them through the readers of the pages they open. Siapkan and Serahkan have no rows here: those name a patient.
import type { HomeList } from "../../../../components/dashboard/rows-card";
import { branchHref } from "../../../../components/shell/branch-select";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { PAY_UNBLOCK, PO_STATE, rp } from "../../pembelian/labels";
import { monthName } from "../../kepatuhan/periods";
import { BATCH_STATE, date, dayOf, orderedText, qty, UNFIT_LABEL, when } from "../../stok/labels";
import { siteTextsHref } from "../part";
import type { ApotekWaiting, KlinisWaiting, PembelianWaiting, RulesOpen } from "./waiting";

type Lists = (HomeList | undefined)[];
/** P20: a reminder while no start date is chosen; once it is, one line for the products that cannot be sold because something is missing (AU-goods-6). */
export const rulesRow = (id: string, r: RulesOpen | undefined): HomeList | undefined => (r?.started ? (r.incomplete > 0 ? { id, title: "Produk belum lengkap", href: "/stok/golongan", rows: [{
  key: "lengkapi", href: "/stok/golongan", title: `Lengkapi ${r.incomplete} produk`, subtitle: "Golongan atau nomor izin edarnya belum diisi, jadi belum bisa dijual.",
}] } : undefined) : r ? { id, title: "Aturan golongan produk", href: "/stok/golongan", rows: [{
  key: "mulai", href: "/stok/golongan", title: "Tanggal mulai belum ditetapkan", subtitle: r.incomplete > 0 ? `${r.incomplete} dari ${r.products} produk belum lengkap. Sebaiknya mulai sebelum 4 Mei 2027.` : "Semua produk sudah lengkap. Sebaiknya mulai sebelum 4 Mei 2027.",
}] } : undefined);
const days = (n: number) => (n === 0 ? "Kedaluwarsa hari ini" : `${n} hari lagi`);
const DAY = 86_400_000;

// Beside the two lists of the home's own reader (corrections, permits about to end). Complaints and incidents have no rows: those name a patient.
export function klinisLists(w: KlinisWaiting): Lists {
  const m = w.monthly;
  const duties = m ? [
    ...(m.access ? [{ key: "akses", href: `/audit/pemeriksaan-akses?bulan=${m.month}`, title: "Pemeriksaan akses rekam medis", subtitle: `${monthName(m.month)} belum diperiksa` }] : []),
    ...(m.quality ? [{ key: "mutu", href: `/kepatuhan/mutu?bulan=${m.month}`, title: "Mutu Layanan", subtitle: `${monthName(m.month)}: ${m.quality} ukuran belum diisi` }] : []),
  ] : [];
  return [
    duties.length > 0 ? { id: "rk-bulanan", title: "Tugas bulan lalu", href: duties[0].href, rows: duties } : undefined,
    w.numbers?.length ? { id: "rk-angka", title: "Persiapan klinis", href: "/layanan/angka-awal", rows: w.numbers.map((x) => ({ key: x.key, href: x.href, title: x.text, subtitle: "Buka Angka Awal Klinis" })) } : undefined,
    rulesRow("rk-golongan", w.rules),
    w.approvals && { id: "rk-setuju", title: "Persetujuan menunggu Anda", href: "/persetujuan", rows: w.approvals.map((a) => ({ key: a.id, href: `/persetujuan/${a.id}`, title: a.typeLabel, subtitle: `Diajukan ${a.requesterName ?? "staf"} ${when(a.requestedAt.toISOString())}` })) },
    w.siteTexts ? { id: "rk-situs", title: "Teks situs menunggu Anda", href: siteTextsHref, rows: [{ key: "teks", href: siteTextsHref, title: `${w.siteTexts} teks perawatan`, subtitle: "Periksa isinya sebelum tampil di situs klinik" }] } : undefined,
    w.check && { id: "rk-periksa", title: "Izin menunggu Anda verifikasi", href: "/staf?segmen=kredensial&status=menunggu", rows: w.check.map((s) => ({ key: s.id, href: `/staf/${s.id}?bagian=izin`, person: true, staffId: s.id, title: s.name, subtitle: `${s.n} izin baru dicatat` })) },
    w.without && w.permits && { id: "rk-izin", title: "Staf tanpa izin lengkap", href: w.permits.href, rows: w.without.map((s) => ({ key: s.id, href: w.permits!.href, person: true, staffId: s.id, title: s.name, subtitle: "STR atau SIP belum berlaku" })) },
    w.overdue && w.devices && { id: "rk-alat", title: "Jadwal alat terlewat", href: w.devices.href, rows: w.overdue.map((x) => ({ key: x.id, href: w.devices!.href, title: x.device, subtitle: `${x.kind === "calibration" ? "Kalibrasi" : "Perawatan"} jatuh tempo ${date(x.due)}` })) },
  ];
}

export function apotekLists(w: ApotekWaiting, now = Date.now()): Lists {
  const vials = w.watch?.vials.filter((v) => v.lapsed || Date.parse(v.use_by) <= now + DAY);
  return [
    rulesRow("ra-golongan", w.rules),
    w.reports && { id: "ra-musnah", title: "Pemusnahan belum dilaporkan", href: "/stok/pemusnahan", rows: w.reports.map((x) => ({ key: x.id, href: `/stok/pemusnahan/${x.id}/laporan`, title: x.name, subtitle: `Batch ${x.batch_no}` })) },
    w.watch && { id: "ra-batch", title: "Batch perlu perhatian", href: "/stok/batch", rows: w.watch.batches.map((b) => ({
      key: b.id, href: `/stok/item/${b.item_id}`, title: b.name, subtitle: `Batch ${b.batch_no} · sisa ${qty(b.quantity, b.unit)} · ${date(b.expiry)}`,
      badge: b.unfit ? <StatusBadge tone="danger">{UNFIT_LABEL[b.unfit]}</StatusBadge>
        : b.state === "active" ? <StatusBadge tone={b.days_left <= 30 ? "danger" : b.days_left <= 90 ? "warning" : "neutral"}>{days(b.days_left)}</StatusBadge>
          : <StatusBadge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</StatusBadge>,
    })) },
    vials && { id: "ra-vial", title: "Vial lewat atau mendekati batas", href: "/stok/batch", rows: vials.map((v) => ({
      key: v.id, href: `/stok/item/${v.item_id}`, title: v.name, subtitle: `Batch ${v.batch_no} · batas pakai ${when(v.use_by)}`,
      badge: v.lapsed && <StatusBadge tone="danger">Lewat batas pakai</StatusBadge>,
    })) },
    w.onTheWay && { id: "ra-transfer", title: "Transfer masuk", href: "/pembelian/transfer", rows: w.onTheWay.map((t) => ({
      key: t.id, href: "/pembelian/transfer", title: `Dari ${t.from_branch}`, subtitle: `Dikirim ${dayOf(t.created_at)} · ${t.lines.length} item`,
    })) },
    w.due && { id: "ra-hitung", title: "Hitungan jatuh tempo", href: "/stok/opname", rows: w.due.map((i) => ({
      key: `${i.item_id}${i.every}`, href: "/stok/opname", title: i.name, subtitle: `Dihitung ${i.every} · ${i.days_late > 0 ? `terlambat ${i.days_late} hari` : "jatuh tempo hari ini"}`,
    })) },
  ];
}

/** today: the clinic's day of the figures; an invoice counts up to 7 days ahead, as in "Utang jatuh tempo". */
export function pembelianLists(w: PembelianWaiting, today: string): Lists {
  const at = (id: string) => (w.branches && w.branches.size > 1 ? w.branches.get(id) : undefined);
  const line = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ");
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * DAY).toISOString().slice(0, 10);
  return [
    w.low && { id: "rp-minimum", title: "Di bawah minimum", href: "/stok/item?tampil=rendah", rows: w.low.map((a) => ({
      key: `${a.branch_id}${a.item_id}`, href: branchHref(`/stok/item/${a.item_id}`, a.branch_id), title: a.name,
      subtitle: line(`Sisa ${qty(a.quantity, a.unit)} dari minimum ${qty(a.min_qty, a.unit)}`, orderedText((w.ordered ?? []).filter((o) => o.item_id === a.item_id && o.branch_id === a.branch_id), a.unit), at(a.branch_id)),
    })) },
    w.pos && { id: "rp-po", title: "PO terbuka", href: "/pembelian/po", rows: w.pos.map((p) => ({
      key: p.id, href: `/pembelian/po/${p.id}`, title: p.number, subtitle: line(p.supplier_name, at(p.branch_id), p.expected_date ? `perkiraan tiba ${date(p.expected_date)}` : undefined),
      badge: <StatusBadge tone={PO_STATE[p.state].tone}>{PO_STATE[p.state].label}</StatusBadge>,
    })) },
    w.invoices && { id: "rp-utang", title: "Utang jatuh tempo", href: "/pembelian/utang", rows: w.invoices.filter((i) => i.due_date <= until).map((i) => ({
      key: i.id, href: `/pembelian/utang/${i.id}`, title: `${i.number}, ${rp(i.outstanding)}`, subtitle: line(i.supplier_name, at(i.branch_id), `jatuh tempo ${date(i.due_date)}`),
      badge: i.blocked ? <StatusBadge tone={PAY_UNBLOCK[i.blocked].tone}>{PAY_UNBLOCK[i.blocked].label}</StatusBadge> : i.overdue && <StatusBadge tone="danger">Lewat jatuh tempo</StatusBadge>,
    })) },
  ];
}
