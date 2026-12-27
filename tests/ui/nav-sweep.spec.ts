// T-130 (PR-86) — navigation sweep: every `19` §2 page renders for its allowed roles and is absent for the others.
// Two modes, like tests/ui/shell.spec.ts:
// - Without RUN_UI_SWEEP (Vitest, no database, no server): the structural sweep —
//   1. 19 §2.1–§2.15 menu rows ↔ nav.ts pages (both directions; record-reached pages excluded with a reason), §2.17 Pengaturan
//      pages ↔ the settings registry groups, §2.18 tabs and landing page per role;
//   2. role filtering: each role's menu holds exactly the pages that list it (absent, never disabled), every role 19 names is
//      in nav.ts, and every nav role is allowed by the 07 capability behind the page (07 column not "–");
//   3. route audit: every nav href is built on disk, owned by a pending task (Allowed Paths of T-105 and later), or listed in
//      ORPHANS below — an unbuilt route nobody owns fails the gate, and a stale ORPHANS entry fails too (punch-list for Panel 2).
// - With RUN_UI_SWEEP=1 (node, needs a running server and per-role sessions): the browser sweep at 390 and 1440 —
//   RUN_UI_SWEEP=1 BASE_URL=http://localhost:3911 SWEEP_STATES=dir-with-<role>.json PLAYWRIGHT_CORE=... node tests/ui/nav-sweep.spec.ts out-dir
//   T-130 Done-when ("`pnpm test:ui -- nav-sweep` passes for every role at 390 and 1440") is this mode (tables and words also at 1180), after T-121/T-122/T-126/T-129.
// Verification only: a missing page is a defect in its builder task, never built here.
// Seed: tests/ui/seeds/nav-sweep.seed.ts — run: pnpm ui:run tests/ui/nav-sweep.spec.ts (scripts/ui-run.sh; docs/ui-runs.md).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cuts } from "./support/layout.ts";
import { keepAwake } from "./support/awake.ts";
import { arrived, loaded } from "./support/loaded.ts";

const ROOT = join(import.meta.dirname, "../..");
const APP = join(ROOT, "src/app/(app)");

// Tasks whose Allowed Paths still count as "owned, not built yet": T-131 and later (T-128 /pasien/impor is now built).
const FIRST_PENDING_TASK = 131;

// Unbuilt nav routes that no pending task owns (HYG-NAV-1/2/3 + T-128 closed 26 of the original 27).
// Keep in sync: the gate fails on any stale entry or unexplained unbuilt route.
export const ORPHANS: Record<string, string> = {};

// 19 §2 rows that are not menu entries: reached from a record, a sheet, an action or a device (nav.ts header comment, 19 §2).
const NOT_MENU: Record<string, string> = {
  "Layar Antrean (TV)": "paired display device (/layar-antrean/[token])",
  "Layar Kehadiran": "paired device with the code of the minute (/layar-kehadiran/[token])",
  "Reservasi Baru (halaman)": "reached from Kalender (quick action Buat Janji)",
  "Catat Berhalangan": "reached from Jadwal Dokter (Hari Ini, Semua Petugas), Papan and Janji Terdampak",
  "Profil Pasien (360°)": "record page /pasien/[id]",
  "Lembar Pemeriksaan": "record page /pemeriksaan/[visitId]",
  "Daftar Cadangan": "print page /daftar-cadangan (DR-3), a button on Antrean Dokter, Ruang Tindakan and Siapkan",
  "Foto & Bandingkan": "tab of the examination / patient profile",
  "Rencana Perawatan": "tab of the examination; projection in Pendampingan / Kasir",
  "Resep": "tab of the examination (UX-8 ▸ Resep)",
  "Ceklis Tindakan": "record page /ruang/[visitId]",
  "Konfirmasi Bahan (BHP)": "sheet inside the treatment checklist",
  // HYG-AUDIT-49: the menu row led to a 404; it returns with the page once the owner decides H vs S (t130/P1-INTEGRASI-DECISION-PACKET-20261120.md).
  "Email & Google Business": "not built: pending owner decision H vs S (UX-2 ▸ Integrasi)",
  "Paket & Saldo ▸ Perpanjang": "record page /kasir/paket-saldo/[patientId]/perpanjang/[packageId]",
  "Paket & Saldo ▸ Akan Berakhir": "button of Paket & Saldo for owner and manager (/kasir/paket-saldo/akan-berakhir)",
  "Paket & Saldo ▸ Kartu Sisa Paket": "print page /kasir/paket-saldo/[patientId]/kartu",
  "Paket & Saldo ▸ Cairkan Saldo": "record page /kasir/paket-saldo/[patientId]/cairkan",
  "Tagihan ▸ Batalkan Item": "record page /kasir/[invoiceId]/batalkan-item",
  "Pekerjaan yang Ditinggalkan": "record page /staf/[id]/pekerjaan, from Data Staf and the notice staff_left",
  "Koreksi Sesi Paket": "record page /kasir/paket-saldo/koreksi-sesi/[sessionId], and /permintaan/koreksi-sesi/[sessionId] for the treatment room",
  "Struk & Invoice": "after payment (/kasir/struk/[receiptId])",
  "Void & Koreksi": "action on an invoice",
  "Simulasi Pembayaran": "demo tenants only (/simulasi), not a menu entry",
  "Simulasi Paket (BC)": "segment of Pendampingan (UX-7 ▸ Diskusi Pilihan)",
  "Jadwal Staf": "'Lihat 2.3': same page as Jadwal Praktik",
  "Jadwalkan Rangkaian": "reached from a package, its bill, Belum Dijadwalkan or a plan (/jadwal/rangkaian)",
  "Tagihan Server": "under Saya, not in the menu (AU-people-settings-35)",
};
// 19 row label → nav id where the menu label is shorter than the catalogue row.
const ALIAS: Record<string, string> = {
  "Ringkasan BC (Pasienku)": "pasienku", "Ringkasan Klinis (UX-60)": "ringkasan-klinis", "Papan Klinik (live)": "papan-klinik",
  "Pendampingan (BC)": "pendampingan", "Ruang (daftar hari ini)": "ruang",
  "Pesan (Inbox WA)": "pesan", "Pembayaran (port)": "pembayaran",
};
// Nav pages not rows of 19 §2.1–§2.15 tables (stated in prose there).
const NAV_FROM_PROSE: Record<string, string> = {
  "kamus-kpi": "19 §2.13 prose: Kamus KPI is its own page (UX-59)",
  "balasan-cepat": "19 §2.0: a tab of Pesan for the roles with the inbox; Admin Pusat has it beside Templat WhatsApp",
  "laporan": "19 §2.0 and §2.13 prose: the list page of the reports",
};

// Nav page → the 07 capability that grants it. Every role on the page must have that capability (column not "–").
const CAPABILITY: Record<string, string | string[]> = {
  "jadwal-praktik": "Staff schedules", "kalender": "Booking & schedule", "daftar-reservasi": "Booking & schedule", "booking-online": "Booking & schedule",
  "daftar-tunggu": "Booking & schedule", "janji-terdampak": "Booking & schedule", "permintaan-kontrol": "Booking & schedule", "jadwal-dokter": "Booking & schedule", "daftar-pasien": "Patient identity", "pendaftaran": "Patient identity", "gabung-data": "Patient identity",
  "impor-pasien": "Patient identity", "antrean-dokter": "Examination, plan, sign", "pendampingan": "Intake / observasi kulit",
  // decide (doctor, delegated nurse) or propose from the room (therapist; PROPOSERS)
  "permintaan-klinis": ["Clinical requests decide", "Treatment checklist"],
  "ruang": "Treatment checklist",
  // B-07: rows the sweep lacked (keluhan is why H-01 passed). A page whose roles span two 07 rows lists both.
  "aturan-persetujuan": "Staff & invitations", // 0271: only the facility head, who verifies the clinical papers (the page refuses the rest)
  "pelimpahan": ["Treatment checklist", "Staff & invitations"], "kompetensi": "Staff & invitations", // 0231: doctor and nurse of the room; the facility head verifies the clinical papers
  "keluhan": "Complaint tasks", "telepon-pasien": "Complaint tasks", "insiden": "Incident report",
  "persetujuan-tindakan": ["Examination, plan, sign", "Treatment checklist"], // doctor, or the nurse of the visit's branch (DEC-065)
  "surat": ["Examination, plan, sign", "Late record correction approval"], // the doctor writes; facility head and records officer read (DEC-067)
  "kartu-alat": ["Treatment checklist", "Stock & purchasing", "Compliance register"], // 0367: the readers of the logbook
  "logbook": ["Treatment checklist", "Stock & purchasing", "Compliance register"], // room staff log cycles; the manager owns devices and waste; the facility head reads
  "piutang": "Cashier & receipts", "pembayaran": "Cashier & receipts", "check-in": "Booking & schedule", "hari-ini": "Booking & schedule",
  "antrean": "Booking & schedule", "lead": "WhatsApp inbox", "rekap-lead": "WhatsApp inbox", "tindak-lanjut": "WhatsApp inbox", "kampanye": "Templates & reminder rules",
  "whatsapp": ["WhatsApp inbox", "Templates & reminder rules"], // numbers per brand: Admin Pusat holds templates, not the inbox
  "balasan-cepat": "Templates & reminder rules",
  "mutasi": "Ledger, periods, exports", "mesin-pembayaran": ["Ledger, periods, exports", "Cashier & receipts"], "nomor-akun": "Ledger, periods, exports", "kewajiban": "Ledger, periods, exports",
  "rekonsiliasi": "Ledger, periods, exports", "pajak": "Ledger, periods, exports",
  "biaya-rutin": ["Ledger, periods, exports", "Stock & purchasing"], // 0372: the readers of expenses
  "biaya": ["Ledger, periods, exports", "Stock & purchasing"], // the manager records branch costs (19:182 "Finance, manager")
  "audit-internal": "Audit log, data requests", "privasi": "Audit log, data requests", "status-backup": "Tenant data export",
  "matriks-persetujuan": "Tenant/branch settings", "jam-operasional": "Tenant/branch settings", "ruang-alat": "Tenant/branch settings", "halaman-masuk": "Tenant/branch settings",
  "target-staf": "Staff schedules", "kehadiran": "Staff attendance", "rekap-kehadiran": "Staff attendance", "kehadiran-saya": "Staff attendance", // 0480
  "rekap-bayaran": "Staff pay sheet", "bayaran-saya": "Staff pay sheet", // 0500
  "kasir": "Cashier & receipts", "jual-cepat": "Cashier & receipts", "tagihan-terbuka": "Cashier & receipts", "dp-pasien": "Cashier & receipts", "laporan-gratis": "Ledger, periods, exports", "laba-cabang": "Ledger, periods, exports", "pasien-hilang": "WhatsApp inbox", "laporan-paket": "Cashier & receipts", "nilai-alat": "Ledger, periods, exports", "laporan-pemakaian": "Stock & purchasing", "paket-saldo": "Cashier & receipts",
  "tanya-komisi": "Commission rules & batches", "tutup-kasir": "Cashier & receipts", "rekap-harian": "Cashier & receipts", "master-layanan": "Catalog & branch prices", "angka-awal": "Catalog & branch prices", "templat-paket": "Catalog & branch prices", "daftar-harga": "Catalog & branch prices", "promo-berlaku": "Catalog & branch prices",
  "kode-promo": "Public site & promos", "program-member": "Public site & promos", "voucher-platform": "Public site & promos", "situs": "Public site & promos", "siapkan": "Prescribe / dispense", "serahkan": "Prescribe / dispense",
  "master-item": "Stock & purchasing", "kartu-stok": "Stock & purchasing", "batch": "Stock & purchasing", "pengembalian-bahan": "Stock & purchasing", "peringatan-stok": "Stock & purchasing", "akan-habis": "Stock & purchasing", "stok-lambat": "Stock & purchasing", "racik-persediaan": "Stock & purchasing", "permintaan-barang": "Stock & purchasing", "sampel": "Stock & purchasing", "nilai-stok": "Stock & purchasing", "sisa-bahan": "Treatment checklist", "stok-ruang": ["Stock & purchasing", "Treatment checklist"], "opname": "Stock & purchasing",
  "depot": "Stock & purchasing", "pemasok": "Stock & purchasing", "utang-pemasok": "Stock & purchasing", "po": "Stock & purchasing",
  "transfer": "Stock & purchasing", "retur": "Stock & purchasing", "pemusnahan": "Stock & purchasing", "data-staf": "Staff & invitations",
  "undangan": "Staff & invitations", "aturan-komisi": "Commission rules & batches", "rekap-komisi": "Commission rules & batches",
  "pesan": "WhatsApp inbox", "buku-besar": "Ledger, periods, exports", "tutup-bulan": "Ledger, periods, exports", "ekspor-keuangan": "Ledger, periods, exports",
  "tagihan-server": "Server-fee invoices", "log-audit": "Audit log, data requests", "pemeriksaan-akses": "Audit log, data requests", "permintaan-data": "Audit log, data requests",
  "ekspor-data": "Tenant data export", "kepatuhan": "Compliance register",
  "mutu-layanan": ["Compliance register", "Treatment checklist", "Stock & purchasing"], "rekap-dinas": ["Compliance register", "Treatment checklist", "Stock & purchasing", "Audit log, data requests"], // 0397: totals only; the manager keeps the logbook, the records officer answers data requests
  "cek-online": "Cek Kondisi Online: answers, photos", "permintaan-pasien": "Halaman Pasien: link and requests", "dokumen-cabang": "Compliance register", "hasil-perawatan": "Plan options & prices",
  "satusehat": "SATUSEHAT monitor", "akses-vendor": "Vendor access",
  "komisi-saya": "Own commission & target", "target-saya": "Own commission & target", "pengguna-akses": "Staff & invitations",
  "templat-wa": "Templates & reminder rules", "otomasi": "Templates & reminder rules",
};

// Roles nav.ts grants beyond the roles the 19 row names, each traced to 07 (CAPABILITY above checks it). A new extra fails the
// gate until it is reasoned here. Rows whose Roles cell uses a group word ("clinical", "every role", "same") are not compared
// here (Kalender, Master Layanan, Keluhan, Daftar Pasien); the 07 capability check below still covers every role on them.
const EXTRA_ROLES: Record<string, { roles: string[]; why: string }> = {
  "ringkasan-cabang": { roles: ["owner", "admin_pusat"], why: "19 §2.18 tab 'Cabang' for Owner and Admin Pusat (UX-37); 07 Dashboards ●" },
  "ringkasan-keuangan": { roles: ["owner"], why: "19 §2.12 'Finance, owner'; 19 §2.18 Owner tab Keuangan" },
  "antrean": { roles: ["owner", "admin_pusat", "manager"], why: "queue board for branch-level roles (T-048 decision)" },
  "antrean-dokter": { roles: ["facility_head"], why: "the page shows the facility head the branch's unsigned examinations (pemeriksaan/data.ts READERS)" },
  "jadwal-praktik": { roles: ["owner"], why: "07 Staff schedules: Owner ●" },
  "jam-operasional": { roles: ["owner", "manager"], why: "SET-2 changers admin_pusat, manager (registry); Owner full settings" },
  "ruang-alat": { roles: ["owner"], why: "07 Tenant/branch settings: Owner ●" },
  "permintaan-klinis": {
    roles: ["nurse", "therapist"],
    why: "19 'delegated clinician'; 07 Clinical requests decide: Nurse ◐ (delegated). Facility head is in the 19 row since HYG-AUDIT-22 (Tukar Sesi Paket)",
  },
  "persetujuan": { roles: ["pharmacist"], why: "catalog_materials_review approver (APPROVAL_TYPES, DEC-047)" },
  "satusehat": { roles: ["admin_pusat"], why: "07 SATUSEHAT monitor: Admin Pusat ◐" },
  // HYG-AUDIT-1 integration: rows widened to the roles the page's own guard already admits AND 07 gives a non-"–" cell for the
  // page's capability (C-17, D-16, E1-06); each was a reasoned ENTRY_ROLES entry (reached only by URL or a segment bar) before.
  "daftar-reservasi": { roles: ["owner", "admin_pusat", "manager", "bc", "doctor", "nurse", "therapist"], why: "C-17: 07 Booking & schedule Owner ◐, Admin Pusat ◐, Manager ●; guard CALENDAR_READERS; AU-front-15: a tab for all who read the calendar" },
  "booking-online": { roles: ["owner", "admin_pusat", "manager", "bc", "doctor", "nurse", "therapist"], why: "C-17: 07 Booking & schedule Owner ◐, Admin Pusat ◐, Manager ●; loader CALENDAR_READERS; AU-front-15: a tab for all who read the calendar" },
  "daftar-tunggu": { roles: ["owner", "admin_pusat", "manager"], why: "C-17: 07 Booking & schedule Owner ◐, Admin Pusat ◐, Manager ●; loader WAITLIST_READERS" },
  "logbook": {
    roles: ["doctor", "therapist", "owner", "admin_pusat", "auditor"],
    why: "D-16: 07 Treatment checklist Doctor ●, Therapist ● (log cycles); Stock & purchasing Owner ◐, Admin Pusat ◐, Auditor ◐ (read); guard READERS",
  },
  "kartu-alat": {
    roles: ["facility_head", "pharmacist", "owner", "admin_pusat", "auditor"],
    why: "19 'the other logbook readers read' (0367): the roles of the Logbook row, whose tab it is",
  },
  "jual-cepat": { roles: ["manager", "owner", "finance"], why: "E1-06: 07 Cashier & receipts Manager ●, Owner ◐, Finance ◐; guard COUNTER (was the Kasir segment bar only)" },
  "tagihan-terbuka": {
    roles: ["manager", "owner", "finance", "auditor"],
    why: "E1-06: 07 Cashier & receipts Manager ●, Owner ◐, Finance ◐, Auditor ◐ (read); loader kasir READERS (was the Kasir segment bar only)",
  },
  "paket-saldo": { roles: ["manager", "owner"], why: "E1-06 / UX-13 (17:204, owner and manager decide Batalkan Paket): 07 Cashier & receipts Manager ●, Owner ◐; guard READERS" },
  "piutang": { roles: ["manager", "auditor"], why: "E1-06 / B-04: 07 Cashier & receipts Manager ●, Auditor ◐ (read); guard READERS" },
  "tutup-kasir": { roles: ["owner", "finance", "auditor"], why: "E1-06 / B-04: 07 Cashier & receipts Owner ◐, Finance ◐, Auditor ◐ (read); guard READERS" },
  "lead": { roles: ["manager"], why: "C-17: 07 WhatsApp inbox Manager ●; guard LEAD_READERS" },
  "tindak-lanjut": { roles: ["manager"], why: "C-17: 07 WhatsApp inbox Manager ●; followup writer (FOLLOWUP_READERS, manager works its branch)" },
  "otomasi": { roles: ["owner"], why: "C-17: 07 Templates & reminder rules Owner ●; guard PAGE_ROLES" },
  "kampanye": { roles: ["owner", "admin_pusat"], why: "C-17: 07 Templates & reminder rules Owner ●, Admin Pusat ●; guard PAGE_ROLES" },
};

// B-07 (4): the reverse direction. Each entry is a page guard the structural sweep imports (its exported role set) and the
// nav page it backs; a guard role outside that page's menu row must be reasoned here, the mirror of EXTRA_ROLES: the page
// reached from a segment bar, a record, a drill-down or a home tile instead of the menu. An unreasoned role fails the gate
// (a page a role can only reach by typing its URL). Roles listed here for an OWNER question are tagged with its finding.
type Guard = { page: string; file: string; name: string; load: () => Promise<Record<string, unknown>> };
// A purchasing page asks canSee.
const purchasing = async (page: "pemasok" | "retur") => {
  const { canSee } = await import("../../src/app/(app)/pembelian/labels");
  return ROLES16.filter((r) => canSee(r, page));
};
const GUARDS: Guard[] = [
  { page: "keluhan", file: "keluhan/labels", name: "READERS", load: () => import("../../src/app/(app)/keluhan/labels") },
  { page: "telepon-pasien", file: "keluhan/telepon/labels", name: "CALLERS", load: () => import("../../src/app/(app)/keluhan/telepon/labels") },
  { page: "insiden", file: "keluhan/insiden/labels", name: "READERS", load: () => import("../../src/app/(app)/keluhan/insiden/labels") },
  { page: "logbook", file: "logbook/labels", name: "READERS", load: () => import("../../src/app/(app)/logbook/labels") },
  { page: "pelimpahan", file: "pelimpahan/labels", name: "READERS", load: () => import("../../src/app/(app)/pelimpahan/labels") },
  { page: "kompetensi", file: "staf/kompetensi/labels", name: "READERS", load: () => import("../../src/app/(app)/staf/kompetensi/labels") },
  { page: "permintaan-klinis", file: "permintaan/labels", name: "READERS", load: () => import("../../src/app/(app)/permintaan/labels") },
  { page: "kasir", file: "kasir/labels", name: "READERS", load: () => import("../../src/app/(app)/kasir/labels") },
  { page: "jual-cepat", file: "kasir/labels", name: "COUNTER", load: () => import("../../src/app/(app)/kasir/labels") },
  { page: "piutang", file: "piutang/data", name: "READERS", load: () => import("../../src/app/(app)/piutang/data") },
  { page: "paket-saldo", file: "kasir/paket-saldo/data", name: "READERS", load: () => import("../../src/app/(app)/kasir/paket-saldo/data") },
  { page: "tutup-kasir", file: "kasir/tutup/data", name: "READERS", load: () => import("../../src/app/(app)/kasir/tutup/data") },
  { page: "kartu-stok", file: "stok/labels", name: "READERS", load: () => import("../../src/app/(app)/stok/labels") },
  { page: "peringatan-stok", file: "stok/labels", name: "READERS", load: () => import("../../src/app/(app)/stok/labels") },
  { page: "nilai-stok", file: "stok/peringatan/data", name: "VALUE_READERS", load: () => import("../../src/app/(app)/stok/peringatan/data") },
  { page: "po", file: "pembelian/labels", name: "READERS", load: () => import("../../src/app/(app)/pembelian/labels") },
  { page: "pemasok", file: "pembelian/labels", name: "SUPPLIER_READERS", load: async () => ({ SUPPLIER_READERS: await purchasing("pemasok") }) },
  { page: "retur", file: "pembelian/labels", name: "RETURN_READERS", load: async () => ({ RETURN_READERS: await purchasing("retur") }) },
  { page: "rekap-komisi", file: "komisi/data", name: "BATCH_READERS", load: () => import("../../src/app/(app)/komisi/data") },
  { page: "pasien-hilang", file: "laporan/pasien-hilang/labels", name: "READERS", load: () => import("../../src/app/(app)/laporan/pasien-hilang/labels") },
  { page: "laporan-paket", file: "laporan/paket/data", name: "READERS", load: () => import("../../src/app/(app)/laporan/paket/data") },
  { page: "laba-cabang", file: "laporan/laba-cabang/data", name: "READERS", load: () => import("../../src/app/(app)/laporan/laba-cabang/data") },
  { page: "rekap-bayaran", file: "staf/bayaran/labels", name: "READERS", load: () => import("../../src/app/(app)/staf/bayaran/labels") },
  { page: "aturan-komisi", file: "komisi/data", name: "RULE_READERS", load: () => import("../../src/app/(app)/komisi/data") },
  { page: "lead", file: "lead/data", name: "LEAD_READERS", load: () => import("../../src/app/(app)/lead/data") },
  { page: "situs", file: "situs/data", name: "READERS", load: () => import("../../src/app/(app)/situs/data") },
  { page: "persetujuan-tindakan", file: "persetujuan-tindakan/data", name: "READERS", load: () => import("../../src/app/(app)/persetujuan-tindakan/data") },
  { page: "salinan-rm", file: "salinan-rekam-medis/labels", name: "READERS", load: () => import("../../src/app/(app)/salinan-rekam-medis/labels") },
  { page: "permintaan-data", file: "privasi/calon-pasien/labels", name: "OFFICERS", load: () => import("../../src/app/(app)/privasi/calon-pasien/labels") },
  { page: "surat", file: "templat/labels", name: "LETTER_READERS", load: () => import("../../src/app/(app)/templat/labels") },
  { page: "kampanye", file: "kampanye/data", name: "PAGE_ROLES", load: () => import("../../src/app/(app)/kampanye/data") },
  { page: "otomasi", file: "otomasi/data", name: "PAGE_ROLES", load: () => import("../../src/app/(app)/otomasi/data") },
  { page: "hari-ini", file: "hari-ini/data", name: "BOARD", load: () => import("../../src/app/(app)/hari-ini/data") },
  { page: "permintaan-kontrol", file: "jadwal/kontrol/labels", name: "READERS", load: () => import("../../src/app/(app)/jadwal/kontrol/labels") },
  { page: "promo-berlaku", file: "katalog/promo/data", name: "READERS", load: () => import("../../src/app/(app)/katalog/promo/data") },
  { page: "jadwal-dokter", file: "jadwal/dokter/schedule", name: "READERS", load: () => import("../../src/app/(app)/jadwal/dokter/schedule") },
  { page: "daftar-reservasi", file: "jadwal/daftar/data", name: "CALENDAR_READERS", load: () => import("../../src/app/(app)/jadwal/daftar/data") },
  { page: "pajak", file: "keuangan/pajak/data", name: "READERS", load: () => import("../../src/app/(app)/keuangan/pajak/data") },
  { page: "buku-besar", file: "keuangan/buku-besar/data", name: "READERS", load: () => import("../../src/app/(app)/keuangan/buku-besar/data") },
  { page: "rekonsiliasi", file: "keuangan/rekon/load", name: "READERS", load: () => import("../../src/app/(app)/keuangan/rekon/load") },
  { page: "kewajiban", file: "keuangan/kewajiban/data", name: "READERS", load: () => import("../../src/app/(app)/keuangan/kewajiban/data") },
  { page: "biaya", file: "keuangan/biaya/data", name: "READERS", load: () => import("../../src/app/(app)/keuangan/biaya/data") },
  { page: "biaya-rutin", file: "keuangan/biaya-rutin/data", name: "READERS", load: () => import("../../src/app/(app)/keuangan/biaya-rutin/data") },
  { page: "kas-kecil", file: "keuangan/kas-kecil/data", name: "READERS", load: () => import("../../src/app/(app)/keuangan/kas-kecil/data") },
  { page: "saldo-bank", file: "keuangan/rekon/bank/data", name: "READERS", load: () => import("../../src/app/(app)/keuangan/rekon/bank/data") },
  { page: "tutup-bulan", file: "keuangan/tutup-bulan/data", name: "READERS", load: () => import("../../src/app/(app)/keuangan/tutup-bulan/data") },
];
const SEG = "segment bar of the page's group";
// page → role → why the role reaches the page without its menu row. Owner questions: B-04 (cashier, stock, purchasing,
// finance, commission readers), C-17 (front-office / CRM guards), D-16 (clinical guards). Remove an entry when the menu
// row gains the role.
const ENTRY_ROLES: Record<string, Record<string, string>> = {
  // The auditor reads the register and reports nothing; it stays off the menu row until the owner decides (D-16).
  insiden: { auditor: "D-16: reader without an entry (OWNER)" },
  "permintaan-klinis": {
    bc: "D-16: proposes from Pendampingan (17:122)",
    records_officer: "D-16: reads requests without an entry (OWNER)",
  },
  "paket-saldo": { finance: SEG + " (Kasir)", auditor: "B-04: no entry (OWNER)" },
  "peringatan-stok": { finance: "linked from Nilai Stok" },
  "kartu-stok": {
    owner: "B-04: Stok segment bar from Master Item (no menu entry: OWNER, F1-15)", admin_pusat: SEG + " (Stok, from Master Item)",
    finance: "B-04: no entry (OWNER)", manager: SEG + " (Stok, from Hitung Stok)",
  },
  po: {
    owner: "B-04: no entry (OWNER)", admin_pusat: "B-04: no entry (OWNER)", finance: SEG + " (Pembelian, from Utang Pemasok)",
    auditor: "B-04: no entry (OWNER)",
  },
  pemasok: { owner: "B-04: no entry (OWNER)", admin_pusat: "B-04: no entry (OWNER)", auditor: "B-04: no entry (OWNER)", manager: SEG + " (Pembelian, from PO)" },
  retur: { owner: "B-04: no entry (OWNER)", admin_pusat: "B-04: no entry (OWNER)", auditor: "B-04: no entry (OWNER)", manager: SEG + " (Pembelian, from PO)" },
  "rekap-komisi": { auditor: "B-04: no entry (OWNER)" },
  "aturan-komisi": { auditor: "B-04: no entry (OWNER)" },
  "rekap-bayaran": { auditor: "B-04: no entry (OWNER), as Rekap Komisi" },
  // lead auditor, kampanye auditor: 07 WhatsApp inbox gives the auditor "–" and Templates & reminder rules the auditor "–".
  lead: { auditor: "C-17: no entry (OWNER)" },
  kampanye: { auditor: "C-17: no entry (OWNER)" },
  "permintaan-data": { admin_pusat: "only with the data-protection duty (privacy_actor); opens it from the task in the notifications" },
  "hari-ini": { owner: "C-17: Ringkasan Shift drill-down", admin_pusat: "C-17: Ringkasan Shift drill-down" },
  pajak: { owner: "B-04: no entry (OWNER)", auditor: "B-04: no entry (OWNER)" },
  rekonsiliasi: { owner: "B-04: no entry (OWNER)", auditor: "B-04: no entry (OWNER)" },
  kewajiban: { auditor: "B-04: no entry (OWNER)" },
};

// The 16 tenant roles in 07 column order.
const ROLES16 = ["owner", "admin_pusat", "manager", "facility_head", "records_officer", "fo_cashier", "central_cs", "bc", "doctor", "nurse",
  "therapist", "pharmacist", "finance", "marketing", "purchasing", "auditor"] as const;

// Role words in a 19 "Roles" cell. Group words ("Clinical", "Every role …") name no single role and are not parsed.
const ROLE_WORDS: [RegExp, string][] = [
  [/\bowner\b/i, "owner"], [/admin pusat/i, "admin_pusat"], [/\bmanager\b/i, "manager"], [/facility head|\bPJ\b/i, "facility_head"],
  [/records officer/i, "records_officer"], [/\bFO\b/, "fo_cashier"], [/\bCS\b|central cs/i, "central_cs"], [/\bBC\b/, "bc"], [/\bdoctor\b/i, "doctor"],
  [/\bnurse\b/i, "nurse"], [/\btherapist\b/i, "therapist"], [/pharmacist/i, "pharmacist"], [/\bfinance\b/i, "finance"], [/\bmarketing\b/i, "marketing"],
  [/\bpurchasing\b/i, "purchasing"], [/\bauditor\b/i, "auditor"],
];
export const rolesIn = (cell: string) => new Set(ROLE_WORDS.filter(([re]) => re.test(cell)).map(([, r]) => r));

type CatalogRow = { page: string; roles: string; section: string };
export function catalogRows(doc: string): CatalogRow[] {
  const out: CatalogRow[] = [];
  const body = doc.slice(doc.indexOf("### 2.1 Ringkasan"), doc.indexOf("### 2.16"));
  for (const part of body.split(/^### /m).filter(Boolean)) {
    const section = part.split("\n")[0].trim();
    for (const m of part.matchAll(/^\| ([^|]+?) \| [^|]*\| ([^|]+?) \| [^|]+ \| [^|]*\|$/gm)) if (m[1].trim() !== "Page") out.push({ page: m[1].trim(), roles: m[2].trim(), section });
  }
  return out;
}
export function matrix07(doc: string): Record<string, Record<string, string>> {
  const t = doc.slice(doc.indexOf("| Capability |"), doc.indexOf("Vendor (Level 1) is not"));
  const out: Record<string, Record<string, string>> = {};
  for (const line of t.split("\n").slice(2)) {
    const c = line.split("|").slice(1, -1).map((x) => x.trim());
    if (c.length === ROLES16.length + 1) out[c[0].split(" (")[0]] = Object.fromEntries(ROLES16.map((r, i) => [r, c[i + 1]]));
  }
  return out;
}

type Owner = { task: string; n: number; path: string };
export function pendingOwners(tasks: string): Owner[] {
  const out: Owner[] = [];
  let cur = "";
  for (const line of tasks.split("\n")) {
    const m = /^#### (T-(\d+))/.exec(line);
    if (m) cur = m[1];
    if (cur && line.includes("**Allowed Paths:**")) {
      for (const a of line.matchAll(/`src\/app\/\(app\)\/([^`*]+?)\/?\*\*`/g)) {
        const n = Number(cur.slice(2));
        if (n >= FIRST_PENDING_TASK) out.push({ task: cur, n, path: a[1] });
      }
    }
  }
  return out;
}
// A nav href is built when its page.tsx exists, following [grup] for the Pengaturan groups.
export function isBuilt(href: string, groupSlugs: readonly string[]): boolean {
  let dir = APP;
  for (const seg of href.split("?")[0].split("/").filter(Boolean)) {
    if (existsSync(join(dir, seg))) { dir = join(dir, seg); continue; }
    if (existsSync(join(dir, "[grup]")) && groupSlugs.includes(seg)) { dir = join(dir, "[grup]"); continue; }
    return false;
  }
  return existsSync(join(dir, "page.tsx"));
}
export function ownerOf(href: string, owners: Owner[]): Owner | undefined {
  const seg = href.split("?")[0].replace(/^\//, "");
  return owners.filter((o) => seg === o.path || seg.startsWith(`${o.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
}

if (process.env.RUN_UI_SWEEP === "1" && !process.env.VITEST) {
  await browserSweep();
} else {
  await structural();
}

async function structural() {
  const { describe, expect, it } = await import("vitest");
  const nav = await import("../../src/components/shell/nav");
  const { GROUPS } = await import("../../src/modules/settings/registry");
  const doc19 = readFileSync(join(ROOT, "tests/contracts/19-navigation-catalogue.md"), "utf8");
  const m07 = matrix07(readFileSync(join(ROOT, "tests/contracts/07-role-matrix.md"), "utf8"));
  const rows = catalogRows(doc19);
  // Pengaturan and the settings group pages are §2.17, not rows of §2.1–§2.15.
  const setting = (p: { href: string }) => p.href === "/pengaturan" || GROUPS.some((g) => p.href === `/pengaturan/${g.slug}`);
  const menuPages = nav.NAV.flatMap((g) => g.pages).filter((p) => !setting(p));
  const allPages = [...nav.NAV.flatMap((g) => g.pages), ...nav.SAYA];
  const byLabel = new Map(menuPages.map((p) => [p.label, p]));
  const byId = new Map(allPages.map((p) => [p.id, p]));
  const navFor = (r: CatalogRow) => (ALIAS[r.page] ? byId.get(ALIAS[r.page]) : byLabel.get(r.page));
  const slugs = GROUPS.map((g) => g.slug as string);
  // "...; by address only: doctor": the role may open the page and has no menu row for it.
  const [BY_ADDRESS, inMenu] = ["; by address only:", (cell: string) => cell.split("; by address only:")[0]];

  describe("19 §2 ↔ nav.ts (every catalogue page has its menu entry, and back)", () => {
    it("the catalogue parses: 19 §2.1–§2.15 hold the expected rows", () => {
      expect(rows.length).toBeGreaterThan(100);
      expect(new Set(rows.map((r) => r.section.split(" ")[0])).size).toBe(15);
    });
    it("every 19 §2.1–§2.15 row is a nav page, or a record-reached page with a reason", () => {
      const missing = rows.filter((r) => !navFor(r) && !NOT_MENU[r.page]).map((r) => `${r.section}: ${r.page}`);
      expect(missing).toEqual([]);
      const stale = Object.keys(NOT_MENU).filter((p) => !rows.some((r) => r.page === p));
      expect(stale, "NOT_MENU entries no longer in 19").toEqual([]);
    });
    it("every nav menu page (outside Pengaturan) is a 19 row or named in 19 prose", () => {
      const listed = new Set(rows.map((r) => navFor(r)?.id).filter(Boolean));
      expect(menuPages.filter((p) => !listed.has(p.id) && !NAV_FROM_PROSE[p.id]).map((p) => p.id)).toEqual([]);
    });
    it("§2.17 Pengaturan: one page per settings group, same order and labels, href /pengaturan/<slug>", () => {
      const [index, ...p] = nav.NAV.flatMap((g) => g.pages).filter(setting);
      expect(index.href).toBe("/pengaturan");
      expect(p.map((x) => x.href)).toEqual(GROUPS.map((g) => `/pengaturan/${g.slug}`));
      expect(p.map((x) => x.label)).toEqual(GROUPS.map((g) => g.label));
    });
    // B-07 (3) / H-02 / B-01 / B-02: the menu row of a settings group lists exactly the roles the page admits (its gate is the
    // registry: a role that changes or drafts a row of the group). A role in the menu but not the registry meets a refusal;
    // a role in the registry but not the menu cannot find a page it may change.
    it("§2.17 Pengaturan: for every role and group, the menu holds /pengaturan/<slug> ⇔ the page gate (groupsFor) admits it", async () => {
      const { vi } = await import("vitest");
      vi.doMock("server-only", () => ({}));
      const { groupsFor } = await import("../../src/app/(app)/pengaturan/data");
      const diff: string[] = [];
      for (const role of ROLES16) {
        const menu = new Set(nav.menuFor(role).flatMap((g) => g.pages).map((p) => p.href));
        const gate = new Set(groupsFor(role).map((g) => `/pengaturan/${g.slug}`));
        for (const g of GROUPS) {
          const href = `/pengaturan/${g.slug}`;
          if (menu.has(href) !== gate.has(href)) diff.push(`${role} ${g.slug}: menu ${menu.has(href)}, page ${gate.has(href)}`);
        }
      }
      expect(diff).toEqual([]);
    });
  });

  describe("guards ↔ menu, both directions (B-07: H-01, H-02, B-01..B-04, C-17, D-16)", async () => {
    const { vi } = await import("vitest");
    vi.doMock("server-only", () => ({}));
    const guards = await Promise.all(
      GUARDS.map(async (g) => ({ ...g, roles: new Set((await g.load())[g.name] as Iterable<string>) })),
    );
    it("every guard module exports its role set and backs a nav page", () => {
      for (const g of guards) {
        expect(g.roles.size, `${g.file} ${g.name}`).toBeGreaterThan(0);
        expect(byId.get(g.page), g.page).toBeDefined();
      }
    });
    it("no menu role meets a refusal: every role on a guarded nav page passes its guard (H-01: therapist and Keluhan)", () => {
      const refused = guards.flatMap((g) => byId.get(g.page)!.roles.filter((r) => !g.roles.has(r)).map((r) => `${g.page} → ${r} (${g.file} ${g.name})`));
      expect(refused).toEqual([]);
    });
    it("every guard role outside the menu row is reasoned in ENTRY_ROLES (no page reachable only by URL), and no entry is stale", () => {
      const unreasoned: string[] = [];
      const stale: string[] = [];
      for (const g of guards) {
        const menu = new Set<string>(byId.get(g.page)!.roles);
        const entry = ENTRY_ROLES[g.page] ?? {};
        for (const r of g.roles) if (!menu.has(r) && !entry[r]) unreasoned.push(`${g.page} → ${r}`);
        for (const r of Object.keys(entry)) if (menu.has(r) || !g.roles.has(r)) stale.push(`${g.page} → ${r}`);
      }
      expect(unreasoned).toEqual([]);
      expect(stale).toEqual([]);
      expect(Object.keys(ENTRY_ROLES).filter((p) => !guards.some((g) => g.page === p))).toEqual([]);
    });
  });

  describe("role filtering (PR-86: pages a role cannot use are absent, never disabled)", () => {
    it("Scenario PR-86 role-filtered menu: a pharmacist sees the pharmacy pages, not Keuangan or Aturan Komisi", () => {
      const groups = nav.menuFor("pharmacist");
      expect(groups.find((g) => g.id === "apotek")!.pages.map((p) => p.label)).toEqual(expect.arrayContaining(["Siapkan", "Serahkan", "Kartu Stok"]));
      expect(groups.some((g) => g.id === "keuangan")).toBe(false);
      expect(groups.flatMap((g) => g.pages).some((p) => p.id === "aturan-komisi")).toBe(false);
    });
    for (const role of ROLES16) {
      it(`${role}: the menu holds exactly the pages that list the role; empty groups are absent; no disabled flag exists`, () => {
        const menu = nav.menuFor(role);
        const want = nav.NAV.flatMap((g) => g.pages).filter((p) => p.roles.includes(role)).map((p) => p.id);
        expect(menu.flatMap((g) => g.pages).map((p) => p.id)).toEqual(want);
        for (const g of menu) expect(g.pages.length).toBeGreaterThan(0);
        // `match` (optional) only names other locations of the same page (B-10) and `parent` its place in the sidebar; there is no disabled flag.
        for (const p of [...menu.flatMap((g) => g.pages), ...nav.sayaFor(role)]) expect(Object.keys(p).filter((k) => k !== "match" && k !== "parent").sort()).toEqual(["href", "id", "label", "roles"]);
        const absent = nav.NAV.flatMap((g) => g.pages).filter((p) => !p.roles.includes(role));
        for (const p of absent) expect(menu.flatMap((g) => g.pages).some((x) => x.id === p.id), `${role} must not see ${p.id}`).toBe(false);
      });
    }
    it("every role a 19 row names is on the nav page", () => {
      const lacking = rows.flatMap((r) => {
        const p = navFor(r);
        return p ? [...rolesIn(inMenu(r.roles))].filter((x) => !p.roles.includes(x as never)).map((x) => `${p.id}: ${x}`) : [];
      });
      expect(lacking).toEqual([]);
    });
    it("a role 19 names \"by address only\" has no menu row", () => {
      const told = rows.filter((r) => r.roles.includes(BY_ADDRESS)).map((r) => ({ id: navFor(r)!.id, roles: [...rolesIn(r.roles.split(BY_ADDRESS)[1])] }));
      expect(told).toEqual([{ id: "antrean-dokter", roles: ["records_officer"] }, { id: "cek-online", roles: ["records_officer"] }, { id: "satusehat", roles: ["doctor"] }]);
      for (const t of told) for (const x of t.roles) expect(byId.get(t.id)!.roles, `${t.id} ${x}`).not.toContain(x);
    });
    it("roles beyond the 19 row are exactly the reasoned EXTRA_ROLES", () => {
      const extra: Record<string, string[]> = {};
      for (const r of rows) {
        const p = navFor(r);
        // 19 names most extras itself since 25 Dec ("…; also in the menu: owner"). They stay extras with a reason here, and 19 must name the same ones.
        const [main, also] = inMenu(r.roles).split("; also in the menu:");
        const named = rolesIn(main);
        if (!p || named.size === 0 || /every role|clinical|same/i.test(r.roles)) continue;
        const x = p.roles.filter((role) => !named.has(role));
        if (x.length) extra[p.id] = [...x];
        if (also) expect([...rolesIn(also)].sort(), `19 "also in the menu" of ${r.page}`).toEqual([...x].sort());
      }
      expect(extra).toEqual(Object.fromEntries(Object.entries(EXTRA_ROLES).map(([k, v]) => [k, v.roles])));
    });
    it("every nav role holds the 07 capability behind the page (column not '–')", () => {
      expect(Object.keys(m07)).toContain("Own commission & target");
      const bad: string[] = [];
      for (const [id, c] of Object.entries(CAPABILITY)) {
        const caps = Array.isArray(c) ? c : [c];
        const p = byId.get(id);
        expect(p, id).toBeDefined();
        for (const cap of caps) expect(m07[cap], cap).toBeDefined();
        for (const role of p!.roles) if (caps.every((cap) => m07[cap][role] === "–")) bad.push(`${id} → ${role} (07 "${caps.join(" / ")}" is –)`);
      }
      expect(bad).toEqual([]);
    });
    it("Komisi Saya and Target Saya follow the 07 'Own commission & target' column exactly", () => {
      const own = ROLES16.filter((r) => m07["Own commission & target"][r] !== "–");
      expect([...byId.get("komisi-saya")!.roles].sort()).toEqual([...own].sort());
      expect([...byId.get("target-saya")!.roles].sort()).toEqual([...own].sort());
    });
    it("finance pages never reach clinical roles; clinical queues never reach finance (07)", () => {
      const clinical = ["doctor", "nurse", "therapist", "pharmacist"] as const;
      for (const p of nav.NAV.find((g) => g.id === "keuangan")!.pages) for (const c of clinical) expect(p.roles.includes(c), `${p.id}/${c}`).toBe(false);
      for (const id of ["antrean-dokter", "pendampingan", "ruang", "siapkan", "serahkan"]) expect(byId.get(id)!.roles.includes("finance")).toBe(false);
    });
  });

  describe("tab bar and landing (19 §2.18)", () => {
    const table = doc19.slice(doc19.indexOf("### 2.18"), doc19.indexOf("## 3."));
    const landing19 = new Map([...table.matchAll(/^\| ([^|]+?) \| [^|]+ \| ([^|]+?) \|$/gm)].map((m) => [m[1].trim(), m[2].trim()]));
    const ROW: Record<string, string> = {
      owner: "Owner", admin_pusat: "Admin Pusat", manager: "Manager", facility_head: "Facility head", records_officer: "Records officer",
      fo_cashier: "FO/cashier", central_cs: "Central CS", bc: "BC", doctor: "Doctor", nurse: "Nurse", therapist: "Therapist",
      pharmacist: "Pharmacist", finance: "Finance", marketing: "Marketing", purchasing: "Purchasing", auditor: "Internal auditor",
    };
    for (const role of ROLES16) {
      it(`${role}: ≤ 5 bottom items at 390 (4 tabs + Menu); tabs and landing are pages the role may open; landing is 19's`, () => {
        const tabs = nav.tabsFor(role);
        expect(tabs.length + 1).toBeLessThanOrEqual(5);
        const reachable = new Set([...nav.menuFor(role).flatMap((g) => g.pages), ...nav.sayaFor(role)].map((p) => p.id));
        for (const t of tabs) expect(reachable.has(t.id), `${role} tab ${t.id}`).toBe(true);
        const land = nav.landingFor(role);
        expect(reachable.has(land.id)).toBe(true);
        const want = landing19.get(ROW[role])!;
        expect(want, `19 §2.18 row ${ROW[role]}`).toBeDefined();
        const wantId = ALIAS[want] ?? [...byLabel.values()].find((p) => p.label === want)?.id ?? rows.map(navFor).find((p) => p?.label === want)?.id;
        // "Ringkasan BC (Pasienku)" style rows: compare by alias or label prefix.
        expect(land.id === wantId || want.startsWith(land.label) || land.label.startsWith(want.split(" (")[0]), `${role}: nav ${land.label} vs 19 ${want}`).toBe(true);
      });
    }
    // B-10 / UI-11: a tab whose route redirects or opens a segment stays the current page where it lands.
    const LANDS: Record<string, string> = {
      "tindak-lanjut": "/lead?segmen=tindak-lanjut", undangan: "/staf?segmen=undangan",
    };
    const ROUTED: Partial<Record<(typeof ROLES16)[number], Record<string, string>>> = {
      owner: { "ringkasan-cabang": "/ringkasan/owner/cabang" }, admin_pusat: { "ringkasan-cabang": "/pengaturan/cabang" },
    };
    it("tapping each phone tab of every role leaves that tab current where the route lands (B-10)", () => {
      const off: string[] = [];
      for (const role of ROLES16) {
        const pages = [...nav.menuFor(role).flatMap((g) => g.pages), ...nav.sayaFor(role)];
        for (const t of nav.tabsFor(role)) {
          const [path, q] = (ROUTED[role]?.[t.id] ?? LANDS[t.id] ?? t.href).split("?");
          const got = nav.currentPageId(path, pages, new URLSearchParams(q ?? ""));
          if (got !== t.id) off.push(`${role} ${t.id} at ${path}${q ? `?${q}` : ""}: current ${got}`);
        }
      }
      expect(off).toEqual([]);
      // The segment is the current page only when the location carries it.
      const cs = [...nav.menuFor("central_cs").flatMap((g) => g.pages), ...nav.sayaFor("central_cs")];
      expect(nav.currentPageId("/lead", cs, new URLSearchParams())).toBe("lead");
      expect(nav.currentPageId("/lead", cs, new URLSearchParams("segmen=tindak-lanjut"))).toBe("tindak-lanjut");
    });
    it("the redirect targets above are the ones the routes use", async () => {
      expect(readFileSync(join(APP, "lead/tindak-lanjut/target.ts"), "utf8")).toContain(`"${LANDS["tindak-lanjut"]}"`);
      const load = readFileSync(join(APP, "ringkasan/cabang/load.ts"), "utf8");
      for (const [role, to] of Object.entries(ROUTED)) expect(load).toContain(`${role}: "${to!["ringkasan-cabang"]}"`);
    });
  });

  describe("route audit: built / owned by a pending task / orphan (base 5cfa0f52)", () => {
    const owners = pendingOwners(readFileSync(join(ROOT, "TASKS.md"), "utf8"));
    const hrefs = [...new Set(allPages.map((p) => p.href.split("?")[0]))];
    const unbuilt = hrefs.filter((h) => !isBuilt(h, slugs));
    it("every unbuilt nav route is owned by a pending task or listed in ORPHANS", () => {
      const unexplained = unbuilt.filter((h) => !ownerOf(h, owners) && !ORPHANS[h]);
      expect(unexplained).toEqual([]);
    });
    it("ORPHANS holds no stale entry (built, owned, or not in nav)", () => {
      const stale = Object.keys(ORPHANS).filter((h) => !hrefs.includes(h) || isBuilt(h, slugs) || ownerOf(h, owners));
      expect(stale).toEqual([]);
    });
    it("every route segment is reserved on the booking host (a tenant slug can never shadow a clinic page)", async () => {
      const { RESERVED_SEGMENTS } = await import("../../src/lib/hosts");
      for (const h of hrefs) expect(RESERVED_SEGMENTS.has(h.split("/")[1]), h).toBe(true);
    });
    it("audit table (printed for MISSING-ROUTES-AUDIT.md)", () => {
      const table = unbuilt.map((h) => `${h}\t${ownerOf(h, owners)?.task ?? "ORPHAN"}\t${allPages.filter((p) => p.href.split("?")[0] === h).map((p) => p.id).join(",")}`);
      if (process.env.NAV_SWEEP_PRINT) console.log(table.join("\n"));
      expect(table.length).toBe(unbuilt.length);
      expect(hrefs.length - unbuilt.length).toBeGreaterThan(0);
    });
  });

  describe("browser sweep (RUN_UI_SWEEP=1, 16 roles at 390 and 1440)", () => {
    it.skipIf(process.env.RUN_UI_SWEEP !== "1")(
      "every role at 390 and 1440: built menu pages render inside shell, foreign pages absent from menu & refused directly, <= 5 bottom tabs at 390",
      async () => {
        await browserSweep();
      },
      600_000,
    );
  });
}

// ── browser sweep ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Needs a running server (BASE_URL) and one Playwright storage state per role in SWEEP_STATES (<role>.json, signed in with TOTP
// done, synthetic tenant). Writes report.json + screenshots to SWEEP_OUT (or argv[2]); throws/exits 1 on any failure.
async function browserSweep() {
  const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? `${process.env.PLAYWRIGHT_CORE}/index.mjs` : "playwright-core");
  const nav = await import("../../src/components/shell/nav");
  const { GROUPS } = await import("../../src/modules/settings/registry");
  const slugs = GROUPS.map((g) => g.slug as string);
  const BASE = process.env.SWEEP_BASE_URL ?? (process.env.BASE_URL?.startsWith("http") ? process.env.BASE_URL : "http://localhost:3911");
  const STATES = process.env.SWEEP_STATES ?? "";
  const OUT = process.env.SWEEP_OUT ?? process.argv[2] ?? "/tmp/t130-sweep";
  mkdirSync(OUT, { recursive: true });
  // Run fo_cashier first so its DEC-010 120 s server-side idle lock never expires while earlier roles run.
  const roles = ROLES16.filter((r) => existsSync(join(STATES, `${r}.json`))).sort((a, b) =>
    a === "fo_cashier" ? -1 : b === "fo_cashier" ? 1 : 0,
  );
  const report: { role: string; width: number; href: string; ok: boolean; note: string }[] = [];
  // HYG-AUDIT-73: console errors on any swept page fail the run (the judge reads report.console); expected 401/403/404 answers
  // (the foreign-page check, shell prefetches) are not errors of the page.
  const consoleErrors: string[] = [];
  const browser = await chromium.launch();
  try {
    for (const [at, role] of roles.entries()) {
      await keepAwake(BASE, STATES, roles.slice(at + 1));
      for (const width of [390, 1440]) {
        const ctx = await browser.newContext({ storageState: join(STATES, `${role}.json`), viewport: { width, height: 900 } });
        const page = await ctx.newPage();
        page.on("console", (m: { type(): string; text(): string }) => {
          if (m.type() === "error" && !/status of 40[134]\b|caret-color|net::ERR_NETWORK_CHANGED/.test(m.text())) consoleErrors.push(`${role} ${width} ${page.url().replace(BASE, "")}: ${m.text().slice(0, 160)}`);
        });
        page.on("pageerror", (e: Error) => consoleErrors.push(`${role} ${width} ${page.url().replace(BASE, "")}: pageerror: ${e.message.slice(0, 160)}`));
        const allowed = [...nav.menuFor(role).flatMap((g) => g.pages), ...nav.sayaFor(role)];
        const seenHref = new Set<string>();
        for (const p of allowed) {
          const baseHref = p.href.split("?")[0];
          if (seenHref.has(p.href)) continue;
          seenHref.add(p.href);
          if (ORPHANS[baseHref] && !isBuilt(baseHref, slugs)) {
            report.push({ role, width, href: p.href, ok: true, note: "tracked_orphan_unbuilt" });
            continue;
          }
          const res = await page.goto(`${BASE}${p.href}`, { waitUntil: "load" });
          // A role-routed page (e.g. owner on /ringkasan/cabang) redirects on the client after the layout streamed: let the URL
          // settle before reading <main>, so the sweep never reads the loading skeleton mid-redirect.
          const done = await arrived(page); // a page that never leaves its loading state fails, not "has a title"
          const status = res?.status() ?? 0;
          const body = await page.locator("main:visible").first().innerText().catch(() => "");
          const out = new URL(page.url()).pathname === "/masuk"; // the session has ended: the sign-in page is no page of the menu
          const ok = done && !out && status > 0 && status < 400 && body.trim().length > 0 && !/tidak ditemukan|404\b|this page could not be found/i.test(body);
          report.push({ role, width, href: p.href, ok, note: `status ${status}${done ? "" : ", still loading"}${out ? ", signed out" : ""}` });
          if (!ok) await page.screenshot({ path: join(OUT, `${role}-${width}-${p.id}.png`) });
          // The iPad on its side and the small laptop: no table wider than its box, no word or amount over two lines.
          if (ok && width === 1440) {
            await page.setViewportSize({ width: 1180, height: 900 });
            await page.waitForTimeout(150);
            const cut = await cuts(page);
            report.push({ role, width: 1180, href: p.href, ok: cut.length === 0, note: cut.join(" | ") || "nothing cut" });
            if (cut.length > 0) await page.screenshot({ path: join(OUT, `${role}-1180-${p.id}.png`) });
            await page.setViewportSize({ width, height: 900 });
          }
        }
        // Absent, never disabled: the menu shows no page outside the role's set.
        const landing = nav.landingFor(role);
        await page.goto(`${BASE}${landing.href}`, { waitUntil: "load" });
        await page.locator("main:visible h1, main:visible h2").first().waitFor({ timeout: 10_000 }).catch(() => {}); await loaded(page).catch(() => {});
        const menuContainer = width < 700
          ? await (async () => { await page.getByRole("button", { name: "Menu", exact: true }).click(); return page.getByRole("dialog", { name: "Menu" }); })()
          : page.getByRole("navigation", { name: "Menu utama" });
        // The sidebar opens only the current group (UX4D-03): open the rest, so the check sees every link of the menu.
        if (width >= 700) {
          const closed = menuContainer.locator('section > button[aria-expanded="false"]');
          for (let left = await closed.count(); left > 0; left--) await closed.first().click();
        }
        const menuHrefs = new Set<string>(
          await menuContainer.locator("a[href]").evaluateAll((els: Element[]) => els.map((el: Element) => el.getAttribute("href") ?? "")),
        );
        const allowedHrefs = new Set(allowed.map((a) => a.href));
        const leaked = nav.NAV.flatMap((g) => g.pages).filter((p) => !p.roles.includes(role) && !allowedHrefs.has(p.href) && menuHrefs.has(p.href));
        report.push({ role, width, href: "(menu)", ok: menuHrefs.size > 0 && leaked.length === 0, note: leaked.map((p) => p.id).join(",") || (menuHrefs.size ? "no foreign page" : "empty menu") });
        if (width < 700) {
          const tabs = await page.getByRole("navigation", { name: "Tab" }).getByRole("link").count();
          report.push({ role, width, href: "(tabs)", ok: tabs + 1 <= 5, note: `${tabs} tabs + Menu` });
        }
        // Direct navigation to a foreign page outside this role's menu must not render foreign operational data.
        const foreign = nav.NAV.flatMap((g) => g.pages).find(
          (p) => !p.roles.includes(role) && !ORPHANS[p.href.split("?")[0]] && isBuilt(p.href.split("?")[0], slugs),
        );
        if (foreign) {
          const fRes = await page.goto(`${BASE}${foreign.href}`, { waitUntil: "load" });
          await page.locator("main:visible h1, main:visible h2, main:visible p").first().waitFor({ timeout: 10_000 }).catch(() => {}); await loaded(page).catch(() => {});
          const fStatus = fRes?.status() ?? 0;
          const fBody = await page.locator("main:visible").first().innerText().catch(() => "");
          const refused = fStatus === 403 || fStatus === 404 || /tidak memiliki akses|akses ditolak|hanya untuk|tidak diizinkan|izin|bukan peran/i.test(fBody);
          report.push({ role, width, href: `(foreign:${foreign.href})`, ok: refused, note: `status ${fStatus}` });
          if (!refused) await page.screenshot({ path: join(OUT, `${role}-${width}-foreign-${foreign.id}.png`) });
        }
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(OUT, "report.json"), JSON.stringify({ roles, missingStates: ROLES16.filter((r) => !roles.includes(r)), report, console: consoleErrors }, null, 2));
  const failed = report.filter((r) => !r.ok);
  // W20 round 4: the runner's judge reads report.json in the run folder (argv[2]); the sweep's own report sits in SWEEP_OUT
  // (<run>/sweep under scripts/ui-run.sh), so the run always ended "NO report.json" (rc 1) even with every check passing.
  const runDir = process.argv[2];
  if (runDir && join(runDir) !== join(OUT)) {
    writeFileSync(join(runDir, "report.json"), JSON.stringify({ layout: {}, console: consoleErrors, flow: [
      [`nav-sweep: ${report.length - failed.length}/${report.length} checks ok`, failed.length === 0],
      [`states for ${roles.length}/16 roles`, roles.length === ROLES16.length],
      ...failed.slice(0, 20).map((f) => [`${f.role} ${f.width} ${f.href}: ${f.note}`, false]),
    ] }, null, 2));
  }
  console.log(`nav-sweep: ${report.length - failed.length}/${report.length} ok; states for ${roles.length}/16 roles; report ${OUT}/report.json`);
  if (failed.length || roles.length < ROLES16.length) {
    throw new Error(`nav-sweep failed: ${failed.length} failed checks, ${roles.length}/16 roles (${JSON.stringify(failed.slice(0, 10))})`);
  }
}

