// The words and the place of every matter that waits (vendor_home_queue, drizzle/0401). Pure: the home, the bell and the menu counts read
// the same table, so a matter always leads to one page. An unknown kind (a newer database) is shown without a place, never dropped.
import { deadline, TELL_CLINIC_HOURS, timeLeft } from "../notices/labels";

export type Matter = {
  kind: string; id: string | null; tenant_id: string | null; tenant: string | null;
  since: string | null; due: string | null; n: number; detail: string | null;
  waits: boolean; // another person must act
};

const NUMBER = new Intl.NumberFormat("id-ID");
const DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
export const NO_NAME = "Belum ada nama badan usaha";

export const CHANGE: Record<string, string> = { suspension: "Penangguhan", reactivation: "Pengaktifan kembali", exit: "Klinik keluar", closure: "Penutupan klinik" };
export const REQUEST: Record<string, string> = { server_fee_change: "Perubahan biaya server", invoice_waiver: "Pembebasan tagihan" };
export const VALUE: Record<string, string> = {
  tax_status: "Status PKP", tax_treatment: "Cara menghitung PPN", income_tax: "PPh 23", bank_account: "Rekening transfer",
  fee_bearer: "Pembayaran QRIS dan VA", settlement_rule: "Status lunas AutoLaris",
};
const word = (m: Record<string, string>, k: string | null) => (k && m[k]) || "Perubahan";

type Def = {
  page: string; // the menu row it counts for
  short: string; // the bell: "3 · Transfer diperiksa"
  title: (m: Matter) => string;
  act: string; // the button
  waitsFor?: string; // who, when the caller cannot act
  href?: (m: Matter) => string; // default: the page
  time?: (m: Matter, now: Date) => string | null; // instead of the age
};
const clinic = (base: string) => (m: Matter) => (m.tenant_id ? `${base}/${m.tenant_id}` : base);
const many = (n: number) => NUMBER.format(n);
const PO = "Menunggu Pemilik Platform";

export const MATTER: Record<string, Def> = {
  server_watch: { page: "/vendor/kesehatan", short: "Server KlinikMu", title: (m) => (m.detail === "backup" ? (m.since ? "Cadangan data server terlambat" : "Belum ada cadangan data server") : "Proses latar belakang server tidak berjalan"), act: "Lihat" },
  trouble: { page: "/vendor/kesehatan", short: "Klinik perlu dicek", title: (m) => `${many(m.n)} klinik perlu dicek`, act: "Lihat Sebabnya", href: () => "#gangguan" },
  lifecycle: { page: "/vendor/tenant", short: "Perubahan status klinik", title: (m) => `${word(CHANGE, m.detail)} menunggu persetujuan`, act: "Periksa", waitsFor: PO, href: clinic("/vendor/tenant") },
  lifecycle_stuck: { page: "/vendor/tenant", short: "Status belum berubah", title: (m) => `${word(CHANGE, m.detail)} disetujui, tetapi belum bisa dijalankan`, act: "Lihat Sebabnya", href: clinic("/vendor/tenant") },
  clinic_name: { page: "/vendor/tenant", short: "Nama klinik", title: () => "Perubahan nama klinik menunggu persetujuan", act: "Periksa", waitsFor: PO, href: clinic("/vendor/tenant") },
  owner_invite: { page: "/vendor/tenant", short: "Undangan Owner", title: () => "Undangan Owner menunggu persetujuan", act: "Periksa", waitsFor: PO, href: clinic("/vendor/tenant") },
  owner_invite_expired: { page: "/vendor/tenant", short: "Undangan Owner kedaluwarsa", title: () => "Undangan Owner kedaluwarsa", act: "Undang Lagi", href: clinic("/vendor/tenant") },
  billing_request: { page: "/vendor/tagihan", short: "Pengajuan tagihan", title: (m) => `${word(REQUEST, m.detail)} menunggu persetujuan`, act: "Periksa", waitsFor: PO, href: clinic("/vendor/tagihan") },
  billing_value: { page: "/vendor/tagihan", short: "Nilai Pajak & Rekening", title: (m) => `${word(VALUE, m.detail)} menunggu persetujuan`, act: "Periksa", waitsFor: PO, href: () => "/vendor/tagihan/pengaturan" },
  transfer: { page: "/vendor/tagihan", short: "Transfer bank", title: () => "Transfer bank perlu dicocokkan", act: "Cocokkan", waitsFor: PO, href: clinic("/vendor/tagihan") },
  slip: { page: "/vendor/tagihan", short: "Bukti potong PPh 23", title: () => "Bukti potong PPh 23 perlu diperiksa", act: "Periksa", href: clinic("/vendor/tagihan") },
  first_bill: { page: "/vendor/tagihan", short: "Tagihan pertama", title: () => "Tagihan pertama belum diterbitkan", act: "Terbitkan", href: clinic("/vendor/tagihan") },
  bill_overdue: { page: "/vendor/tagihan", short: "Tagihan lewat jatuh tempo", title: (m) => (m.n > 1 ? `${many(m.n)} tagihan lewat jatuh tempo` : "Tagihan lewat jatuh tempo"), act: "Buka Tagihan", href: clinic("/vendor/tagihan") },
  billing_review: { page: "/vendor/tagihan", short: "Tinjauan tagihan", title: (m) => `Tagihan: ${many(m.n)} hal perlu ditinjau`, act: "Tinjau", waitsFor: "Menunggu Keuangan", href: (m) => (m.tenant_id ? `/vendor/tagihan/${m.tenant_id}#tinjauan` : "/vendor/tagihan") },
  demo_new: { page: "/vendor/pengajuan-demo", short: "Pengajuan demo baru", title: (m) => `${many(m.n)} pengajuan demo baru`, act: "Hubungi", href: () => "/vendor/pengajuan-demo?status=baru" },
  demo_tell: { page: "/vendor/pengajuan-demo", short: "Pemohon perlu dikabari", title: (m) => `${many(m.n)} pemohon demo perlu dikabari sebelum datanya dihapus`, act: "Lihat Daftar" },
  prep_still: { page: "/vendor/onboarding", short: "Penyiapan terhenti", title: (m) => `${many(m.n)} klinik disiapkan tanpa perubahan lebih dari 7 hari`, act: "Tindak Lanjuti" },
  opened: { page: "/vendor/tenant", short: "Kabar klinik baru", title: (m) => (m.detail === "30" ? "Sudah sebulan beroperasi, tanyakan kabarnya" : "Sudah seminggu beroperasi, tanyakan kabarnya"), act: "Buka Klinik", href: clinic("/vendor/tenant") },
  little_used: { page: "/vendor/tenant", short: "Klinik jarang memakai aplikasi", title: (m) => (m.detail === "0" ? "Tidak memakai aplikasi dalam 7 hari" : `Memakai aplikasi hanya ${m.detail ?? "sedikit"} dari 7 hari`), act: "Buka Klinik", href: clinic("/vendor/tenant") },
  support: { page: "/vendor/sesi", short: "Sesi dukungan", title: () => "Sesi dukungan belum disetujui", act: "Lihat", waitsFor: "Menunggu Owner klinik" },
  evidence: { page: "/vendor/profil", short: "Bukti kepatuhan", title: () => "Bukti kepatuhan KlinikMu perlu diputuskan", act: "Periksa", waitsFor: PO },
  profile: { page: "/vendor/profil", short: "Profil belum lengkap", title: (m) => `Profil perusahaan: ${many(m.n)} hal belum lengkap`, act: "Lengkapi" },
  approvers: { page: "/vendor/tim", short: "Penyetuju kurang", title: () => "Belum ada dua Pemilik Platform dengan autentikator", act: "Buka Tim" },
  finance_missing: { page: "/vendor/tim", short: "Belum ada Keuangan", title: () => "Belum ada Keuangan aktif dengan autentikator", act: "Buka Tim" },
  bank_account_missing: { page: "/vendor/tagihan", short: "Rekening transfer kosong", title: () => "Rekening transfer KlinikMu belum diisi", act: "Isi Rekening", href: () => "/vendor/tagihan/pengaturan?ubah=bank_account" },
  recovery_wanted: { page: "/vendor/pemulihan", short: "Klinik minta pemulihan akses", title: () => "Klinik meminta pemulihan akses untuk stafnya", act: "Periksa" },
  recovery: { page: "/vendor/pemulihan", short: "Pemulihan akses", title: () => "Pemulihan akses menunggu persetujuan", act: "Periksa", waitsFor: PO },
  recovery_used: { page: "/vendor/pemulihan", short: "Pemulihan perlu ditinjau", title: () => "Pemulihan akses sudah dipakai, tinjau", act: "Tinjau" },
  notice: { page: "/vendor/gangguan", short: "Gangguan terbuka", title: (m) => (m.detail === "late" ? "Pengumuman lewat waktu, tetapi masih tampil di klinik" : "Gangguan belum selesai"), act: "Perbarui", href: (m) => (m.id ? `/vendor/gangguan/${m.id}` : "/vendor/gangguan") },
  notice_untold: {
    page: "/vendor/gangguan", short: "Klinik belum dikabari soal data pribadi", title: () => "Klinik belum dikabari soal data pribadi",
    act: "Buka Catatan", href: (m) => (m.id ? `/vendor/gangguan/${m.id}#data-pribadi` : "/vendor/gangguan"),
    time: (m, now) => (m.since ? `${timeLeft(deadline(m.since, TELL_CLINIC_HOURS), now).text} dari batas ${TELL_CLINIC_HOURS} jam` : null),
  },
  notice_draft: { page: "/vendor/gangguan", short: "Pengumuman siap terbit", title: () => "Pengumuman untuk semua klinik menunggu Pemilik Platform", act: "Periksa", href: (m) => (m.id ? `/vendor/gangguan/${m.id}` : "/vendor/gangguan") },
  domain_step: { page: "/vendor/domain", short: "Langkah domain klinik", title: (m) => `${many(m.n)} domain klinik perlu dikerjakan di Cloudflare`, act: "Kerjakan", href: () => "/vendor/domain?bagian=tindakan" },
  domain_confirm: { page: "/vendor/domain", short: "Domain perlu dipastikan", title: (m) => `${many(m.n)} domain klinik menunggu orang kedua`, act: "Pastikan", waitsFor: "Menunggu orang lain di tim", href: () => "/vendor/domain?bagian=tindakan" },
  domain_look: { page: "/vendor/domain", short: "Domain bermasalah", title: (m) => `${many(m.n)} domain klinik bermasalah`, act: "Lihat Sebabnya", href: () => "/vendor/domain?bagian=tindakan" },
  access_review: { page: "/vendor/tim", short: "Pemeriksaan akses tim", title: (m) => `Akses ${many(m.n)} anggota tim perlu diperiksa ulang`, act: "Periksa Akses" },
};

// The second line where a sentence tells more than the clinic's name and the age.
const WHY: Record<string, string> = {
  opened: "Hubungi klinik, lalu tulis hasilnya di Catatan.",
  little_used: "Tanyakan kendalanya, lalu tulis di Catatan.",
  profile: "Klinik baru belum bisa mulai beroperasi sebelum ini lengkap.",
  access_review: "Akses setiap orang diperiksa tiap 90 hari.",
  finance_missing: "Transfer bank dan faktur pajak belum bisa dicatat.",
  bank_account_missing: "Klinik belum bisa membayar tagihan server lewat transfer bank.",
  approvers: "Setiap persetujuan perlu dua orang yang berbeda.",
};

export function age(since: string, now: Date): string {
  const min = Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / 60_000));
  if (min < 60) return min < 2 ? "baru saja" : `${min} menit lalu`;
  if (min < 1440) return `${Math.floor(min / 60)} jam lalu`;
  return `${NUMBER.format(Math.floor(min / 1440))} hari lalu`;
}
export const calendarDay = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));

// These come first: something is down, still shown to clinics by mistake, or blocks every approval.
const FIRST = ["server_watch", "notice_untold", "trouble", "notice", "lifecycle_stuck", "approvers"];
const rank = (m: Matter) => (FIRST.includes(m.kind) ? FIRST.indexOf(m.kind) : FIRST.length);
/** The order of the database (oldest first), with the urgent kinds before it. */
export const inOrder = (rows: readonly Matter[]): Matter[] => [...rows].sort((a, b) => rank(a) - rank(b));

export type MatterView = { key: string; page: string | null; title: string; sub: string; href: string | null; act: string; waits: string | null };
/** `owner`: the reader is a Pemilik Platform himself, so the one who must act is another. */
export function matterView(m: Matter, now: Date, owner = false): MatterView {
  const d = Object.hasOwn(MATTER, m.kind) ? MATTER[m.kind] : undefined;
  const time = d?.time ? d.time(m, now) : m.due ? `jatuh tempo ${calendarDay(m.due)}` : m.since ? (m.n > 1 ? `paling lama ${age(m.since, now)}` : age(m.since, now)) : null;
  const sub = [m.tenant_id ? (m.tenant ?? NO_NAME) : null, WHY[m.kind] ?? null, time].filter(Boolean).join(" · ");
  return {
    key: `${m.kind}:${m.id ?? m.tenant_id ?? m.detail ?? ""}`, page: d?.page ?? null, title: d?.title(m) ?? "Hal lain yang menunggu", sub: sub.charAt(0).toUpperCase() + sub.slice(1),
    href: d ? (d.href?.(m) ?? d.page) : null, act: d?.act ?? "Buka", waits: m.waits ? (d?.waitsFor === PO && owner ? `${PO} lain` : (d?.waitsFor ?? "Menunggu orang lain")) : null,
  };
}

/** What the bell lists: one line per kind, only what this person can act on. */
export function bellLines(todo: Record<string, number>): { kind: string; label: string; n: number; page: string; href: string }[] {
  const lines = Object.keys(MATTER).filter((k) => (todo[k] ?? 0) > 0).map((k) => {
    const d = MATTER[k];
    // The address of the kind with its filter, for no single clinic; a place on Beranda itself ("#gangguan") is the page of its menu row here.
    const to = d.href?.({ kind: k, id: null, tenant_id: null, tenant: null, since: null, due: null, n: todo[k], detail: null, waits: false });
    return { kind: k, label: d.short, n: todo[k], page: d.page, href: to?.startsWith("/") ? to : d.page };
  });
  const other = Object.entries(todo).reduce((sum, [k, n]) => sum + (Object.hasOwn(MATTER, k) ? 0 : n), 0); // unknown kinds, as on Beranda
  return other > 0 ? [...lines, { kind: "other", label: "Hal lain", n: other, page: "/vendor", href: "/vendor" }] : lines;
}
/** The number beside a menu row. */
export const pageCount = (todo: Record<string, number>, page: string): number =>
  Object.entries(todo).reduce((sum, [k, n]) => sum + (Object.hasOwn(MATTER, k) && MATTER[k].page === page ? n : 0), 0);
