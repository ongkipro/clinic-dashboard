// K1–K19 report values from the real T-107 / T-088 readers (PR-95, UX-38; T-116 slice 2). No SQL of its own: dashboard_kpi (0126) for
// K1–K18 and target_list (0103) for K19 decide roles, tenant and branch scope; this module maps their payloads to report metrics without
// changing units (integer rupiah stays rupiah, counts stay counts, a ratio keeps numerator and denominator, K14 minutes → whole seconds,
// exact: the reader rounds to 0.1 minute = 6 s). What a reader cannot vouch for is "unavailable" with its reason, never 0 / Rp0:
// - a KPI the acting role may not read (07 Dashboards) → `forbidden` for that KPI only; the other KPIs of the report still show;
// - K4 with an undated cancellation (extra.complete = false), K5 with pre-cutover residue rows, K7 with an uncosted movement → `incomplete`;
// - a ratio with an empty denominator → no data; K19 for a period that is not one calendar month → `period_unsupported`;
// - K20–K29 → their own readers (report_k20 … report_k29 via readers.ts: decode → calculators.ts); K21 / K22 are read "as of" the period's
//   last day; K22 / K23 / K25 / K27 / K29 also give a table (rows the page shows under the header). Their roles are the readers' own;
// - K17 in a branch view → `branch_unattributed` (slice 3, K17 preflight 2026-11-20): dashboard_kpi drops branch-less rows under a branch
//   scope (0126:434) and the net actually paid sits on the payout line with no branch, so a branch-scoped total is accrued + adjusted
//   only — the gross, not what is owed (batches paid since 0269 have their branches; one from before it still has none, and a branch answer
//   cannot say so). Same conservative rule as T-114: decided on the scope the reader APPLIED (r.branch_id: an explicit
//   branch, or a manager bound to its branch — the reader echoes both); the consolidated total stays signed. Until a branch rule for paid
//   commission is decided, no branch K17 is shown, even where no payout exists yet.
// A branch outside the actor's scope is refused by the reader (ERR_NOT_FOUND / ERR_FORBIDDEN) and surfaces as the page's not-found.
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import { kpi, type Kpi, type KpiResult, type K12Extra, type K14Extra, type K15Extra, type K17Extra, type K18Extra, type K4Extra } from "../dashboards/dashboards";
import { listTargets, type TargetList } from "../../commission/targets/targets";
import { type KpiId, REPORTS, type ReportId } from "./dictionary";
import { CANCEL_CAUSE_LABEL } from "../review/review";
import { count, duration, type Metric, money, noData, pending, ratio, show, type Unavailable } from "./metrics";
import { read } from "./readers";

export type LiveKpi = { id: KpiId; label?: string; metric: Metric; unit?: string; basis: string }; // unit: what a count counts ("item")
export type LiveCell = string | Metric;
export type LiveTable = { kpi: KpiId; caption: string; columns: { id: string; label: string; numeric?: boolean }[]; rows: Record<string, LiveCell>[]; note?: string };
export type LiveReport = { report: ReportId; from: string; to: string; branchId: string | null; kpis: LiveKpi[]; tables: LiveTable[]; allForbidden: boolean };

const off = (reason: Unavailable): Metric => ({ kind: "unavailable", reason });
// DEC-117 Row 8 P2: distinguish absent optional keys (null/undefined -> 0) from malformed reader values
// (NaN, non-numeric text, unsafe integers -> NaN, which money()/count()/checkedRatio() render as unavailable: invalid).
const n = (v: unknown): number => {
  if (v === undefined || v === null) return 0;
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : Number.NaN;
  if (typeof v === "string" && /^-?\d+$/.test(v)) {
    const parsed = Number(v);
    return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
};
const dim = (r: KpiResult, k: string) => n(r.by_dim?.[k]);
const safeRatio = (num: number, den: number): Metric =>
  Number.isSafeInteger(num) && Number.isSafeInteger(den) ? ratio(num, den) : off("invalid");
// money totals: the reader's total is the sum of the money parts, null when there are none — a real Rp0 for a flow over the period
const total = (r: KpiResult): Metric => (r.total === null ? money(0) : money(n(r.total)));
const K17_BRANCH = "Komisi dari batch lama yang sudah dibayar hanya tercatat untuk seluruh klinik";
// The line under a figure says what was counted ("0 dari 8 pasien aktif"), or in general terms when the payload has no such count. Which
// branch a figure belongs to is a rule of the definition: it stays in the Kamus KPI (dictionary.ts `attribution`).
const BASIS: Record<KpiId, string> = {
  K1: "Pembayaran diterima dikurangi refund uang",
  K2: "Tindakan, produk dan konsultasi yang sudah diberikan, tanpa PPN",
  K3: "Tagihan dan paket yang dijual, setelah diskon dan refund, tanpa PPN",
  K4: "Tagihan yang belum dibayar, umurnya sejak tanggal tagihan",
  K5: "Sudah dibayar, belum diberikan",
  K6: "Sisa paket yang pindah ke Saldo Pasien",
  K7: "Layanan selesai dikurangi biaya bahan, produk, komisi pelaksana dan asisten",
  K8: "Kunjungan konsultasi dengan pembelian pada kunjungan itu",
  K9: "Rencana perawatan yang dipilih dalam 30 hari",
  K10: "Kunjungan pada periode ini",
  K11: "Pasien baru yang datang lagi",
  K12: "Tidak datang atau dibatalkan pasien kurang dari 24 jam",
  K13: "Lead yang sampai membayar",
  K14: "Waktu sampai jawaban pertama untuk lead yang masuk pada jam buka",
  K15: "Menit terisi dibanding menit jadwal",
  K16: "Kunjungan tindakan dengan penjualan produk",
  K17: "Hak komisi yang belum dibayar",
  K18: "Risiko stok",
  K19: "Nilai closing dibanding target bulanan",
  K20: "Penjualan dibagi jumlah tagihan",
  K21: "Pasien aktif yang tidak datang lagi",
  K22: "Menurut total penjualan sejak kunjungan pertama",
  K23: "Shift pada periode ini, rincian di tabel",
  K24: "Nilai tengah dari masuk antrean sampai diserahkan",
  K25: "Kode promo yang dipakai pada tagihan",
  K26: "Survei setelah kunjungan",
  K27: "Dokter dengan pemeriksaan atau permintaan klinis. Yang hanya mengerjakan tindakan ada di tabel tindakan",
  K28: "Nilai tengah dari check-in sampai layanan pertama",
  K29: "Menit terisi janji dibanding menit buka",
};
const basis = (id: KpiId, note?: string) => note || BASIS[id];
const nf = new Intl.NumberFormat("id-ID");
// "1 dari 8 pasien baru"; no sentence for a value that is not a number or an empty total (the figure itself says so)
const of = (num: number, den: number, what: string) => (Number.isSafeInteger(num) && Number.isSafeInteger(den) && den > 0 ? `${nf.format(num)} dari ${nf.format(den)} ${what}` : undefined);
const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)); // "23 Des 2026"
// the day a shift was opened, "(2)" for the second one of that day at that branch
const shiftName = (rows: { shift: string | null; branch: string; day: string | null }[], i: number) => {
  const x = rows[i];
  const nth = rows.slice(0, i + 1).filter((y) => y.shift !== null && y.day === x.day && y.branch === x.branch).length;
  return `${day(x.day!)}${nth > 1 ? ` (${nth})` : ""}`;
};
const monthName = (ym: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));

// shortages and surpluses are never set off against each other (rulebook 84); their value only for a role that reads stock value
const stockDifference = (x: K18Extra | null) => {
  if (!x || x.short === undefined) return "Hitung stok yang sudah diterapkan pada periode ini";
  const part = (word: string, c: number | undefined, value: number | undefined) => `${nf.format(n(c))} ${word}${value === undefined || n(c) === 0 ? "" : ` (${show(money(n(value)))})`}`;
  return `${part("kurang", x.short, x.short_value)}, ${part("lebih", x.surplus, x.surplus_value)}${x.uncosted ? `. ${nf.format(x.uncosted)} belum ada harga belinya` : ""}`;
};

// Beside K17 since 0269: what staff still have to give back, never taken off it, and what the period itself earned.
const staffDebt = (x: K17Extra | null): LiveKpi[] => (!x?.since || x.staff_debt === undefined ? [] : [
  { id: "K17", label: "Piutang staf", metric: money(n(x.staff_debt)), basis: `Komisi dibayar yang harus dikembalikan. Dipisah dari komisi terutang sejak ${day(x.since)}` },
  { id: "K17", label: "Komisi didapat pada periode ini", metric: money(n(x.earned_net)), basis: "Hak komisi dikurangi penyesuaian pada periode ini" },
]);

// One dashboard_kpi payload → the report rows of that KPI (pure; tested on crafted payloads and on the real reader).
export function fromKpi(id: KpiId, r: KpiResult): LiveKpi[] {
  switch (id) {
    case "K17":
      if (r.branch_id) return [{ id, metric: off("branch_unattributed"), basis: basis(id, K17_BRANCH) }];
      return [{ id, metric: total(r), basis: basis(id, `${BASIS.K17}, per ${day(r.to)}`) }, ...staffDebt(r.extra as K17Extra | null)]; // owed at the end of the period, not earned in it
    case "K1": case "K2": case "K3": case "K6":
      return [{ id, metric: total(r), basis: basis(id) }];
    case "K4": {
      const x = r.extra as K4Extra | null;
      const undated = n(x?.undated_cancellations);
      if (x && !Number.isSafeInteger(undated)) return [{ id, metric: off("invalid"), basis: basis(id) }];
      if (!x || x.complete !== true) {
        return [{ id, metric: off("incomplete"), basis: basis(id, `${undated} pembatalan tanpa tanggal`) }];
      }
      return [{ id, metric: total(r), basis: basis(id) }];
    }
    case "K5": {
      const residue = dim(r, "incomplete");
      if (!Number.isSafeInteger(residue)) return [{ id, metric: off("invalid"), basis: basis(id) }];
      return [{ id, metric: residue > 0 ? off("incomplete") : total(r), basis: basis(id, residue > 0 ? `${residue} catatan dari sebelum klinik memakai aplikasi ini` : undefined) }];
    }
    case "K7": {
      const uncosted = dim(r, "uncosted"), est = dim(r, "estimasi");
      if (!Number.isSafeInteger(uncosted) || !Number.isSafeInteger(est)) return [{ id, metric: off("invalid"), basis: basis(id) }];
      if (uncosted > 0) return [{ id, metric: off("incomplete"), basis: basis(id, `Biaya belum lengkap pada ${uncosted} pemakaian`) }];
      return [{ id, metric: total(r), basis: basis(id, est > 0 ? `${BASIS.K7} (sebagian estimasi)` : undefined) }];
    }
    case "K8": return [{ id, metric: safeRatio(dim(r, "purchase"), dim(r, "consultation")), basis: basis(id, of(dim(r, "purchase"), dim(r, "consultation"), "kunjungan konsultasi")) }];
    case "K9":
      return [
        { id, label: "Rencana dipilih ≤ 30 hari (jumlah)", metric: safeRatio(dim(r, "selected_30_count"), dim(r, "recommended_count")), basis: basis(id, of(dim(r, "selected_30_count"), dim(r, "recommended_count"), "item rencana")) },
        { id, label: "Rencana dipilih ≤ 30 hari (nilai)", metric: safeRatio(dim(r, "selected_30_value"), dim(r, "recommended_value")), basis: basis(id) },
      ];
    case "K10":
      return [
        { id, label: "Pasien baru", metric: count(dim(r, "new")), basis: "Kunjungan pertama di klinik" },
        { id, label: "Kunjungan pasien lama", metric: count(dim(r, "returning")), basis: "Dihitung per kunjungan, jadi satu pasien bisa beberapa kali" },
      ];
    case "K11": return [{ id, metric: safeRatio(dim(r, "second_visit"), dim(r, "new")), basis: basis(id, of(dim(r, "second_visit"), dim(r, "new"), "pasien baru datang lagi dalam 60 hari, atau batas lain bila diubah di Pengaturan")) }];
    case "K12": {
      const x = r.extra as K12Extra | null;
      const first: LiveKpi = { id, metric: safeRatio(n(x?.failed), n(x?.booked)), basis: basis(id, of(n(x?.failed), n(x?.booked), "janji")) };
      // the clinic's own cancellations stand beside the figure, never in it (rulebook 20); a payload without them says nothing about them
      if (!x || x.clinic_cause === undefined) return [first];
      const [clinic, doctor] = [n(x.clinic_cause), n(x.doctor_decision)];
      const parts = `${nf.format(clinic)} ${CANCEL_CAUSE_LABEL.clinic.toLowerCase()}, ${nf.format(doctor)} ${CANCEL_CAUSE_LABEL.doctor.toLowerCase()}`;
      return [first, { id, label: "Dibatalkan klinik", metric: Number.isSafeInteger(clinic + doctor) ? count(clinic + doctor) : off("invalid"), unit: "janji",
        basis: `${parts}. Tidak masuk angka tidak datang${x.since ? ` sejak ${day(x.since)}` : ""}` }];
    }
    case "K13": return [{ id, metric: safeRatio(dim(r, "paid"), dim(r, "lead")), basis: basis(id, of(dim(r, "paid"), dim(r, "lead"), "lead membayar")) }];
    case "K14": {
      const x = r.extra as K14Extra | null;
      const leads = n(x?.leads);
      if (!x || !Number.isSafeInteger(leads)) return [{ id, metric: x ? off("invalid") : noData, basis: basis(id) }];
      if (leads === 0) return [{ id, metric: noData, basis: basis(id) }];
      // the share against the SLA is labelled by the thresholds in effect at entry (sla_mix), never today's sla_minutes
      const mix = (x.sla_mix ?? []).map((m) => `Batas ${m.minutes} menit: ${m.within} dari ${m.leads}`).join(" · ");
      const only15 = (x.sla_mix ?? []).length > 0 && x.sla_mix!.every((m) => m.minutes === 15); // then the last two are one figure, shown once
      return [
        { id, label: "Waktu balas (nilai tengah)", metric: duration(x.median_minutes === null ? null : Math.round(x.median_minutes * 60)), basis: basis(id, of(n(x.answered), leads, "lead pada jam buka sudah dijawab")) },
        ...(only15 ? [] : [{ id, label: "Dijawab ≤ 15 menit", metric: safeRatio(n(x.within_15m), leads), basis: basis(id, of(n(x.within_15m), leads, "lead pada jam buka")) }]),
        { id, label: "Dijawab dalam batas waktu yang berlaku saat lead masuk", metric: safeRatio(n(x.within_sla), leads), basis: basis(id, mix) },
      ];
    }
    case "K15": {
      const x = r.extra as K15Extra | null;
      return [{ id, metric: safeRatio(n(x?.covered_minutes), n(x?.rostered_minutes)), basis: basis(id) }];
    }
    case "K16": return [{ id, metric: safeRatio(dim(r, "with_product"), dim(r, "treatment_visit")), basis: basis(id, of(dim(r, "with_product"), dim(r, "treatment_visit"), "kunjungan tindakan")) }];
    case "K18":
      return [
        { id, label: "Di bawah minimum", metric: count(dim(r, "below_min")), unit: "item", basis: "Keadaan stok saat ini" },
        { id, label: "Kedaluwarsa dekat", metric: count(dim(r, "expiring")), unit: "batch", basis: "Keadaan stok saat ini" },
        { id, label: "Selisih hitung", metric: count(dim(r, "variance")), unit: "batch", basis: stockDifference(r.extra as K18Extra | null) },
      ];
    default:
      return [{ id, metric: pending, basis: basis(id) }];
  }
}

// K19 from target_list: the BCs with a target this month — closing value actual ÷ target (money ÷ money), plans fully selected.
export function fromTargets(t: TargetList): LiveKpi[] {
  const bcs = t.rows.filter((r) => r.is_bc && r.target);
  const actual = bcs.reduce((s, r) => s + n(r.closing_value_actual), 0);
  const target = bcs.reduce((s, r) => s + n(r.target!.closing_value_target), 0);
  return [
    { id: "K19", label: "Closing vs target BC", metric: ratio(actual, target), basis: basis("K19", `${bcs.length} BC dengan target · ${monthName(t.period)}`) },
    { id: "K19", label: "Nilai closing BC", metric: money(actual), basis: basis("K19", monthName(t.period)) },
  ];
}

// K20–K29 from their reader (0130, K28 and K29 in their own migration) through the calculator: the KPI header rows and, where the KPI is a list, its table. Ids only — a
// patient appears by MRN (and by name only when the reader sends it: owner / manager), a doctor by display name, a promo by code + version.
const branchName = (names: ReadonlyMap<string, string>, id: string) => names.get(id) ?? "Cabang";
export async function readKpi(db: pg.ClientBase, id: KpiId, o: { from: string; to: string; branchId?: string | null }, branches: ReadonlyMap<string, string>)
  : Promise<{ kpis: LiveKpi[]; table?: LiveTable }> {
  const q = { from: o.from, to: o.to, branchId: o.branchId ?? null };
  switch (id) {
    case "K20": {
      const r = await read.k20(db, q);
      return { kpis: [{ id, metric: r.average, basis: basis(id, `${show(r.invoices)} tagihan · penjualan ${show(r.k3)}${r.k3.kind === "money" && r.k3.rupiah < 0 ? ". Di bawah nol karena refund periode ini lebih besar dari penjualannya" : ""}`) }] };
    }
    case "K21": {
      const r = await read.k21(db, { asOf: o.to, branchId: q.branchId });
      return { kpis: [{ id, metric: r.churn, basis: basis(id, `${show(r.churned)} dari ${show(r.active)} pasien aktif tidak datang dalam ${r.dormantDays} hari terakhir, per ${day(o.to)}`) }] };
    }
    case "K22": {
      const rows = await read.k22(db, { asOf: o.to, branchId: q.branchId, limit: 10 });
      return {
        // how many rows the list has is no figure of the clinic: the list alone, with what it counts
        kpis: [],
        table: { kpi: id, caption: "Pasien teratas", note: `${BASIS.K22} sampai ${day(o.to)}, bukan hanya pada periode di atas. Paling banyak 10 pasien.`, columns: [{ id: "mrn", label: "No. RM" }, ...(rows.some((x) => x.name !== null) ? [{ id: "name", label: "Nama" }] : []),
          { id: "ltv", label: "Total penjualan", numeric: true }],
          rows: rows.map((x) => ({ mrn: x.mrn, ...(x.name !== null ? { name: x.name } : {}), ltv: money(x.ltv) })) },
      };
    }
    case "K23": {
      const r = await read.k23(db, q);
      return {
        // every shift row of the period (an opened shift without a transaction counts too — R3 7ea04efd), Tanpa shift excluded
        kpis: [{ id, label: "Jumlah shift", metric: count(r.rows.filter((x) => x.shift !== null).length),
          basis: basis(id, r.rows.some((x) => x.shift === null) ? "Tanpa shift di tabel: tagihan, pembayaran atau refund yang tidak tercatat pada shift" : undefined) }],
        table: { kpi: id, caption: "Penjualan dan uang masuk per shift", columns: [{ id: "shift", label: "Shift dibuka" }, { id: "branch", label: "Cabang" },
          { id: "k3", label: "Penjualan", numeric: true }, { id: "k1", label: "Uang masuk", numeric: true }],
          rows: r.rows.map((x, i) => ({ shift: x.shift === null ? "Tanpa shift" : shiftName(r.rows, i), branch: branchName(branches, x.branch), k3: x.k3, k1: x.k1 })) },
      };
    }
    case "K24": return { kpis: [{ id, metric: await read.k24(db, q), basis: basis(id) }] };
    case "K25": {
      const r = await read.k25(db, q);
      return {
        kpis: [{ id, label: "Pemakaian kode promo", metric: count(r.rows.reduce((s, x) => s + (x.uses.kind === "count" ? x.uses.value : 0), 0)), basis: basis(id) }],
        table: { kpi: id, caption: "Performa kode promo", columns: [{ id: "code", label: "Kode" }, { id: "uses", label: "Pemakaian", numeric: true },
          { id: "discount", label: "Diskon", numeric: true }, { id: "k3", label: "Penjualan", numeric: true }],
          rows: r.rows.map((x) => ({ code: r.labels.get(x.version) ?? "Kode promo", uses: x.uses, discount: x.discount, k3: x.k3 })) },
      };
    }
    case "K26": {
      const r = await read.k26(db, q);
      return { kpis: [
        { id, label: "Kepuasan rata-rata", metric: r.average, basis: basis(id, `${show(r.responses)} survei`) },
        { id, label: "Skor ≤ 2", metric: r.low, basis: basis(id, r.low.kind === "ratio" ? of(r.low.num, r.low.den, "survei") : undefined) },
      ] };
    }
    case "K27": {
      const r = await read.k27(db, q);
      return {
        kpis: [{ id, label: "Dokter aktif", metric: count(r.rows.length), basis: basis(id) }],
        table: { kpi: id, caption: "Aktivitas dokter", columns: [{ id: "doctor", label: "Dokter" }, { id: "signed", label: "Ditandatangani", numeric: true },
          { id: "unsigned", label: "Belum ditandatangani > 24 jam", numeric: true }, { id: "decided", label: "Permintaan klinis diputuskan", numeric: true },
          { id: "median", label: "Dari check-in sampai ditandatangani", numeric: true }],
          rows: r.rows.map((x) => ({ doctor: r.names.get(x.doctor) ?? "Dokter", signed: x.signed, unsigned: x.unsignedOver24h, decided: x.requestsDecided, median: x.checkInToSignature })) },
      };
    }
    case "K28": {
      const r = await read.k28(db, q);
      return { kpis: [{ id, metric: r.wait, basis: `Rancangan. ${of(r.cared, r.visits, "kunjungan sudah dilayani") ?? BASIS.K28}` }] };
    }
    case "K29": {
      const r = await read.k29(db, q);
      return {
        kpis: ([["Pemakaian ruang", r.rooms, "ruang"], ["Pemakaian alat", r.devices, "alat"]] as const).map(([label, metric, what]) => ({ id, label, metric,
          basis: `Rancangan. ${metric.kind === "ratio" ? BASIS.K29 : `Belum ada janji yang memesan ${what}. Isi ${what} yang dibutuhkan di Layanan`}` })),
        table: { kpi: id, caption: "Pemakaian ruang dan alat (rancangan)", columns: [{ id: "resource", label: "Ruang atau alat" }, { id: "kind", label: "Jenis" }, { id: "branch", label: "Cabang" },
          { id: "booked", label: "Menit terisi", numeric: true }, { id: "open", label: "Menit buka", numeric: true }, { id: "use", label: "Pemakaian", numeric: true }],
          rows: r.rows.map((x) => ({ resource: x.label, kind: x.kind === "room" ? "Ruang" : "Alat", branch: branchName(branches, x.branch), booked: count(x.booked), open: count(x.open), use: x.use })) },
      };
    }
    default: return { kpis: [{ id, metric: pending, basis: basis(id) }] };
  }
}

// One calendar month exactly (YYYY-MM-01 .. its last day) → `YYYY-MM`, else null.
export function wholeMonth(from: string, to: string): string | null {
  if (!/^\d{4}-\d{2}-01$/.test(from)) return null;
  const [y, m] = from.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return to === last ? from.slice(0, 7) : null;
}

// Run one reader under a savepoint: a refusal for this KPI must not abort the page's transaction or the other KPIs.
async function guarded<T>(db: pg.ClientBase, fn: () => Promise<T>): Promise<T | "forbidden"> {
  await db.query("savepoint report_kpi");
  try {
    const r = await fn();
    await db.query("release savepoint report_kpi");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint report_kpi");
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return "forbidden";
    throw e; // ERR_NOT_FOUND (a branch outside scope), ERR_INVALID_INPUT (period) and anything else: the page's state, not a value
  }
}

export async function loadReport(db: pg.ClientBase, report: ReportId, o: { from: string; to: string; branchId?: string | null }): Promise<LiveReport> {
  const kpis: LiveKpi[] = [];
  const tables: LiveTable[] = [];
  let readable = 0, asked = 0;
  let branches: Map<string, string> | null = null;
  for (const id of REPORTS[report].kpis) {
    const k = Number(id.slice(1));
    asked++;
    if (k >= 20) {
      branches ??= new Map((await db.query<{ id: string; name: string }>(`select id, name from branches`)).rows.map((b) => [b.id, b.name]));
      const r = await guarded(db, () => readKpi(db, id, o, branches!));
      if (r === "forbidden") kpis.push({ id, metric: off("forbidden"), basis: basis(id) });
      else { readable++; kpis.push(...r.kpis); if (r.table) tables.push(r.table); }
      continue;
    }
    if (k === 19) {
      const month = wholeMonth(o.from, o.to);
      // DEC-117 Row 8 P2: verify role authorization and branch scope via target_list BEFORE returning
      // period_unsupported so unauthorized roles and out-of-scope branches are never masked by period shape.
      const probePeriod = month ?? o.from.slice(0, 7);
      const t = await guarded(db, () => listTargets(db, { period: probePeriod, branchId: o.branchId ?? null }));
      if (t === "forbidden") kpis.push({ id, metric: off("forbidden"), basis: basis(id) });
      else if (!month) { readable++; kpis.push({ id, metric: off("period_unsupported"), basis: basis(id, "Pilih satu bulan penuh, misalnya Bulan lalu") }); }
      else { readable++; kpis.push(...fromTargets(t)); }
      continue;
    }
    const r = await guarded(db, () => kpi(db, { kpi: id.toLowerCase() as Kpi, from: o.from, to: o.to, branchId: o.branchId ?? null }));
    if (r === "forbidden") kpis.push({ id, metric: off("forbidden"), basis: basis(id) });
    else { readable++; kpis.push(...fromKpi(id, r)); }
  }
  return { report, from: o.from, to: o.to, branchId: o.branchId ?? null, kpis, tables, allForbidden: asked > 0 && readable === 0 };
}
