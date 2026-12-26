// Rekap Harian as one text for a chat (MF-3). Pure: the page shows the same words it copies. Totals only, never a patient.
export type DayRecap = {
  branch: { id: string; name: string }; day: string; today: boolean; as_of: string; timezone: string; role: string;
  blind: boolean; // the reader may still count an open drawer: no cash, no sum of money, no sales
  money: { method: string; n: number; amount: number | null }[]; refunds: number | null; received: number | null; top_ups: number | null; deposits_in: number | null;
  balance_used: number; deposits_used: number; sales: number | null; delivered: number | null; // treatments, consultations and products handed over; null for a cashier who still counts
  patients: { new: number; returning: number }; no_show: number; late_cancel: number;
  treatments: { name: string; n: number }[]; treatments_done: number; products: { name: string; n: number }[]; medicines_handed: number;
  staff: { name: string; role: "doctor" | "therapist" | "nurse"; n: number }[];
  open_bills: { n: number; total: number }; visits_inside: number; target: { amount: number; reached: number } | null;
  machines?: { name: string; kind: "edc" | "qris"; amount: number; n: number; difference: number | null; missing: number }[]; // MF-7: per EDC machine and QRIS sticker
  shifts: { id: string; cashier: string; state: "open" | "pending_approval" | "recount" | "closed"; opened_at: string; closed_at: string | null; variance: number | null }[];
};
const nf = new Intl.NumberFormat("id-ID");
const rp = (n: number) => `${n < 0 ? "−" : ""}Rp${nf.format(Math.abs(Number(n)))}`;
const METHOD: Record<string, string> = { cash: "Tunai", edc: "EDC", qris: "QRIS Online", qris_manual: "QRIS", transfer: "Transfer", va: "VA", payment_link: "Link", paylater: "Paylater", voucher: "Voucher platform" };
export const methodName = (m: string) => METHOD[m] ?? m;
export const TEAM: [DayRecap["staff"][number]["role"], string][] = [["doctor", "Dokter"], ["therapist", "Terapis"], ["nurse", "Perawat"]];
const bare = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, "");
export const dayName = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
/** What the slips of a machine said beside the system. */
export const slipState = (m: { difference: number | null; missing: number }) => m.missing > 0 ? "slip belum diisi" : m.difference === null ? "" : Number(m.difference) === 0 ? "cocok" : `selisih ${m.difference > 0 ? "+" : ""}${rp(m.difference)}`;
export const share = (t: { amount: number; reached: number }) => Math.floor((Number(t.reached) * 100) / Number(t.amount));

type Shift = DayRecap["shifts"][number];
/** Whose drawer; with its hours when the same person had more than one that day, and the date before an hour of another day. */
export const shiftName = (s: Shift, r: DayRecap): string => {
  const at = (iso: string) => {
    const d = new Date(iso);
    const other = r.day !== undefined && new Intl.DateTimeFormat("en-CA", { timeZone: r.timezone }).format(d) !== r.day;
    return `${other ? `${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: r.timezone }).format(d)} ` : ""}${new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: r.timezone }).format(d)}`;
  };
  return r.shifts.filter((x) => x.cashier === s.cashier).length > 1 ? `${bare(s.cashier)}, ${at(s.opened_at)}${s.closed_at ? ` sampai ${at(s.closed_at)}` : ""}` : bare(s.cashier);
};
export const shiftState = (s: Shift): string => s.state === "open" ? "Masih buka" : s.state === "recount" ? "Perlu dihitung ulang" : s.state === "pending_approval" ? "Menunggu persetujuan"
  : s.variance === null ? "Ditutup" : Number(s.variance) === 0 ? "Cocok" : `Selisih ${s.variance > 0 ? "+" : ""}${rp(s.variance)}`;

/** What keeps the day from being finished; empty: nothing. */
export function unfinished(r: DayRecap): string[] {
  const open = r.shifts.filter((s) => s.state === "open"), again = r.shifts.filter((s) => s.state === "recount"), wait = r.shifts.filter((s) => s.state === "pending_approval");
  const names = (xs: typeof open) => xs.map((s) => shiftName(s, r)).join(" dan ");
  return [
    open.length > 0 ? `Shift ${names(open)} masih buka` : "",
    again.length > 0 ? `Shift ${names(again)} perlu dihitung ulang` : "",
    wait.length > 0 ? `Selisih shift ${names(wait)} menunggu persetujuan` : "",
    r.visits_inside > 0 ? `${r.visits_inside} kunjungan belum selesai` : "",
  ].filter(Boolean);
}
const TOP = 5;
const list = (xs: { name: string; n: number }[], unit: string) => [...xs.slice(0, TOP).map((x) => `- ${x.name}: ${nf.format(Number(x.n))}`), ...(xs.length > TOP ? [`- ${xs.length - TOP} ${unit} lain`] : [])];

export function recapText(r: DayRecap): string {
  const left = unfinished(r);
  const parts: string[][] = [
    [`*Rekap Harian ${r.branch.name}*`, dayName(r.day), ...(left.length > 0 ? [`BELUM SELESAI: ${left.join("; ")}`] : [])],
    [r.received === null ? "*Uang masuk*: setelah shift ditutup" : `*Uang masuk*: ${rp(r.received)}`,
      ...r.money.map((m) => `- ${methodName(m.method)}: ${m.amount === null ? "setelah shift ditutup" : `${rp(m.amount)} (${m.n})`}`),
      ...(r.machines ?? []).map((m) => `- Mesin ${m.name}: ${rp(m.amount)}${slipState(m) ? `, ${slipState(m)}` : ""}`),
      ...(r.refunds ? [`- Dikembalikan ke pasien: ${rp(-r.refunds)}`] : []),
      ...(r.top_ups || r.deposits_in ? [`Termasuk ${[r.top_ups ? `isi Saldo ${rp(r.top_ups)}` : "", r.deposits_in ? `DP janji ${rp(r.deposits_in)}` : ""].filter(Boolean).join(" dan ")}`] : [])],
    [...(r.sales === null ? [] : [`*Penjualan* (tanpa PPN): ${rp(r.sales)}`]), `*Nilai tindakan, konsultasi, dan produk diserahkan* (tanpa PPN): ${r.delivered === null ? "setelah shift ditutup" : rp(r.delivered)}`,
      ...(r.balance_used ? [`Saldo dipakai: ${rp(r.balance_used)}`] : []), ...(r.deposits_used ? [`DP dipakai: ${rp(r.deposits_used)}`] : [])],
    [`*Kunjungan*: ${r.patients.new + r.patients.returning} (${r.patients.new} pasien baru, ${r.patients.returning} pasien lama)`, `Tidak datang: ${r.no_show}. Batal kurang dari 24 jam: ${r.late_cancel}`],
    [`*Tindakan selesai*: ${r.treatments_done}`, ...list(r.treatments, "tindakan")],
    ...(r.products.length > 0 || r.medicines_handed > 0 ? [["*Produk diserahkan*", ...list(r.products, "produk"), ...(r.medicines_handed ? [`- Obat: ${r.medicines_handed} item`] : [])]] : []),
    ...(r.staff.length > 0 ? [["*Tindakan per orang*", ...TEAM.flatMap(([k, label]) => { const x = r.staff.filter((s) => s.role === k); return x.length > 0 ? [`${label}: ${x.map((s) => `${bare(s.name)} ${s.n}`).join(", ")}`] : []; })]] : []),
    [`*Tagihan terbuka*: ${r.open_bills.n === 0 ? "tidak ada" : `${r.open_bills.n}, sisa ${rp(r.open_bills.total)}`}`,
      ...(r.target ? [`*Target bulan ini*: ${share(r.target)}% (${rp(r.target.reached)} dari ${rp(r.target.amount)})`] : []),
      ...r.shifts.map((s) => `Laci ${shiftName(s, r)}: ${shiftState(s).replace(/^./, (c) => c.toLowerCase())}`)],
  ];
  return parts.map((p) => p.join("\n")).join("\n\n");
}
