// HYG-DEMO-1 resettable synthetic staging demo seed (DEC-034, MIG-2).
// Writes ONLY through the application's own domain writers, vendor provisioning/onboarding/
// go-live writers, RLS contexts, Better Auth account/TOTP flows (with production rate limiting
// enabled), and the real ledger outbox posting consumer — zero direct INSERTs into domain
// tables — so sub-ledgers, General Ledger, stock, commission, and KPIs reconcile cleanly.
// The clinics' set-up is here; eight weeks of life, the desk and today are in life.ts, desk.ts and today.ts, written by the
// same commands on an earlier clock (clock.ts, which needs a superuser as DATABASE_URL).
// Safety invariants:
// - Fails closed unless DEPLOY_ENV === "staging", platform_environment === "staging",
//   residency_attestations exists with zero production rows, and database is empty.
// - Holds a live READ COMMITTED fence transaction (`SEED_LOCK_KEY` + per-run random probe
//   lock + SHARE locks on platform_environment & residency_attestations) for the entire run,
//   blocking concurrent production transitions and forcing resets to wait for seed to quiesce.
// - Wraps ALL four connection pools (`owner`, `app`, `auth`, `vendor`) with per-physical-
//   connection verification + fence-liveness checks before any SQL executes, aborting
//   immediately on replacement-connection drift or fence loss.
// - Verifies ledger posting completeness from ledger-eligible `domain_events` LEFT JOIN
//   `event_receipts` BEFORE writing 0600 out-of-repo credentials.
import { createHash, createHmac, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import pg from "pg";
import { ROLES, TOTP_ROLES, type Role } from "../../src/auth/policy.ts";
import { createAuth, VENDOR_AUTH_BASE_PATH, type Auth, type StepUp } from "../../src/auth/server.ts";
import {
  APP_GROUP_ROLE,
  AUTH_GROUP_ROLE,
  VENDOR_GROUP_ROLE,
  withTenantContext,
  type SessionBinding,
} from "../../src/db/rls/context.ts";
import { openAppPool } from "../../src/db/rls/pool.ts";
import { LEDGER_CONSUMER, ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting.ts";
import { decideApproval } from "../../src/modules/approvals/approvals.ts";
import { publish } from "../../src/modules/catalog/catalog.ts";
import {
  createRule,
  decideRuleVersion,
  openBatch,
} from "../../src/modules/commission/commission.ts";
import { setStaffTarget } from "../../src/modules/commission/targets/targets.ts";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance.ts";
import { receiveCosted } from "../../src/modules/inventory/costing/costing.ts";
import { createDepot, listDepots, transferBetweenDepots } from "../../src/modules/inventory/depots/depots.ts";
import { saveItem, setLevel } from "../../src/modules/inventory/stock.ts";
import {
  createBranch,
  setHours,
  setServices,
  updateProfile as updateBranchProfile,
  upsertDevice,
  upsertRoom,
} from "../../src/modules/org/branches/branches.ts";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../src/modules/org/identity.ts";
import { decideCredential, recordCredential } from "../../src/modules/org/licences/licences.ts";
import { acceptOwnerWithNewAccount, acceptWithNewAccount } from "../../src/modules/org/staff/staff.ts";
import { setPackageContents } from "../../src/modules/packages/packages.ts";
import { grantConsent, publishConsentText } from "../../src/modules/patients/consents/consents.ts";
import { registerPatient, sealIdentity, type RegistrationFields } from "../../src/modules/patients/patients.ts";
import { createPromoCode } from "../../src/modules/promo/promo.ts";
import { saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers.ts";
import { setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters.ts";
import { changeSetting } from "../../src/modules/settings/settings.ts";
import { checklist, OPTIONAL_ITEMS, setChecklistItem } from "../../src/modules/vendor/checklist/checklist.ts";
import { updateProfile as updateVendorProfile } from "../../src/modules/vendor/profile/profile.ts";
import { bootstrapVendor, createVendorStaff } from "../../src/modules/vendor/staff/staff.ts";
import { acceptMemberWithNewAccount } from "../../src/modules/vendor/team/team.ts";
import { advanceTenant, approveOwnerInvite, createTenant } from "../../src/modules/vendor/tenants/tenants.ts";
import { runOutboxBatch } from "../../src/workers/outbox.ts";
import {
  assertNotSeeded,
  assertOutsideRepo,
  assertSameClusterAndDatabase,
  assertStagingOnly,
  assertTestNow,
  DemoAlreadySeededError,
  DemoGuardError,
  generateDemoPassword,
  guardVerifiedPool,
  randomAdvisoryLockKey,
  readDbIdentity,
  SEED_LOCK_KEY,
  writeCredentialsFile,
  type DemoEnv,
} from "./guard.ts";
import { installDemoClock, type DemoClock } from "./clock.ts";
import { fillDemo, PHOTO_PATIENTS } from "./fill.ts";
import { pastWeeks, type World } from "./life.ts";
import { planEveryConsole } from "./every-office.ts";
import { type ConsoleSide, planMoreConsole } from "./more-console.ts";
import { SITE } from "./today.ts";
import { approvePublicWebReview, getPublicWebReviewSource, publishPublicSite, savePublicWebField, saveSiteSettings } from "../../src/modules/public-site/db.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const LIFE_DAYS = 56; // the weeks behind the clinic on the day of seeding, when nothing else is asked for (days)
/** DEMO_DAYS: a longer past for the reports by month. Below eight weeks the scenes that lie weeks back have no room; above half a year papers and prices of the setup run out. */
export function lifeDays(raw: string | undefined): number {
  if (!raw?.trim()) return LIFE_DAYS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < LIFE_DAYS || n > 182) throw new DemoGuardError("INVALID_AUTH_CONFIG", `REFUSED: DEMO_DAYS must be a whole number from ${LIFE_DAYS} to 182`);
  return n;
}

const LEVEL2_ROLES = new Set<Role>([
  "owner",
  "admin_pusat",
  "finance",
  "central_cs",
  "marketing",
  "purchasing",
  "auditor",
]);

// The name only: a page that needs the role prints it beside the name.
const ROLE_DISPLAY_NAMES: Record<Role, string> = {
  owner: "Rania Prameswari",
  admin_pusat: "Dimas Mahendra",
  manager: "Nadia Kartika",
  facility_head: "dr. Wiratama Sanggabuana",
  records_officer: "Siti Rahmawati",
  fo_cashier: "Rina Oktaviani",
  central_cs: "Ayu Lestari",
  bc: "Tiara Anindya",
  doctor: "dr. Larasati Kusuma",
  nurse: "Putri Handayani",
  therapist: "Wulan Sari",
  pharmacist: "apt. Bagas Pratama",
  finance: "Fajar Nugroho",
  marketing: "Kirana Dewi",
  purchasing: "Reza Kurniawan",
  auditor: "Budi Santoso",
};

const ROLE_EMAIL_SLUG: Record<Role, string> = {
  owner: "owner",
  admin_pusat: "admin-pusat",
  manager: "manajer",
  facility_head: "pj-klinik",
  records_officer: "rekam-medis",
  fo_cashier: "fo",
  central_cs: "cs",
  bc: "bc",
  doctor: "dokter",
  nurse: "perawat",
  therapist: "terapis",
  pharmacist: "apoteker",
  finance: "keuangan",
  marketing: "marketing",
  purchasing: "pembelian",
  auditor: "auditor",
};

const CLINICAL_GO_LIVE_OBLIGATIONS = [
  "clinical_authority_matrix",
  "sop_downtime",
  "sop_incident",
  "sop_waste",
  "appointment_responsible_person",
  "appointment_pharmacist",
] as const;

const OWNER_OPERATIONS_OBLIGATIONS = new Set<string>(["sop_downtime", "sop_incident"]);

// 60 synthetic Indonesian patient names (MIG-2: purely fictitious, synthetic NIK 9999..., synthetic phone +628110000...)
const SYNTHETIC_PATIENTS: readonly {
  name: string;
  birthDate: string;
  sex: "female" | "male";
  occupation: string;
  marital: "belum_kawin" | "kawin";
  minor?: boolean;
}[] = [
  { name: "Adinda Puspita", birthDate: "1993-04-12", sex: "female", occupation: "Desainer Grafis", marital: "belum_kawin" },
  { name: "Bunga Maharani", birthDate: "1989-08-21", sex: "female", occupation: "Manajer Pemasaran", marital: "kawin" },
  { name: "Citra Anggraini", birthDate: "1996-02-05", sex: "female", occupation: "Arsitek", marital: "belum_kawin" },
  { name: "Dewi Permatasari", birthDate: "1985-11-17", sex: "female", occupation: "Pengusaha", marital: "kawin" },
  { name: "Eka Wulandari", birthDate: "1991-06-30", sex: "female", occupation: "Akuntan", marital: "kawin" },
  { name: "Farah Nabila", birthDate: "1998-01-14", sex: "female", occupation: "Konsultan", marital: "belum_kawin" },
  { name: "Gita Larasanti", birthDate: "1992-09-03", sex: "female", occupation: "Dokter Gigi", marital: "kawin" },
  { name: "Hana Kusumawati", birthDate: "1987-03-25", sex: "female", occupation: "Notaris", marital: "kawin" },
  { name: "Intan Cahyani", birthDate: "1995-07-09", sex: "female", occupation: "Analis Data", marital: "belum_kawin" },
  { name: "Jasmine Putri", birthDate: "1999-12-19", sex: "female", occupation: "Mahasiswa", marital: "belum_kawin" },
  { name: "Kartika Widuri", birthDate: "1988-05-11", sex: "female", occupation: "Dosen", marital: "kawin" },
  { name: "Laras Widyasari", birthDate: "1994-10-28", sex: "female", occupation: "Penulis", marital: "belum_kawin" },
  { name: "Maya Oktavia", birthDate: "1990-02-14", sex: "female", occupation: "HRD", marital: "kawin" },
  { name: "Nadia Syifa", birthDate: "1997-08-06", sex: "female", occupation: "Apoteker", marital: "belum_kawin" },
  { name: "Olivia Tanuwijaya", birthDate: "1986-04-02", sex: "female", occupation: "Direktur", marital: "kawin" },
  { name: "Priska Ramadhani", birthDate: "1993-11-23", sex: "female", occupation: "Bankir", marital: "kawin" },
  { name: "Qory Amalia", birthDate: "1995-01-18", sex: "female", occupation: "Product Manager", marital: "belum_kawin" },
  { name: "Rania Fadillah", birthDate: "1991-07-29", sex: "female", occupation: "Pengacara", marital: "kawin" },
  { name: "Salsa Khairunnisa", birthDate: "2000-03-10", sex: "female", occupation: "Kreator Konten", marital: "belum_kawin" },
  { name: "Tania Setiawan", birthDate: "1989-06-15", sex: "female", occupation: "Karyawan Swasta", marital: "kawin" },
  { name: "Utami Rahayu", birthDate: "1984-09-22", sex: "female", occupation: "Wiraswasta", marital: "kawin" },
  { name: "Vania Susanto", birthDate: "1996-12-01", sex: "female", occupation: "Insinyur Perangkat Lunak", marital: "belum_kawin" },
  { name: "Widya Ningsih", birthDate: "1992-05-08", sex: "female", occupation: "Guru", marital: "kawin" },
  { name: "Yulia Pratiwi", birthDate: "1988-10-12", sex: "female", occupation: "Manajer Operasional", marital: "kawin" },
  { name: "Zahra Aulia", birthDate: "1997-04-27", sex: "female", occupation: "Perencana Keuangan", marital: "belum_kawin" },
  { name: "Arif Budiyanto", birthDate: "1990-07-16", sex: "male", occupation: "Konsultan IT", marital: "kawin" },
  { name: "Bayu Pratama", birthDate: "1993-02-20", sex: "male", occupation: "Pengusaha", marital: "belum_kawin" },
  { name: "Chandra Kusnadi", birthDate: "1986-11-04", sex: "male", occupation: "Eksekutif", marital: "kawin" },
  { name: "Kayla Azzahra", birthDate: "2011-05-14", sex: "female", occupation: "Pelajar", marital: "belum_kawin", minor: true },
  { name: "Nayla Salsabila", birthDate: "2012-09-09", sex: "female", occupation: "Pelajar", marital: "belum_kawin", minor: true },
  { name: "Amelia Hartanti", birthDate: "1990-03-08", sex: "female", occupation: "Pramugari", marital: "belum_kawin" },
  { name: "Bella Kusumaningrum", birthDate: "1994-06-21", sex: "female", occupation: "Fotografer", marital: "kawin" },
  { name: "Clarissa Wibawani", birthDate: "1987-12-02", sex: "female", occupation: "Pemilik Butik", marital: "kawin" },
  { name: "Dinda Paramesti", birthDate: "2001-05-17", sex: "female", occupation: "Mahasiswa", marital: "belum_kawin" },
  { name: "Elvira Nugraheni", birthDate: "1979-09-11", sex: "female", occupation: "Kepala Sekolah", marital: "kawin" },
  { name: "Fitri Ayuningtyas", birthDate: "1992-01-30", sex: "female", occupation: "Perawat", marital: "kawin" },
  { name: "Galuh Prameswati", birthDate: "1996-10-05", sex: "female", occupation: "Barista", marital: "belum_kawin" },
  { name: "Helena Situmeang", birthDate: "1983-07-24", sex: "female", occupation: "Konsultan Pajak", marital: "kawin" },
  { name: "Indira Maheswari", birthDate: "1998-02-28", sex: "female", occupation: "Penyiar Radio", marital: "belum_kawin" },
  { name: "Joko Santosa", birthDate: "1988-08-13", sex: "male", occupation: "Pelatih Kebugaran", marital: "kawin" },
  { name: "Karina Lestari", birthDate: "1993-12-26", sex: "female", occupation: "Agen Properti", marital: "kawin" },
  { name: "Lidya Hutapea", birthDate: "1985-04-19", sex: "female", occupation: "Koki", marital: "kawin" },
  { name: "Mega Puspasari", birthDate: "1997-11-07", sex: "female", occupation: "Staf Administrasi", marital: "belum_kawin" },
  { name: "Novi Andriani", birthDate: "1991-09-14", sex: "female", occupation: "Wartawan", marital: "kawin" },
  { name: "Ovi Marlina", birthDate: "1995-05-03", sex: "female", occupation: "Penata Rias", marital: "belum_kawin" },
  { name: "Putu Laksmi", birthDate: "1989-01-22", sex: "female", occupation: "Pemandu Wisata", marital: "kawin" },
  { name: "Ratih Purwaningsih", birthDate: "1976-06-09", sex: "female", occupation: "Pensiunan", marital: "kawin" },
  { name: "Sekar Wulansari", birthDate: "1999-08-31", sex: "female", occupation: "Analis Kebijakan", marital: "belum_kawin" },
  { name: "Tasya Rahmadani", birthDate: "2002-02-11", sex: "female", occupation: "Mahasiswa", marital: "belum_kawin" },
  { name: "Umar Hidayat", birthDate: "1984-10-27", sex: "male", occupation: "Pedagang", marital: "kawin" },
  { name: "Vera Simbolon", birthDate: "1990-12-15", sex: "female", occupation: "Teknisi Laboratorium", marital: "kawin" },
  { name: "Winda Astuti", birthDate: "1994-03-04", sex: "female", occupation: "Pustakawan", marital: "belum_kawin" },
  { name: "Yasmin Alatas", birthDate: "1996-07-18", sex: "female", occupation: "Dokter Hewan", marital: "belum_kawin" },
  { name: "Zulfa Rahmania", birthDate: "1993-05-25", sex: "female", occupation: "Penerjemah", marital: "kawin" },
  { name: "Anisa Febriyanti", birthDate: "1992-02-17", sex: "female", occupation: "Bidan", marital: "kawin" },
  { name: "Bagus Wicaksono", birthDate: "1991-11-29", sex: "male", occupation: "Pilot", marital: "belum_kawin" },
  { name: "Cindy Halimah", birthDate: "1986-09-06", sex: "female", occupation: "Manajer Toko", marital: "kawin" },
  { name: "Diah Kurniasih", birthDate: "1981-03-13", sex: "female", occupation: "Pegawai Negeri", marital: "kawin" },
  { name: "Erna Setyowati", birthDate: "1974-12-20", sex: "female", occupation: "Ibu Rumah Tangga", marital: "kawin" },
  { name: "Fiona Gunawan", birthDate: "2000-10-08", sex: "female", occupation: "Kreator Konten", marital: "belum_kawin" },
  { name: "Gendis Purnamasari", birthDate: "1995-08-19", sex: "female", occupation: "Perancang Busana", marital: "belum_kawin" },
  { name: "Hesti Wardhani", birthDate: "1983-02-26", sex: "female", occupation: "Pemilik Katering", marital: "kawin" },
  { name: "Ilma Nurfadila", birthDate: "1998-06-12", sex: "female", occupation: "Staf Keuangan", marital: "belum_kawin" },
  { name: "Jihan Kamilah", birthDate: "1994-01-07", sex: "female", occupation: "Guru Yoga", marital: "belum_kawin" },
  { name: "Kirana Dwiastuti", birthDate: "1990-10-16", sex: "female", occupation: "Psikolog", marital: "kawin" },
  { name: "Luluk Mardiana", birthDate: "1987-05-28", sex: "female", occupation: "Pedagang Kain", marital: "kawin" },
  { name: "Mirna Sulastri", birthDate: "1982-12-09", sex: "female", occupation: "Pegawai Bank", marital: "kawin" },
  { name: "Niken Hapsari", birthDate: "1996-03-23", sex: "female", occupation: "Editor Video", marital: "belum_kawin" },
  { name: "Okta Rosalina", birthDate: "1991-10-02", sex: "female", occupation: "Perawat Gigi", marital: "kawin" },
  { name: "Puspa Handini", birthDate: "1999-04-15", sex: "female", occupation: "Resepsionis Hotel", marital: "belum_kawin" },
  { name: "Rosita Damayanti", birthDate: "1985-07-31", sex: "female", occupation: "Kontraktor Interior", marital: "kawin" },
  { name: "Septi Lestariningrum", birthDate: "1993-09-18", sex: "female", occupation: "Staf Logistik", marital: "kawin" },
  { name: "Titik Suhartini", birthDate: "1978-11-05", sex: "female", occupation: "Ibu Rumah Tangga", marital: "kawin" },
  { name: "Ulfa Mufidah", birthDate: "1997-02-02", sex: "female", occupation: "Guru TK", marital: "belum_kawin" },
  { name: "Vivi Anjarwati", birthDate: "1992-08-24", sex: "female", occupation: "Agen Perjalanan", marital: "kawin" },
  { name: "Wening Prabandari", birthDate: "2000-06-06", sex: "female", occupation: "Penari", marital: "belum_kawin" },
  { name: "Yunita Sasmita", birthDate: "1989-03-19", sex: "female", occupation: "Staf Hukum", marital: "kawin" },
  { name: "Zakiyah Hanum", birthDate: "1986-01-11", sex: "female", occupation: "Pemilik Toko Roti", marital: "kawin" },
  { name: "Ahmad Firdausi", birthDate: "1992-04-30", sex: "male", occupation: "Teknisi Jaringan", marital: "belum_kawin" },
  { name: "Dimas Prayogo", birthDate: "1995-12-14", sex: "male", occupation: "Pelatih Renang", marital: "belum_kawin" },
  { name: "Esti Rahmawulan", birthDate: "1994-07-03", sex: "female", occupation: "Ahli Gizi", marital: "kawin" },
  { name: "Fani Oktarini", birthDate: "1998-11-21", sex: "female", occupation: "Desainer Interior", marital: "belum_kawin" },
  { name: "Gina Marsudi", birthDate: "1984-05-06", sex: "female", occupation: "Pemilik Laundri", marital: "kawin" },
  { name: "Heni Suryaningsih", birthDate: "1980-09-27", sex: "female", occupation: "Bendahara Sekolah", marital: "kawin" },
  // The last six came in the first days only and never again (scripts/demo/gone.ts); planPast leaves them out.
  { name: "Ratih Kumalasari", birthDate: "1991-03-08", sex: "female", occupation: "Notaris", marital: "kawin" },
  { name: "Silvi Andriani", birthDate: "1988-10-19", sex: "female", occupation: "Agen Properti", marital: "kawin" },
  { name: "Tiara Oktaviani", birthDate: "1997-06-02", sex: "female", occupation: "Penyiar Radio", marital: "belum_kawin" },
  { name: "Umi Rahayu", birthDate: "1983-12-25", sex: "female", occupation: "Pemilik Butik", marital: "kawin" },
  { name: "Vera Lestari", birthDate: "1994-08-14", sex: "female", occupation: "Analis Data", marital: "belum_kawin" },
  { name: "Winda Saraswati", birthDate: "1990-01-30", sex: "female", occupation: "Dosen", marital: "kawin" },
];

// RFC 6238 TOTP (SHA-1, 6 digits, 30 s) — standard node:crypto implementation, zero extra deps.
export function totp(base32Secret: string, atMs = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of base32Secret.toUpperCase().replace(/[^A-Z2-7]/g, "")) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  }
  const keyBytes = Buffer.alloc(Math.floor(bits.length / 8));
  for (let i = 0; i < keyBytes.length; i++) {
    keyBytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const digest = createHmac("sha1", keyBytes).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}

function secretFromOtpAuthUri(uri: string): string {
  const s = new URL(uri).searchParams.get("secret");
  if (!s) throw new Error("totpURI missing secret");
  return s;
}

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

// Valid, browser-renderable 640x240 8-bit grayscale PNG showing a crisp synthetic signature
// line on a white canvas (complete IHDR + zlib-compressed IDAT + IEND with valid CRC32).
export function demoPng(): Buffer {
  const width = 640;
  const height = 240;
  const stride = 1 + width; // filter byte (0) + grayscale pixels
  const raw = Buffer.alloc(height * stride, 255);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // None filter
  }
  // Draw a smooth synthetic signature curve across the canvas so it is visibly rendered.
  for (let x = 70; x < 570; x++) {
    const cy = Math.round(120 + 28 * Math.sin(x / 32) + 10 * Math.cos(x / 13));
    for (let dy = -2; dy <= 2; dy++) {
      const yy = cy + dy;
      if (yy >= 0 && yy < height) raw[yy * stride + 1 + x] = 28;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // non-interlaced
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// Valid single-page PDF 1.4 document with accurate xref byte offsets, readable by PDF viewers.
export function demoPdf(title: string): Buffer {
  const safeTitle = title.replace(/[()\\]/g, " ").replace(/[^\x20-\x7e]/g, " ");
  const stream = `BT\n/F1 14 Tf\n54 740 Td\n(${safeTitle}) Tj\n0 -24 Td\n/F1 10 Tf\n(Synthetic staging compliance document - MIG-2) Tj\nET\n`;
  const objects = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`,
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
    `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream\nendobj\n`,
  ];
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [0];
  let cursor = chunks[0].length;
  for (const obj of objects) {
    offsets.push(cursor);
    const b = Buffer.from(obj, "latin1");
    chunks.push(b);
    cursor += b.length;
  }
  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  xrefLines.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
  chunks.push(Buffer.from(xrefLines.join(""), "latin1"));
  return Buffer.concat(chunks);
}

// Fields are declared, not TypeScript parameter properties: plain Node type stripping rejects those.
export class AuthSessionClient {
  cookies = new Map<string, string>();
  private readonly auth: Auth;
  private readonly baseUrl: string;
  private readonly basePath: string;
  readonly ip: string;
  constructor(auth: Auth, baseUrl: string, basePath: string, ip: string) {
    this.auth = auth;
    this.baseUrl = baseUrl;
    this.basePath = basePath;
    this.ip = ip;
  }

  headers(): Headers {
    const h = new Headers({ origin: this.baseUrl, "x-real-ip": this.ip });
    if (this.cookies.size) {
      h.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    return h;
  }

  async post(path: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
    const h = this.headers();
    h.set("content-type", "application/json");
    const res = await this.auth.auth.handler(
      new Request(`${this.baseUrl}${this.basePath}${path}`, {
        method: "POST",
        headers: h,
        body: JSON.stringify(body),
      }),
    );
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(";");
      const idx = pair.indexOf("=");
      const name = pair.slice(0, idx);
      const val = pair.slice(idx + 1);
      const expired = attrs.some((a) => /max-age=0/i.test(a.trim())) || val === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, val);
    }
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
  }
}

/** Home branch and guardian of every patient of the list, and who has the photos of fill.ts. */
export const demoPatients = (b1: string, b2: string) =>
  SYNTHETIC_PATIENTS.map((p, i) => ({ home: i < 20 || (i >= 30 && i < 45) || (i >= 60 && i % 2 === 0) ? b1 : b2, guardian: p.minor ? `Ibu ${p.name.split(" ")[0]}` : null, photos: PHOTO_PATIENTS.includes(p.name) }));

/** In eight weeks the staff of the demo sign in some 400 times, each time with a password check made slow on purpose. The first check of a password
 *  against a stored hash is the real one; the same pair again gets the answer it got (a refusal is never kept). Every other step of the sign-in runs. */
async function rememberProvenPasswords(target: Auth): Promise<void> {
  const { password } = await target.auth.$context;
  const check = password.verify;
  const proven = new Set<string>();
  password.verify = async (x) => {
    const pair = JSON.stringify([x.hash, x.password]);
    if (proven.has(pair)) return true;
    const ok = await check(x);
    if (ok) proven.add(pair);
    return ok;
  };
}

function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function mondayOfWeek(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  return addDays(ymd, diff);
}

export type SeedAccountSummary = {
  role: Role | "platform_owner" | "vendor_onboarding" | "vendor_support" | "vendor_auditor";
  email: string;
  displayName: string;
  accountId: string;
  staffId: string;
  branches: string[];
  totpEnrolled: boolean;
};

export type SeedSummary = {
  tenantId: string;
  branches: { id: string; code: string; name: string }[];
  vendorOwnerStaffId: string;
  vendorOnboardingStaffId: string;
  accounts: SeedAccountSummary[];
  credentialsFile: string;
  counts: {
    staff: number;
    services: number;
    products: number;
    packages: number;
    patients: number;
    appointments: number;
    visits: number;
    expenses: number;
    leads: number;
    complaints: number;
    incidents: number;
    stockItems: number;
  };
  outboxDrained: {
    eligible: number;
    missingReceipt: number;
    done: number;
    pending: number;
    leased: number;
    deadLetter: number;
    journalEntries: number;
    skipped: number;
    failed: number;
  };
};

export type SeedStagingHooks = {
  // Test-only seam: invoked right after the staging fence transaction and verified pools are
  // established, before any writes run (enables deterministic fence-loss tests).
  onFenceAcquired?: (info: { fencePid: number }) => Promise<void>;
};

export type SeedStagingOptions = {
  ownerDatabaseUrl: string;
  appDatabaseUrl: string;
  authDatabaseUrl: string;
  vendorDatabaseUrl: string;
  credentialsOutputPath: string;
  appUrl: string;
  vendorUrl: string;
  authSecret: string;
  vendorAllowlistCidr: string;
  repoRoot?: string;
  env?: DemoEnv;
  hooks?: SeedStagingHooks;
  /** The days of clinic life behind today; LIFE_DAYS when left out. */
  days?: number;
  /** Tests only: the moment of seeding, in the past (tests/demo/round.test.ts). Refused in every database that is not a throwaway one of tests/rls/harness.ts. */
  testNow?: Date;
};

export async function seedStagingDemo(opts: SeedStagingOptions): Promise<SeedSummary> {
  const env = opts.env ?? process.env;
  const repoRoot = opts.repoRoot ?? REPO_ROOT;
  const lived = opts.days ?? LIFE_DAYS;

  // Fail fast on missing/weak explicit deployed auth configuration or in-repo credentials path.
  if (!opts.authSecret || opts.authSecret.length < 32) {
    throw new DemoGuardError("INVALID_AUTH_CONFIG", "REFUSED: authSecret (>= 32 chars) from deployed config is required");
  }
  if (!opts.vendorAllowlistCidr || !opts.vendorAllowlistCidr.trim()) {
    throw new DemoGuardError("INVALID_AUTH_CONFIG", "REFUSED: vendorAllowlistCidr is required");
  }
  try {
    new URL(opts.appUrl);
    new URL(opts.vendorUrl);
  } catch {
    throw new DemoGuardError("INVALID_AUTH_CONFIG", "REFUSED: valid appUrl and vendorUrl are required");
  }
  assertOutsideRepo(opts.credentialsOutputPath, repoRoot);

  const ownerPool = new pg.Pool({ connectionString: opts.ownerDatabaseUrl, max: 4 });
  ownerPool.on("error", () => {});
  ownerPool.on("connect", (c) => c.on("error", () => {}));

  let appPool: pg.Pool | undefined;
  let authPool: pg.Pool | undefined;
  let vendorPool: pg.Pool | undefined;
  let seedLockClient: pg.PoolClient | undefined;
  let fenceLost: Error | null = null;
  let expectedFenceClose = false;
  let inFenceTx = false;
  const runProbeKey = randomAdvisoryLockKey();
  let clock: DemoClock | undefined;

  const assertFenceAlive = () => {
    if (fenceLost) {
      throw new DemoGuardError("FENCE_LOST", `REFUSED: seed fence session lost; aborting (${fenceLost.message})`);
    }
  };

  try {
    // 1. Open a dedicated fence transaction holding:
    //    - SEED_LOCK_KEY (serializes concurrent seed/reset runs)
    //    - runProbeKey (proves live same-cluster & same-database on every physical connection)
    //    - SHARE table locks on platform_environment & residency_attestations (blocks any
    //      concurrent production transition AND forces reset to wait for in-flight seed writes)
    seedLockClient = await ownerPool.connect();
    seedLockClient.on("error", (err) => {
      if (!expectedFenceClose) fenceLost ??= err;
    });
    seedLockClient.on("end", () => {
      if (!expectedFenceClose) fenceLost ??= new Error("fence session closed unexpectedly");
    });

    await seedLockClient.query(`begin isolation level read committed`);
    inFenceTx = true;

    const lockRes = await seedLockClient.query<{ acquired: boolean }>(
      `select pg_try_advisory_xact_lock($1) as acquired`,
      [SEED_LOCK_KEY],
    );
    if (!lockRes.rows[0]?.acquired) {
      throw new DemoAlreadySeededError("REFUSED: another staging demo seed run is already in progress");
    }
    await seedLockClient.query(`select pg_advisory_xact_lock($1)`, [runProbeKey]);

    // Check required marker tables exist before acquiring SHARE locks.
    const tableCheck = await seedLockClient.query<{ env_t: string | null; attest_t: string | null }>(
      `select to_regclass('public.platform_environment')::text as env_t,
              to_regclass('public.residency_attestations')::text as attest_t`,
    );
    if (!tableCheck.rows[0]?.env_t || !tableCheck.rows[0]?.attest_t) {
      throw new DemoGuardError(
        "MISSING_DB_ENV_MARKER",
        "REFUSED: public.platform_environment or public.residency_attestations table is missing",
      );
    }
    await seedLockClient.query(
      `lock table public.platform_environment, public.residency_attestations in share mode`,
    );

    // Fresh post-lock checks inside READ COMMITTED fence transaction.
    await assertStagingOnly(seedLockClient, env);
    // In a savepoint: its read locks would otherwise stay until the fence ends and stop clock.ts (ALTER TABLE ... SET DEFAULT).
    await seedLockClient.query(`savepoint not_seeded`);
    await assertNotSeeded(seedLockClient);
    await seedLockClient.query(`rollback to savepoint not_seeded`);
    const ownerIdentity = await readDbIdentity(seedLockClient);
    const fencePid = (await seedLockClient.query<{ pid: number }>(`select pg_backend_pid() as pid`)).rows[0].pid;

    const bypassClients = new WeakSet<pg.PoolClient>([seedLockClient]);

    // 2. Wrap ALL four pools (including ownerPool for secondary owner clients like opClient)
    //    so EVERY physical connection (initial or replacement) is verified against the fence
    //    AND checks fence liveness before any SQL executes.
    guardVerifiedPool(ownerPool, {
      leaderIdentity: ownerIdentity,
      label: "ownerDatabaseUrl",
      runProbeKey,
      assertFenceAlive,
      bypassClients,
    });
    appPool = guardVerifiedPool(await openAppPool({ connectionString: opts.appDatabaseUrl, max: 6 }, APP_GROUP_ROLE), {
      leaderIdentity: ownerIdentity,
      label: "appDatabaseUrl",
      runProbeKey,
      assertFenceAlive,
    });
    authPool = guardVerifiedPool(
      await openAppPool({ connectionString: opts.authDatabaseUrl, max: 4 }, AUTH_GROUP_ROLE),
      {
        leaderIdentity: ownerIdentity,
        label: "authDatabaseUrl",
        runProbeKey,
        assertFenceAlive,
      },
    );
    vendorPool = guardVerifiedPool(
      await openAppPool({ connectionString: opts.vendorDatabaseUrl, max: 4 }, VENDOR_GROUP_ROLE),
      {
        leaderIdentity: ownerIdentity,
        label: "vendorDatabaseUrl",
        runProbeKey,
        assertFenceAlive,
      },
    );

    // Eagerly prove an initial connection on each secondary pool before any write starts.
    for (const [label, pool] of [
      ["appDatabaseUrl", appPool],
      ["authDatabaseUrl", authPool],
      ["vendorDatabaseUrl", vendorPool],
    ] as const) {
      const c = await pool.connect();
      try {
        await assertSameClusterAndDatabase(ownerIdentity, c, label, runProbeKey);
      } finally {
        c.release();
      }
    }

    if (opts.hooks?.onFenceAcquired) {
      await opts.hooks.onFenceAcquired({ fencePid });
    }
    assertFenceAlive();

    // Both Better Auth instances run with production rate limiting ENABLED (database storage);
    // each synthetic clinic account uses its own RFC 5737 client IP during enrolment.
    const appAuth = createAuth({
      pool: authPool,
      baseURL: opts.appUrl,
      secret: opts.authSecret,
      roles: roleSource(appPool),
    });
    const vendorAuth = createAuth({
      pool: authPool,
      baseURL: opts.vendorUrl,
      surface: "vendor",
      secret: opts.authSecret,
      roles: async () => [],
      allowAddress: async (ip) =>
        (await vendorPool!.query<{ ok: boolean }>(`select public.vendor_console_ip_allowed($1) as ok`, [ip])).rows[0].ok,
    });

    await rememberProvenPasswords(appAuth);
    await rememberProvenPasswords(vendorAuth);

    const key = () => randomUUID();

    const credentialRecords: {
      role: string;
      email: string;
      displayName: string;
      password: string;
      totpSecret: string | null;
      totpUri: string | null;
      branches: string[];
    }[] = [];

    const enrollTotp = async (
      targetAuth: Auth,
      baseUrl: string,
      basePath: string,
      email: string,
      password: string,
      ip: string,
    ) => {
      const client = new AuthSessionClient(targetAuth, baseUrl, basePath, ip);
      let signInRes = await client.post("/sign-in/email", { email, password });
      if (signInRes.status === 429) { // an allowed range of one address: the limit is per address and minute
        await new Promise((r) => setTimeout(r, 61_000));
        signInRes = await client.post("/sign-in/email", { email, password });
      }
      if (signInRes.status !== 200) throw new Error(`demo seed sign-in failed for ${email}: HTTP ${signInRes.status}`);
      const enRes = await client.post("/two-factor/enable", { password });
      if (enRes.status !== 200) throw new Error(`demo seed 2fa enable failed for ${email}: HTTP ${enRes.status}`);
      const totpUri = String(enRes.json.totpURI ?? "");
      const totpSecret = secretFromOtpAuthUri(totpUri);
      const verRes = await client.post("/two-factor/verify-totp", { code: totp(totpSecret) });
      if (verRes.status !== 200) throw new Error(`demo seed 2fa verify failed for ${email}: HTTP ${verRes.status}`);
      return { client, totpSecret, totpUri };
    };

    /** Somebody at the console: signs in again when the session of the clock has ended, and gives a new code when the last one is older than eight minutes. */
    const consoleCaller = (email: string, password: string, t: { client: AuthSessionClient; totpSecret: string }) => {
      let codeAt = 0;
      return async () => {
        const read = () => vendorAuth.checkSession(t.client.headers(), { activity: true });
        let check = await read();
        if (check.gate !== "ok") {
          t.client.cookies.clear();
          await t.client.post("/sign-in/email", { email, password });
          codeAt = 0;
        }
        if (Date.now() - codeAt > 8 * 60_000) {
          await t.client.post("/two-factor/verify-totp", { code: totp(t.totpSecret) });
          codeAt = Date.now();
          check = await read();
        }
        if (check.gate !== "ok") throw new Error(`demo console session of ${email}: ${check.gate}`);
        return { token: check.token, ip: t.client.ip };
      };
    };

    // Derive a concrete client IP guaranteed to fall inside vendorAllowlistCidr.
    const vendorIp = (
      await seedLockClient.query<{ ip: string }>(`select host($1::cidr) as ip`, [opts.vendorAllowlistCidr])
    ).rows[0].ip;
    const behind = opts.testNow ? Date.now() - opts.testNow.getTime() : 0;
    if (opts.testNow) assertTestNow(ownerIdentity.dbName, behind);
    const dbToday = (
      await seedLockClient.query<{ d: string }>(
        `select to_char((clock_timestamp() - make_interval(secs => $1::double precision / 1000)) at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as d`, [behind],
      )
    ).rows[0].d;

    // The clinic starts `lived` and two days before today (clock.ts: the real commands run on an earlier clock).
    const setupDay = addDays(dbToday, -lived - 2);
    const outside = Date.now; // before the clock of the seed takes its place
    clock = await installDemoClock(ownerPool, setupDay, behind);
    const atTime = (day: string, hhmm: string) => clock!.to(Date.parse(`${day}T${hhmm}:00+07:00`));
    await atTime(setupDay, "07:30");

    // 3. Bootstrap Platform Owner + Onboarding/Finance Vendor Staff (maker-checker) + complete
    //    synthetic Indonesian vendor_profile via real vendor writers.
    const vendorEmail = "vendor.owner@klinik-estetika.test";
    const vendorPassword = generateDemoPassword(vendorEmail);
    const vendorUser = await vendorAuth.createStaffAccount({
      email: vendorEmail,
      name: "Mahendra Utama",
      password: vendorPassword,
    });
    const opClient = await ownerPool.connect();
    let vendorOwnerStaffId: string;
    let vendorOnboardingStaffId: string;
    let poSessionToken: string;
    let onbSessionToken: string;
    let onbUser: { id: string };
    const onbEmail = "vendor.onboarding@klinik-estetika.test";
    const onbPassword = generateDemoPassword(onbEmail);
    let vendorTotp: { client: AuthSessionClient; totpSecret: string; totpUri: string };
    let supportCaller!: ReturnType<typeof consoleCaller>;
    const vendorPeople: { record: (typeof credentialRecords)[number]; summary: SeedAccountSummary }[] = [];
    let onbTotp: { client: AuthSessionClient; totpSecret: string; totpUri: string };
    try {
      vendorOwnerStaffId = await bootstrapVendor(
        opClient,
        vendorUser.id,
        "Mahendra Utama",
        opts.vendorAllowlistCidr,
        "Staging Demo Bootstrap",
      );
      vendorTotp = await enrollTotp(vendorAuth, opts.vendorUrl, VENDOR_AUTH_BASE_PATH, vendorEmail, vendorPassword, vendorIp);
      const poCheck = await vendorAuth.checkSession(vendorTotp.client.headers(), { activity: false });
      if (poCheck.gate !== "ok") throw new Error(`vendor owner session gate unexpected: ${poCheck.gate}`);
      poSessionToken = poCheck.token;

      // Read REAL Better Auth verified second_factor_at from auth_session (never fabricated).
      const poMfaRow = await authPool.query<{ second_factor_at: Date | null }>(
        `select second_factor_at from public.auth_session where id = $1`,
        [poCheck.sessionId],
      );
      const poVerifiedMfaAt = poMfaRow.rows[0]?.second_factor_at;
      if (!poVerifiedMfaAt) {
        throw new Error("vendor owner session missing verified second_factor_at timestamp");
      }

      onbUser = await vendorAuth.createStaffAccount({
        email: onbEmail,
        name: "Sekar Pramesthi",
        password: onbPassword,
      });
      vendorOnboardingStaffId = await createVendorStaff(
        opClient,
        { accountId: vendorUser.id, ip: vendorIp, mfaAt: poVerifiedMfaAt },
        onbUser.id,
        "Sekar Pramesthi",
        ["onboarding", "vendor_finance"],
      );
      onbTotp = await enrollTotp(vendorAuth, opts.vendorUrl, VENDOR_AUTH_BASE_PATH, onbEmail, onbPassword, vendorIp);
      const onbCheck = await vendorAuth.checkSession(onbTotp.client.headers(), { activity: false });
      if (onbCheck.gate !== "ok") throw new Error(`vendor onboarding session gate unexpected: ${onbCheck.gate}`);
      onbSessionToken = onbCheck.token;

      // One person for each remaining console role, so the pages of Dukungan and Auditor can be opened too (AU-growth-vendor).
      // Each signs in from the next address of the allowed range where it has one: a sign-in is limited to a few per address and minute.
      for (const [role, console, displayName, n] of [["vendor_support", "support", "Bintang Pratama", 1], ["vendor_auditor", "vendor_auditor", "Wahyu Pranata", 2]] as const) {
        const ip = (await opClient.query<{ ip: string }>(`select host(case when ($1::cidr)::inet + $2::int <<= $1::cidr then ($1::cidr)::inet + $2::int else ($1::cidr)::inet end) as ip`, [opts.vendorAllowlistCidr, n])).rows[0].ip;
        const email = `vendor.${console.replace("vendor_", "")}@klinik-estetika.test`;
        const password = generateDemoPassword(email);
        const user = await vendorAuth.createStaffAccount({ email, name: displayName, password });
        const staffId = await createVendorStaff(opClient, { accountId: vendorUser.id, ip: vendorIp, mfaAt: poVerifiedMfaAt }, user.id, displayName, [console]);
        const t = await enrollTotp(vendorAuth, opts.vendorUrl, VENDOR_AUTH_BASE_PATH, email, password, ip);
        if (console === "support") supportCaller = consoleCaller(email, password, t);
        vendorPeople.push({
          record: { role, email, displayName, password, totpSecret: t.totpSecret, totpUri: t.totpUri, branches: ["*"] },
          summary: { role, email, displayName, accountId: user.id, staffId, branches: [], totpEnrolled: true },
        });
      }

      await updateVendorProfile(
        opClient,
        { accountId: vendorUser.id, vendorRole: "platform_owner" },
        {
          legal_name: "PT KlinikMu Teknologi Contoh",
          nib: "9999000012345",
          pse_number: "000999.01/DJAI.PSE/11/2026",
          npwp: "9999000012345678",
          meta_business_id: "999900001234567",
          website: "https://staging-vendor.klinikmu.test",
          privacy_url: "https://staging-vendor.klinikmu.test/privasi",
          support_email: "dukungan@klinik-estetika.test",
          support_phone: "+6281100000999",
          storageLocations: (["database", "object_storage", "backups", "logs", "error_tracking"] as const).map(
            (kind) => ({ kind, provider: "Biznet Gio", region: "Jakarta", country: "ID" }),
          ),
        },
        "Profil vendor sintetis staging",
      );
    } finally {
      opClient.release();
    }

    credentialRecords.push(
      {
        role: "platform_owner",
        email: vendorEmail,
        displayName: "Mahendra Utama",
        password: vendorPassword,
        totpSecret: vendorTotp.totpSecret,
        totpUri: vendorTotp.totpUri,
        branches: ["*"],
      },
      {
        role: "vendor_onboarding",
        email: onbEmail,
        displayName: "Sekar Pramesthi",
        password: onbPassword,
        totpSecret: onbTotp.totpSecret,
        totpUri: onbTotp.totpUri,
        branches: ["*"],
      },
      ...vendorPeople.map((p) => p.record),
    );

    const asVendorOnb = { token: onbSessionToken, ip: vendorIp };
    const asVendorPo = { token: poSessionToken, ip: vendorIp };

    // 4. Provision 1 clinic tenant + first branch (KMG) + first-owner invitation through the
    //    real vendor console provisioning writer (zero raw INSERTs into tenants_registry / tenants).
    const ownerEmail = `${ROLE_EMAIL_SLUG.owner}.demo@klinik-estetika.test`;
    const ownerPassword = generateDemoPassword(ownerEmail);
    const createdTenant = await createTenant(vendorPool, asVendorOnb, {
      legalName: "PT Klinik Estetika Demo Nusantara",
      sak: "emkm",
      branchCode: "KMG",
      branchName: "Klinik Estetika Kemang",
      timezone: "Asia/Jakarta",
      ownerName: ROLE_DISPLAY_NAMES.owner,
      ownerEmail,
    });
    if (!createdTenant.ok) {
      throw new Error(`demo seed createTenant failed: ${createdTenant.code} (${createdTenant.reason ?? "unknown"})`);
    }
    const tenantId = createdTenant.data.tenant_id;
    const b1 = createdTenant.data.branch_id;

    // Maker-checker approval of first-owner invitation by Platform Owner, then Owner acceptance.
    const approvedInvite = await approveOwnerInvite(vendorPool, asVendorPo, createdTenant.data.invitation_id);
    if (!approvedInvite.ok) {
      throw new Error(`demo seed approveOwnerInvite failed: ${approvedInvite.code} (${approvedInvite.reason ?? "unknown"})`);
    }
    const acceptedOwner = await acceptOwnerWithNewAccount(appPool, appAuth, approvedInvite.data.token, ownerPassword);
    if (!acceptedOwner || acceptedOwner.tenantId !== tenantId) {
      throw new Error("demo seed acceptOwnerWithNewAccount failed");
    }

    type Actor = {
      role: Role;
      email: string;
      displayName: string;
      accountId: string;
      staffId: string;
      branch?: string;
      branches: string[];
      totpEnrolled: boolean;
      sessionClient?: AuthSessionClient;
      password?: string;
      totpSecret?: string;
      canSign?: boolean;
    };

    const actors = {} as Record<Role, Actor>;
    let nextClientIpOctet = 10;
    const nextSyntheticIp = () => `203.0.113.${nextClientIpOctet++}`;

    const ownerTotp = await enrollTotp(appAuth, opts.appUrl, "/api/auth", ownerEmail, ownerPassword, nextSyntheticIp());
    credentialRecords.push({
      role: "owner",
      email: ownerEmail,
      displayName: ROLE_DISPLAY_NAMES.owner,
      password: ownerPassword,
      totpSecret: ownerTotp.totpSecret,
      totpUri: ownerTotp.totpUri,
      branches: ["*"],
    });
    const OWN: Actor = {
      role: "owner",
      email: ownerEmail,
      displayName: ROLE_DISPLAY_NAMES.owner,
      accountId: acceptedOwner.accountId,
      staffId: acceptedOwner.staffId,
      branches: [],
      totpEnrolled: true,
      sessionClient: ownerTotp.client,
      password: ownerPassword,
      totpSecret: ownerTotp.totpSecret,
    };
    actors.owner = OWN;

    const as = async <R>(
      actor: Actor,
      fn: (db: pg.PoolClient) => Promise<R>,
      optsAs: { branchId?: string; session?: SessionBinding } = {},
    ): Promise<R> => {
      assertFenceAlive();
      const ctx = await resolveContext(appPool!, actor.accountId, {
        tenantId,
        actingRole: actor.role,
        activeBranchId: optsAs.branchId ?? actor.branch,
      });
      return withTenantContext(appPool!, { ...ctx, session: optsAs.session }, fn);
    };

    // Approve processor agreement so tenant enters onboarding cleanly through advanceTenant().
    const uploadAndApproveCompliance = async (uploader: Actor, obligationKey: string, branchId?: string) => {
      const uploaded = await as(
        uploader,
        (db) =>
          uploadEvidence(db, {
            obligationKey,
            fileName: `${obligationKey}-demo.pdf`,
            content: demoPdf(`Kepatuhan Sintetis: ${obligationKey} (${tenantId.slice(0, 8)})`),
            expertName: "Konsultan Kepatuhan Sintetis",
            documentDate: setupDay,
          }),
        { branchId },
      );
      await as(OWN, async (db) => {
        const itemId = (
          await db.query<{ item_id: string }>(`select item_id from evidence_files where id = $1`, [uploaded.fileId])
        ).rows[0].item_id;
        await decideEvidence(db, itemId, uploaded.fileId, "approved");
      });
    };

    await uploadAndApproveCompliance(OWN, "processor_agreement_signed");

    const enteredOnboarding = await advanceTenant(
      vendorPool,
      asVendorOnb,
      tenantId,
      "onboarding",
      "Mulai onboarding klinik staging demo",
    );
    if (!enteredOnboarding.ok) {
      throw new Error(`demo seed advanceTenant(onboarding) failed: ${enteredOnboarding.code} (${enteredOnboarding.reason ?? "unknown"})`);
    }

    // Create second branch (MNT) via real createBranch() writer (auto-seeds branch checklist items).
    const b2 = await as(OWN, (db) =>
      createBranch(db, { code: "MNT", name: "Klinik Estetika Menteng", timezone: "Asia/Jakarta" }),
    );

    // `extra`: a second person in a role. The credentials file keeps one account per role, so an extra account is not listed in it:
    // nobody signs in with it, its password is written nowhere, and the owner of the demo can set a new one in the app.
    const createActor = async (role: Role, branchIds: string[], extra?: { slug: string; name: string }): Promise<Actor> => {
      assertFenceAlive();
      const email = `${extra?.slug ?? ROLE_EMAIL_SLUG[role]}.demo@klinik-estetika.test`;
      const displayName = extra?.name ?? ROLE_DISPLAY_NAMES[role];
      const password = generateDemoPassword(email);
      const user = await appAuth.createStaffAccount({ email, name: displayName, password });
      const { staffId } = await createMembership(ownerPool, {
        tenantId,
        accountId: user.id,
        displayName,
      });
      const c = await ownerPool.connect();
      try {
        const rid = await assignRole(c, { tenantId, staffId, role });
        if (!LEVEL2_ROLES.has(role)) {
          for (const bid of branchIds) {
            await assignBranch(c, { tenantId, staffRoleId: rid, branchId: bid });
          }
        }
      } finally {
        c.release();
      }
      let totpSecret: string | null = null;
      let totpUri: string | null = null;
      let sessionClient: AuthSessionClient | undefined;
      if (TOTP_ROLES.has(role) || extra?.slug.startsWith("perawat") || extra?.slug.startsWith("terapis")) {
        const enrolled = await enrollTotp(appAuth, opts.appUrl, "/api/auth", email, password, nextSyntheticIp());
        totpSecret = enrolled.totpSecret;
        totpUri = enrolled.totpUri;
        sessionClient = enrolled.client;
      }
      if (!extra) credentialRecords.push({
        role,
        email,
        displayName,
        password,
        totpSecret,
        totpUri,
        branches: LEVEL2_ROLES.has(role) ? ["*"] : branchIds,
      });
      const actor: Actor = {
        role,
        email,
        displayName,
        accountId: user.id,
        staffId,
        branch: LEVEL2_ROLES.has(role) ? undefined : branchIds[0],
        branches: LEVEL2_ROLES.has(role) ? [] : branchIds,
        totpEnrolled: totpSecret !== null,
        sessionClient,
        password,
        totpSecret: totpSecret ?? undefined,
        canSign: totpSecret !== null,
      };
      if (!extra) actors[role] = actor;
      return actor;
    };

    // Remaining 15 clinic roles (total 16 exact ROLES).
    const AP = await createActor("admin_pusat", []);
    const MGR = await createActor("manager", [b1, b2]);
    const FH = await createActor("facility_head", [b1, b2]);
    const RO = await createActor("records_officer", [b1, b2]);
    const FO = await createActor("fo_cashier", [b1, b2]);
    const CS = await createActor("central_cs", []);
    const BC = await createActor("bc", [b1, b2]);
    const DOC = await createActor("doctor", [b1, b2]);
    const NUR = await createActor("nurse", [b1, b2]);
    const THR = await createActor("therapist", [b1, b2]);
    const PH = await createActor("pharmacist", [b1, b2]);
    const FIN = await createActor("finance", []);
    const MKT = await createActor("marketing", []);
    const PUR = await createActor("purchasing", []);
    const AU = await createActor("auditor", []);
    // The second team and the front office of Menteng.
    const FO2 = await createActor("fo_cashier", [b2], { slug: "fo-menteng", name: "Dwi Astari" });
    const BC2 = await createActor("bc", [b1, b2], { slug: "bc-2", name: "Nabila Safitri" });
    const DOC2 = await createActor("doctor", [b1, b2], { slug: "dokter-2", name: "dr. Maya Paramitha" });
    const NUR2 = await createActor("nurse", [b1, b2], { slug: "perawat-2", name: "Lina Marpaung" });
    const THR2 = await createActor("therapist", [b1, b2], { slug: "terapis-2", name: "Desi Ratnaningrum" });
    const extraStaff = [FO2, BC2, DOC2, NUR2, THR2];

    // Complete PR-59 onboarding checklist + clinical go-live compliance evidence, then
    // advance tenant from onboarding -> live through advanceTenant().
    for (const obl of CLINICAL_GO_LIVE_OBLIGATIONS) {
      const uploader = OWNER_OPERATIONS_OBLIGATIONS.has(obl) ? OWN : FH;
      await uploadAndApproveCompliance(uploader, obl, uploader === FH ? b1 : undefined);
    }
    const clRes = await checklist(vendorPool, asVendorOnb, tenantId);
    if (!clRes.ok) {
      throw new Error(`demo seed checklist read failed: ${clRes.code} (${clRes.reason ?? "unknown"})`);
    }
    for (const item of clRes.data.items) {
      if (item.status !== "open") continue;
      const isOptional = OPTIONAL_ITEMS.includes(item.item);
      const setRes = await setChecklistItem(vendorPool, asVendorOnb, tenantId, {
        branchId: item.branch_id,
        item: item.item,
        status: isOptional ? "not_applicable" : "done",
        note: isOptional
          ? "Integrasi eksternal dinonaktifkan pada staging sintetis"
          : item.item === "data_move" ? "Berkas pasien-lama.xlsx · 1.240 baris · diperiksa Admin Pusat"
          : item.item === "training" ? "Sudah dilatih: Owner, Manajer, FO/Kasir, Dokter, Perawat, Terapis"
          : "Selesai diverifikasi untuk staging demo",
        ownerId: null,
      });
      if (!setRes.ok) {
        throw new Error(`demo seed setChecklistItem(${item.item}) failed: ${setRes.code} (${setRes.reason ?? "unknown"})`);
      }
    }
    const wentLive = await advanceTenant(
      vendorPool,
      asVendorPo,
      tenantId,
      "live",
      "Aktifkan klinik staging demo siap beroperasi",
    );
    if (!wentLive.ok) {
      throw new Error(
        `demo seed advanceTenant(live) failed: ${wentLive.code} (${wentLive.reason ?? "unknown"}, blocker=${wentLive.blocker ?? "none"})`,
      );
    }

    // A fresh SessionBinding + StepUp proof for a signature. Between two signatures hours may have passed on the clinic's clock:
    // then the session ended as it does in the clinic, and the person signs in again.
    const mintStepUp = async (who: Actor): Promise<{ binding: SessionBinding; stepUp: StepUp }> => {
      const client = who.sessionClient!;
      let check = await appAuth.checkSession(client.headers(), { activity: true });
      if (check.gate !== "ok") {
        client.cookies.clear();
        const signedIn = await client.post("/sign-in/email", { email: who.email, password: who.password! });
        const second = await client.post("/two-factor/verify-totp", { code: totp(who.totpSecret!) });
        check = await appAuth.checkSession(client.headers(), { activity: true });
        if (check.gate !== "ok") throw new Error(`demo session of ${who.role}: ${check.gate} (${signedIn.status}, ${second.status})`);
      }
      const stepUp = await appAuth.stepUp(client.headers(), totp(who.totpSecret!));
      if (!stepUp) throw new Error(`failed to mint a fresh StepUp proof for the demo ${who.role}`);
      return { binding: check.binding, stepUp };
    };

    // 5. Branch profiles, weekly hours, rooms, devices, clinical credentials (STR/SIP), and rosters.
    await as(OWN, (db) =>
      updateBranchProfile(db, b1, {
        address: "Jl. Contoh Kemang No. 88, Jakarta Selatan",
        whatsapp_number: "+6281100001001",
        publish_from: `${setupDay}T00:00:00+07:00`,
        responsible_staff_id: FH.staffId,
      }),
    );
    await as(OWN, (db) =>
      updateBranchProfile(db, b2, {
        address: "Jl. Contoh Menteng No. 42, Jakarta Pusat",
        whatsapp_number: "+6281100001002",
        publish_from: `${setupDay}T00:00:00+07:00`,
        responsible_staff_id: FH.staffId,
      }),
    );

    const fullWeekHours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "21:00" }));
    await as(OWN, (db) => setHours(db, b1, fullWeekHours));
    await as(OWN, (db) => setHours(db, b2, fullWeekHours));

    const r1Consult = await as(OWN, (db) => upsertRoom(db, b1, { name: "Ruang Konsultasi Kemang 1", kind: "consultation" }));
    const r1TreatA = await as(OWN, (db) => upsertRoom(db, b1, { name: "Ruang Tindakan Kemang A", kind: "treatment" }));
    const r1TreatB = await as(OWN, (db) => upsertRoom(db, b1, { name: "Ruang Tindakan Kemang B", kind: "treatment" }));
    await as(OWN, (db) => upsertRoom(db, b1, { name: "Apotek Kemang", kind: "pharmacy" })); // Panggil ke Apotek (GW-6)
    const r2Consult = await as(OWN, (db) => upsertRoom(db, b2, { name: "Ruang Konsultasi Menteng 1", kind: "consultation" }));
    const r2TreatA = await as(OWN, (db) => upsertRoom(db, b2, { name: "Ruang Tindakan Menteng A", kind: "treatment" }));
    const r2TreatB = await as(OWN, (db) => upsertRoom(db, b2, { name: "Ruang Tindakan Menteng B", kind: "treatment" }));
    await as(OWN, (db) => upsertRoom(db, b2, { name: "Apotek Menteng", kind: "pharmacy" })); // Panggil ke Apotek (GW-6)
    const devLaser1 = await as(OWN, (db) => upsertDevice(db, b1, { type: "laser", label: "Pico Laser Kemang 01" }));
    await as(OWN, (db) => upsertDevice(db, b2, { type: "laser", label: "Pico Laser Menteng 01" }));

    // Real two-person credential record (Owner) + verify (Facility Head) for doctor, nurse, therapist, pharmacist.
    const verifyCred = async (
      staffId: string,
      profession: "dokter" | "perawat" | "apoteker" | "tenaga_kesehatan_lain",
      permitKind: "sip" | "sipp" | "sipa",
      prefix: string,
      branches: string[],
      endsIn = 365,
      by = OWN,
      decider = FH,
    ) => {
      const str = await as(by, (db) =>
        recordCredential(db, key(), staffId, {
          kind: "str",
          number: `STR-${prefix}-2026`,
          issuer: "Konsil Kesehatan Indonesia",
          profession,
          validFrom: "2024-01-01",
          expiresOn: null,
        }),
      );
      await as(decider, (db) => decideCredential(db, key(), str.credentialId, true, null));
      for (let i = 0; i < branches.length; i++) {
        const permit = await as(by, (db) =>
          recordCredential(db, key(), staffId, {
            kind: permitKind,
            number: `${permitKind.toUpperCase()}-${prefix}-${i + 1}-2026`,
            issuer: "Dinas Kesehatan DKI Jakarta",
            profession,
            branchId: branches[i],
            validFrom: "2024-01-01",
            expiresOn: addDays(dbToday, endsIn),
          }),
        );
        await as(decider, (db) => decideCredential(db, key(), permit.credentialId, true, null), {
          branchId: branches[i],
        });
      }
    };
    await verifyCred(FH.staffId, "dokter", "sip", "FH", [b1, b2], 365, AP, OWN); // the responsible doctor: recorded by Admin Pusat, verified by the owner (0344)
    await verifyCred(DOC.staffId, "dokter", "sip", "DOC", [b1, b2]);
    await verifyCred(NUR.staffId, "perawat", "sipp", "NUR", [b1, b2]);
    await verifyCred(THR.staffId, "tenaga_kesehatan_lain", "sip", "THR", [b1, b2]);
    await verifyCred(PH.staffId, "apoteker", "sipa", "PH", [b1, b2]);
    await verifyCred(DOC2.staffId, "dokter", "sip", "DOC2", [b1, b2]);
    await verifyCred(NUR2.staffId, "perawat", "sipp", "NUR2", [b1, b2], 24); // ends in 24 days: the reminder of an ending licence
    await verifyCred(THR2.staffId, "tenaga_kesehatan_lain", "sip", "THR2", [b1, b2]);

    // Weekly rosters from the first day to two weeks ahead: two teams that change branch at 15.00, a front office per branch.
    const baseMon = mondayOfWeek(dbToday);
    const teamA = [DOC, NUR, THR, BC].map((x) => x.staffId);
    const teamB = [DOC2, NUR2, THR2, BC2].map((x) => x.staffId);
    for (let weekStart = mondayOfWeek(setupDay); weekStart <= addDays(baseMon, 14); weekStart = addDays(weekStart, 7)) {
      for (const [branchId, early, late, office] of [
        [b1, teamA, teamB, FO.staffId],
        [b2, teamB, teamA, FO2.staffId],
      ] as const) {
        const rows: ShiftRow[] = [];
        for (let d = 0; d < 7; d++) {
          const date = addDays(weekStart, d);
          if (date < setupDay) continue;
          for (const staffId of early) rows.push({ staffId, date, starts: "08:00", ends: "14:30", kind: "work" });
          for (const staffId of late) rows.push({ staffId, date, starts: "15:00", ends: "20:30", kind: "work" });
          rows.push({ staffId: office, date, starts: "08:00", ends: "20:30", kind: "work" });
        }
        await as(MGR, (db) => setWeek(db, branchId, weekStart, [...early, ...late, office], rows), { branchId });
      }
    }

    // 6. Catalog: 12 services, 10 products, 3 packages via publish() + Facility Head clinical approval.
    const publishApproved = async (
      kind: "service" | "product" | "package",
      code: string,
      fields: Parameters<typeof publish>[2],
    ) => {
      const pub = await as(OWN, (db) => publish(db, { kind, code }, fields, "Katalog demo staging"));
      if (pub.approvalId) {
        await as(FH, (db) => decideApproval(db, pub.approvalId!, true, "Disetujui untuk staging demo"));
      }
      if (pub.materialsApprovalId) {
        await as(PH, (db) => decideApproval(db, pub.materialsApprovalId!, true, "Formula bahan disetujui"));
      }
      return pub;
    };

    const serviceSpecs = [
      { code: "SVC-FAC-GLOW", name: "Facial Glow Signature", price: 650_000, cat: "facial", prep: 10, tx: 45, buf: 10, elig: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }] },
      { code: "SVC-FAC-HYDRA", name: "Hydra Deep Cleansing", price: 750_000, cat: "facial", prep: 10, tx: 45, buf: 10, elig: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }] },
      { code: "SVC-FAC-ACNE", name: "Acne Calming Facial", price: 550_000, cat: "facial", prep: 10, tx: 40, buf: 10, elig: [{ role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }] },
      { code: "SVC-PEEL-BRIGHT", name: "Chemical Peeling Brightening", price: 600_000, cat: "peeling_chemical", prep: 10, tx: 30, buf: 10, elig: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }] },
      { code: "SVC-PEEL-ACNE", name: "Salicylic Acne Peeling", price: 500_000, cat: "peeling_chemical", prep: 10, tx: 25, buf: 10, elig: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }] },
      { code: "SVC-LASER-PICO", name: "Pico Laser Rejuvenation", price: 1_850_000, cat: "laser_non_ablative", prep: 15, tx: 30, buf: 15, dp: 300_000, elig: [{ role: "doctor", mode: "performs" }] },
      { code: "SVC-LASER-TONE", name: "Laser Toning Pigment", price: 1_500_000, cat: "laser_non_ablative", prep: 15, tx: 30, buf: 15, elig: [{ role: "doctor", mode: "performs" }] },
      { code: "SVC-INJ-BOOSTER", name: "Skin Booster Hyaluronic", price: 2_400_000, cat: "injection", prep: 15, tx: 30, buf: 15, elig: [{ role: "doctor", mode: "performs" }] },
      { code: "SVC-INJ-FILLER", name: "Dermal Filler 1ml", price: 3_500_000, cat: "filler", prep: 15, tx: 35, buf: 15, elig: [{ role: "doctor", mode: "performs" }] },
      { code: "SVC-INJ-TOXIN", name: "Anti-Wrinkle Injection", price: 2_200_000, cat: "toxin", prep: 15, tx: 25, buf: 15, elig: [{ role: "doctor", mode: "performs" }] },
      { code: "SVC-RF-LIFT", name: "Radiofrequency Face Lift", price: 1_200_000, cat: "facial", prep: 10, tx: 40, buf: 10, elig: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }] },
      { code: "SVC-INF-VIT", name: "Infus Vitamin C", price: 850_000, cat: "infusion", prep: 10, tx: 45, buf: 10, elig: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }] },
      { code: "SVC-KONSUL", name: "Konsultasi Dokter Estetika", price: 250_000, cat: "consultation", prep: 5, tx: 20, buf: 5, elig: [{ role: "doctor", mode: "performs" }] },
    ];

    const serviceFields = (s: (typeof serviceSpecs)[number]): Parameters<typeof publish>[2] => ({
      name: s.name,
      tax_category: "exempt_medical",
      tax_basis: "Jasa medis estetika",
      normal_price: s.price,
      category: s.cat,
      prep_min: s.prep,
      treatment_min: s.tx,
      buffer_min: s.buf,
      booking_dp_enabled: Boolean(s.dp),
        online_bookable: s.code === "SVC-KONSUL" || s.code === "SVC-FAC-GLOW" || s.code === "SVC-FAC-HYDRA",
      booking_dp_amount: s.dp ?? null,
      commission_scope: ["closing_bc", "guiding_bc", "performer"],
      indications: `Indikasi klinis sintetis untuk ${s.name}.`,
      consent_template: `Templat persetujuan tindakan ${s.name}.`,
      delegation: s.elig.every((e) => e.role === "doctor") ? "Dokter" : "Dokter / Perawat / Terapis terlatih",
      aftercare_text: "Gunakan tabir surya SPF 30+ dan hindari paparan matahari langsung 48 jam.",
      eligibility: s.elig,
      resources: [{ kind: "room", code: s.cat === "consultation" ? "consultation" : "treatment" }, ...(s.code.startsWith("SVC-LASER") ? [{ kind: "device" as const, code: "laser" }] : [])],
    });
    const services = new Map<string, { itemId: string; versionId: string; price: number }>();
    for (const s of serviceSpecs) {
      const pub = await publishApproved("service", s.code, serviceFields(s));
      services.set(s.code, { itemId: pub.itemId, versionId: pub.versionId, price: s.price });
    }

    const allServiceIds = [...services.values()].map((s) => s.itemId);
    await as(OWN, (db) => setServices(db, b1, allServiceIds));
    await as(OWN, (db) => setServices(db, b2, allServiceIds));

    const productSpecs = [
      { code: "PRD-SUN-50", name: "Sunscreen Fluid SPF 50", price: 185_000, cost: 90_000, unit: "tube" },
      { code: "PRD-SERUM-C", name: "Vitamin C Brightening Serum", price: 275_000, cost: 130_000, unit: "botol" },
      { code: "PRD-NIACIN", name: "Niacinamide Barrier Essence", price: 240_000, cost: 110_000, unit: "botol" },
      { code: "PRD-WASH-G", name: "Gentle Amino Facial Wash", price: 145_000, cost: 65_000, unit: "botol" },
      { code: "PRD-MOIST-C", name: "Ceramide Soothing Cream", price: 220_000, cost: 105_000, unit: "pot" },
      { code: "PRD-ACNE-GEL", name: "Spot Clear BHA Gel", price: 165_000, cost: 75_000, unit: "tube" },
      { code: "PRD-RET-NIGHT", name: "Retinol Renewal Night Cream", price: 310_000, cost: 150_000, unit: "pot" },
      { code: "PRD-MASK-HYD", name: "Post-Laser Recovery Mask", price: 95_000, cost: 40_000, unit: "pcs" },
      { code: "PRD-TONER-P", name: "PHA Gentle Exfoliating Toner", price: 175_000, cost: 80_000, unit: "botol" },
      { code: "PRD-LIP-BALM", name: "Peptide Repair Lip Balm", price: 115_000, cost: 50_000, unit: "tube" },
    ];

    const products = new Map<string, { itemId: string; versionId: string; price: number; cost: number; unit: string }>();
    for (const p of productSpecs) {
      const pub = await publishApproved("product", p.code, {
        name: p.name,
        tax_category: "taxable_goods",
        tax_basis: "Produk perawatan kulit",
        normal_price: p.price,
        commission_scope: ["closing_bc", "guiding_bc"],
      });
      products.set(p.code, { itemId: pub.itemId, versionId: pub.versionId, price: p.price, cost: p.cost, unit: p.unit });
    }

    const svcFacial = services.get("SVC-FAC-GLOW")!;
    const svcPeel = services.get("SVC-PEEL-BRIGHT")!;
    const svcLaser = services.get("SVC-LASER-PICO")!;
    const svcHydra = services.get("SVC-FAC-HYDRA")!;
    const prdSun = products.get("PRD-SUN-50")!;
    const prdSerum = products.get("PRD-SERUM-C")!;
    const prdWash = products.get("PRD-WASH-G")!;

    const pkgGlow = await publishApproved("package", "PKG-GLOW-5", {
      name: "Paket Facial Glow 5 Sesi",
      tax_category: "exempt_medical",
      tax_basis: "Paket layanan estetika",
      normal_price: 2_750_000,
      installments_allowed: true,
      validity_days: 180,
    });
    await as(OWN, (db) => setPackageContents(db, key(), pkgGlow.versionId, [{ serviceItemId: svcFacial.itemId, count: 5 }]));

    const pkgLaser = await publishApproved("package", "PKG-LASER-3", {
      name: "Paket Pico Laser 3 Sesi",
      tax_category: "exempt_medical",
      tax_basis: "Paket layanan laser",
      normal_price: 4_800_000,
      installments_allowed: true,
      validity_days: 180,
    });
    await as(OWN, (db) => setPackageContents(db, key(), pkgLaser.versionId, [{ serviceItemId: svcLaser.itemId, count: 3 }]));

    const pkgPeel = await publishApproved("package", "PKG-PEEL-4", {
      name: "Paket Brightening Peeling 4 Sesi",
      tax_category: "exempt_medical",
      tax_basis: "Paket layanan peeling",
      normal_price: 2_000_000,
      installments_allowed: true,
      validity_days: 60,
    });
    await as(OWN, (db) => setPackageContents(db, key(), pkgPeel.versionId, [{ serviceItemId: svcPeel.itemId, count: 4 }]));

    // 7. Inventory, Depots, Suppliers, POs, Goods Receipts, Supplier Payable, Depot Transfer & Stock Count.
    // Each branch has its default depot (the pharmacy); the material of the treatment rooms goes through a depot of the room.
    const depotKmgRoom = (await as(PH, (db) => createDepot(db, key(), { branchId: b1, name: "Depot Ruang Tindakan Kemang", kind: "ruang", roomId: r1TreatA }))).depotId;
    const depotMntRoom = (await as(PH, (db) => createDepot(db, key(), { branchId: b2, name: "Depot Ruang Tindakan Menteng", kind: "ruang", roomId: r2TreatA }), { branchId: b2 })).depotId;

    const stockItemIds = new Map<string, string>();
    for (const [code, prd] of products.entries()) {
      const si = await as(PH, (db) =>
        saveItem(db, key(), null, {
          catalogItemId: prd.itemId,
          unit: prd.unit,
          storage: "ruang",
          highValue: prd.price >= 250_000,
          active: true,
        }),
      );
      stockItemIds.set(code, si.itemId);
    }

    const stSun = stockItemIds.get("PRD-SUN-50")!;
    const stSerum = stockItemIds.get("PRD-SERUM-C")!;
    const stWash = stockItemIds.get("PRD-WASH-G")!;
    const stMask = stockItemIds.get("PRD-MASK-HYD")!;

    await as(PUR, (db) => setLevel(db, key(), b1, stSun, "10", "30"));
    await as(PUR, (db) => setLevel(db, key(), b1, stSerum, "8", "24"));
    await as(PUR, (db) => setLevel(db, key(), b1, stWash, "10", "25"));
    await as(PUR, (db) => setLevel(db, key(), b1, stMask, "25", "50"));
    await as(PUR, (db) => setLevel(db, key(), b2, stSun, "10", "25"));

    const supDerm = (
      await as(PUR, (db) =>
        saveSupplier(db, key(), null, {
          name: "PT Derma Nusantara Distribusi",
          contactName: "Hadi Kusuma",
          phone: "+6281100009001",
          email: "order@derma-sintetis.test",
          address: "Kawasan Industri Cikarang",
          paymentTermsDays: 30,
          active: true,
        }),
      )
    ).supplierId;

    const expFuture = addDays(dbToday, 365);
    const expNear = addDays(dbToday, 20);
    const shelf = (n: number) => String(n * Math.ceil(lived / 56)); // a longer life sells more before the first orders come
    const sunBatch = await as(PH, (db) =>
      receiveCosted(db, key(), b1, {
        itemId: stSun,
        batchNo: "SUN-2026-01",
        expiry: expFuture,
        quantity: shelf(30),
        reason: "stok_awal",
        unitCost: prdSun.cost,
      }),
    );
    await as(PH, (db) =>
      receiveCosted(db, key(), b1, {
        itemId: stSerum,
        batchNo: "SRM-2026-01",
        expiry: expFuture,
        quantity: shelf(24),
        reason: "stok_awal",
        unitCost: prdSerum.cost,
      }),
    );
    await as(PH, (db) =>
      receiveCosted(db, key(), b1, {
        itemId: stWash,
        batchNo: "WSH-2026-01",
        expiry: expNear,
        quantity: shelf(20),
        reason: "stok_awal",
        unitCost: prdWash.cost,
      }),
    );
    await as(PH, (db) =>
      receiveCosted(db, key(), b1, {
        itemId: stMask,
        batchNo: "MSK-2026-01",
        expiry: expFuture,
        quantity: shelf(16),
        reason: "stok_awal",
        unitCost: 40_000,
      }),
    );
    await as(
      PH,
      (db) =>
        receiveCosted(db, key(), b2, {
          itemId: stSun,
          batchNo: "SUN-MNT-01",
          expiry: expFuture,
          quantity: shelf(8),
          reason: "stok_awal",
          unitCost: prdSun.cost,
        }),
      { branchId: b2 },
    );

    // The rest of the shelf in both branches, so that eight weeks of sales have their stock.
    for (const branchId of [b1, b2])
      for (const [code, prd] of products.entries()) {
        const has = branchId === b1 ? ["PRD-SUN-50", "PRD-SERUM-C", "PRD-WASH-G", "PRD-MASK-HYD"] : ["PRD-SUN-50"];
        if (has.includes(code)) continue;
        await as(
          PH,
          (db) =>
            receiveCosted(db, key(), branchId, {
              itemId: stockItemIds.get(code)!,
              batchNo: `${code.slice(4, 7)}-${branchId === b1 ? "KMG" : "MNT"}-01`,
              expiry: expFuture,
              quantity: shelf(branchId === b1 ? 22 : 16),
              reason: "stok_awal",
              unitCost: prd.cost,
            }),
          { branchId },
        );
      }

    const defaultDepotKmg = (await as(PH, (db) => listDepots(db, b1))).find((d) => d.is_default)!.id;
    const defaultDepotMnt = (await as(PH, (db) => listDepots(db, b2), { branchId: b2 })).find((d) => d.is_default)!.id;
    await as(PH, (db) =>
      transferBetweenDepots(db, key(), {
        fromDepotId: defaultDepotKmg,
        toDepotId: depotKmgRoom,
        lines: [{ batchId: sunBatch.batchId, quantity: "4" }],
      }),
    );

    // 8. The invented patients, registered through registerPatient() + sealIdentity(), plus marketing consent.
    const marketingConsentText = await as(OWN, (db) =>
      publishConsentText(db, {
        purpose: "marketing_wa",
        body: "Saya menyetujui menerima informasi promo dan pengingat perawatan sintetis dari Klinik Estetika Demo.",
      }),
    );

    // A patient is registered on the day the clinic first meets the person: `patient(i)` registers number i once.
    const patientIds: string[] = [];
    const patient = async (i: number): Promise<string> => {
      if (patientIds[i]) return patientIds[i];
      const sp = SYNTHETIC_PATIENTS[i];
      const branchId = homeOf(i);
      const who = branchId === b1 ? FO : FO2;
      const syntheticNik = `999901${String(1000000001 + i).padStart(10, "0")}`;
      const syntheticPhone = `+628110000${String(2001 + i).padStart(4, "0")}`;
      const fields: RegistrationFields = {
        full_name: sp.name,
        birth_date: sp.birthDate,
        sex: sp.sex,
        phone: syntheticPhone,
        identity_type: "nik",
        religion: "islam",
        occupation: sp.occupation,
        education: sp.minor ? "smp" : "s1",
        marital_status: sp.marital,
        address: branchId === b1 ? `Jl. Contoh Melati No. ${10 + i}, Jakarta Selatan` : `Jl. Contoh Kenanga No. ${10 + i}, Jakarta Pusat`,
        branch_id: branchId,
        guardian: sp.minor
          ? { name: `Ibu ${sp.name.split(" ")[0]}`, relation: "ibu", phone: `+628110000${String(8001 + i).padStart(4, "0")}` }
          : null,
      };
      patientIds[i] = await as(
        who,
        async (db) => {
          const sealed = await sealIdentity(db, tenantId, "nik", syntheticNik);
          const reg = await registerPatient(db, fields, { enc: sealed.enc, bidx: sealed.bidx }, "new");
          if (!reg.ok) throw new Error(`patient_register refused for ${sp.name}: ${reg.code}`);
          return reg.patientId;
        },
        { branchId },
      );
      if (i % 2 === 0) {
        await as(
          who,
          (db) =>
            grantConsent(db, key(), {
              patientId: patientIds[i],
              purpose: "marketing_wa",
              textId: marketingConsentText.id,
              channel: "in_person",
            }),
          { branchId },
        );
      }
      return patientIds[i];
    };
    const people = demoPatients(b1, b2);
    const homeOf = (i: number) => people[i].home;

    // 9. Commission rules (activated by Owner) & staff targets for current month.
    const ruleClosing = await as(FIN, (db) =>
      createRule(db, key(), {
        contributionType: "closing_bc",
        name: "Komisi Closing BC 5%",
        kind: "percent",
        basisPoints: 500,
      }),
    );
    await as(OWN, (db) => decideRuleVersion(db, randomUUID(), ruleClosing.versionId, "activate"));

    const rulePerformer = await as(FIN, (db) =>
      createRule(db, key(), {
        contributionType: "performer",
        name: "Jasa Tindakan Rp75.000",
        kind: "fixed",
        fixedAmount: 75_000,
      }),
    );
    await as(OWN, (db) => decideRuleVersion(db, randomUUID(), rulePerformer.versionId, "activate"));

    const currentMonth = dbToday.slice(0, 7);
    for (const [who, closingValueTarget, plansTarget] of [[BC, 110_000_000, 90], [BC2, 90_000_000, 70]] as const)
      await as(OWN, (db) => setStaffTarget(db, key(), who.staffId, currentMonth, { closingValueTarget, plansTarget }));

    await as(OWN, (db) =>
      changeSetting(db, {
        key: "SET-10",
        branchId: null,
        value: { dp_booking: true, batas_ubah: 24 } as never,
        reason: "Aktifkan DP booking untuk skenario staging demo",
      }),
    );

    await as(MKT, (db) =>
      createPromoCode(db, key(), "GLOWDEMO10", 50, {
        validFrom: setupDay,
        validTo: addDays(dbToday, 30),
        discountKind: "percent",
        discountValue: 10,
        maxDiscount: 100_000,
        itemIds: [svcFacial.itemId, svcHydra.itemId],
      }),
    );

    // The clinic's public page, for the bookings that come from it. The page needs a legal opinion on file: a document marked synthetic,
    // like the other compliance papers above. It is revoked again after the last online booking (end of step 10), and fill.ts opens the page again
    // on the platform's own text. Campaign sending has its own switch (campaign_rules, 0333), which the seed never turns on.
    await uploadAndApproveCompliance(OWN, "public_site_counsel");
    await as(OWN, async (db) => {
      await saveSiteSettings(db, { slug: SITE, brandName: "Klinik Estetika Demo", accentHex: "#007AFF", oneLine: "Perawatan berdasarkan pemeriksaan dokter.", showTreatments: true, showBranches: true, showDoctors: false, tariffListAllowed: true });
      for (const [svc, slug] of [[svcFacial, "facial-glow"], [svcHydra, "hydra-facial"]] as const) {
        await savePublicWebField(db, { itemId: svc.itemId, publicSlug: slug, published: true, publishPrice: slug === "facial-glow", purpose: "Membantu membersihkan pori dan menjaga kelembapan kulit.", performedBy: "Terapis terlatih di bawah pengawasan dokter" });
        const src = await getPublicWebReviewSource(db, svc.itemId);
        await approvePublicWebReview(db, svc.itemId, { version: src.activeVersion, artifactSha256: src.artifactSha256 });
      }
      const pub = await publishPublicSite(db);
      if (!pub.ok) throw new Error(`demo seed public page refused: ${pub.reason}`);
    });

    // 10. The eight weeks before today, today, and the coming two weeks (life.ts, desk.ts, today.ts).
    const world: World = {
      as: (actor, fn, o) => as(actor as Actor, fn, o),
      stepUp: (actor) => mintStepUp(actor as Actor),
      signature: demoPng(),
      to: (at) => clock!.to(at),
      day: (n) => addDays(dbToday, n),
      b1,
      b2,
      staff: { OWN, MGR, FH, FIN, CS, MKT, PUR, PH, RO, AP },
      teams: [
        { doc: DOC, nurse: NUR, therapist: THR, bc: BC },
        { doc: DOC2, nurse: NUR2, therapist: THR2, bc: BC2 },
      ],
      fo: { [b1]: FO, [b2]: FO2 },
      rooms: { [b1]: { consult: r1Consult, treat: [r1TreatA, r1TreatB] }, [b2]: { consult: r2Consult, treat: [r2TreatA, r2TreatB] } },
      services,
      products,
      packages: {
        glow: { itemId: pkgGlow.itemId, versionId: pkgGlow.versionId, price: 2_750_000 },
        laser: { itemId: pkgLaser.itemId, versionId: pkgLaser.versionId, price: 4_800_000 },
        peel: { itemId: pkgPeel.itemId, versionId: pkgPeel.versionId, price: 2_000_000 },
      },
      mainDepot: { [b1]: defaultDepotKmg, [b2]: defaultDepotMnt },
      roomDepot: { [b1]: depotKmgRoom, [b2]: depotMntRoom },
      stock: stockItemIds,
      supplier: supDerm,
      costs: new Map([...products].map(([code, p]) => [code, p.cost])),
      laser: devLaser1,
      pdf: demoPdf,
      realNow: () => outside() - behind,
      newPrice: async () => {
        const rf = serviceSpecs.find((x) => x.code === "SVC-RF-LIFT")!;
        await as(OWN, (db) => publish(db, { itemId: services.get(rf.code)!.itemId }, { ...serviceFields(rf), normal_price: 1_350_000, contraindications: "Hamil, memakai alat pacu jantung, atau implan logam di area tindakan" }, "Harga baru dan kontraindikasi dilengkapi"));
      },
      letter: "",
      guests: [],
      page: [],
      steered: [],
      patients: people,
      patient,
      pool: appPool,
      owner: ownerPool,
      days: lived,
    };
    const life = await pastWeeks(world, (t) => {
      const side = {
      pool: vendorPool!,
      owner: ownerPool,
      team: { owner: consoleCaller(vendorEmail, vendorPassword, vendorTotp), onboarding: consoleCaller(onbEmail, onbPassword, onbTotp), support: supportCaller },
      // Like the extra accounts of the clinic: nobody signs in with them, their passwords are written nowhere.
      join: async (token: string, email: string) => {
        const password = generateDemoPassword(email);
        const joined = await acceptMemberWithNewAccount(vendorPool!, vendorAuth, token, password);
        if (!joined.ok) throw new Error(`demo console: the new member was refused (${joined.code})`);
        return consoleCaller(email, password, await enrollTotp(vendorAuth, opts.vendorUrl, VENDOR_AUTH_BASE_PATH, email, password, vendorIp));
      },
      accept: async (token: string, kind: "owner" | "staff") => {
        const person = await (kind === "owner" ? acceptOwnerWithNewAccount : acceptWithNewAccount)(appPool!, appAuth, token, generateDemoPassword(kind));
        if (!person) throw new Error("demo console: the invitation of a clinic was not open");
        return person;
      },
      inClinic: async <R>(p: { tenantId: string; accountId: string }, role: Role, branchId: string | undefined, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(appPool!, await resolveContext(appPool!, p.accountId, { tenantId: p.tenantId, actingRole: role, activeBranchId: branchId }), fn),
      own: { tenantId, accountId: OWN.accountId, staffId: OWN.staffId },
      day: world.day,
      days: lived,
      realNow: world.realNow,
      pdf: demoPdf,
      sha256: (b: Buffer | string) => createHash("sha256").update(b).digest("hex"),
      } satisfies ConsoleSide;
      planMoreConsole(side, t);
      planEveryConsole(side, t);
    });
    await as(OWN, async (db) => {
      const f = (await db.query<{ id: string; item_id: string }>(`select f.id, f.item_id from evidence_files f join evidence_items i on i.id = f.item_id where i.obligation_key = 'public_site_counsel'`)).rows[0];
      await decideEvidence(db, f.item_id, f.id, "revoked", "Dokumen sintetis untuk demo; pendapat hukum yang asli belum ada");
    });
    const filled = await fillDemo({ owner: ownerPool, app: appPool, env }); // texts, pictures, and the site open again on the platform's own text, signed by the owner
    if (filled.skipped.length) throw new Error(`demo seed: not everything could be filled (${filled.skipped.join("; ")})`);
    await as(FIN, (db) => openBatch(db, key(), currentMonth));

    // 14. Drain the real outbox posting consumer and verify event-driven completeness from
    //     eligible `domain_events` LEFT JOIN `event_receipts` + non-empty `journal_entries`
    //     BEFORE publishing credentials.
    let outboxSkipped = 0;
    let outboxFailed = 0;
    for (let i = 0; i < 30; i++) {
      assertFenceAlive();
      const [batch] = await runOutboxBatch(appPool, [ledgerPostingConsumer], {
        worker: "hyg-demo-seed",
        limit: 200,
        leaseSeconds: 15,
      });
      outboxSkipped += batch.skipped;
      outboxFailed += batch.failed;
      if (batch.done + batch.skipped + batch.failed === 0) break;
    }
    if (outboxFailed > 0) {
      throw new Error(`demo seed outbox ledger posting had ${outboxFailed} failed event(s)`);
    }

    await clock.remove();
    await ownerPool.query("analyze (skip_locked)"); // the demo opens with good plans, not after the first automatic one
    assertFenceAlive();
    const completeness = (
      await seedLockClient.query<{
        eligible: number;
        missing_receipt: number;
        done: number;
        pending: number;
        leased: number;
        dead_letter: number;
        journal_entries: number;
      }>(
        `select count(*)::int as eligible,
                count(*) filter (where r.id is null)::int as missing_receipt,
                count(*) filter (where r.done_at is not null)::int as done,
                count(*) filter (where r.id is not null and r.done_at is null and (r.lease_until is null or r.lease_until <= clock_timestamp()))::int as pending,
                count(*) filter (where r.id is not null and r.done_at is null and r.lease_until > clock_timestamp())::int as leased,
                count(*) filter (where r.id is not null and r.done_at is null and r.attempts >= c.max_attempts)::int as dead_letter,
                (select count(*)::int from public.journal_entries je where je.tenant_id = $1) as journal_entries
           from public.domain_events e
           join public.event_consumers c on c.name = $2
           left join public.event_receipts r
             on r.tenant_id = e.tenant_id
            and r.event_id = e.id
            and r.consumer = c.name
          where e.tenant_id = $1
            and ('*' = any(c.event_types) or e.type = any(c.event_types))`,
        [tenantId, LEDGER_CONSUMER],
      )
    ).rows[0];

    if (
      completeness.eligible <= 0 ||
      completeness.missing_receipt !== 0 ||
      completeness.done !== completeness.eligible ||
      completeness.pending !== 0 ||
      completeness.leased !== 0 ||
      completeness.dead_letter !== 0 ||
      completeness.journal_entries <= 0
    ) {
      throw new Error(
        `demo seed outbox completeness failed for ${LEDGER_CONSUMER}: ${JSON.stringify(completeness)}`,
      );
    }

    // Final fence liveness ping before publishing credentials.
    assertFenceAlive();
    await seedLockClient.query(`select 1`);

    // 15. Write runtime-generated credentials strictly outside the repository (atomic mode 0600).
    const writtenPath = writeCredentialsFile(
      opts.credentialsOutputPath,
      {
        generatedAt: new Date().toISOString(),
        environment: "staging",
        dataClass: "synthetic",
        tenantId,
        branches: [
          { id: b1, code: "KMG", name: "Klinik Estetika Kemang" },
          { id: b2, code: "MNT", name: "Klinik Estetika Menteng" },
        ],
        accounts: credentialRecords,
      },
      { repoRoot },
    );

    const accountSummaries: SeedAccountSummary[] = [
      {
        role: "platform_owner",
        email: vendorEmail,
        displayName: "Mahendra Utama",
        accountId: vendorUser.id,
        staffId: vendorOwnerStaffId,
        branches: [],
        totpEnrolled: true,
      },
      {
        role: "vendor_onboarding",
        email: onbEmail,
        displayName: "Sekar Pramesthi",
        accountId: onbUser.id,
        staffId: vendorOnboardingStaffId,
        branches: [],
        totpEnrolled: true,
      },
      ...vendorPeople.map((p) => p.summary),
      ...ROLES.map((r) => ({
        role: r,
        email: actors[r].email,
        displayName: actors[r].displayName,
        accountId: actors[r].accountId,
        staffId: actors[r].staffId,
        branches: actors[r].branches,
        totpEnrolled: actors[r].totpEnrolled,
      })),
    ];

    void AP;
    void RO;
    void AU;
    void r1Consult;

    return {
      tenantId,
      branches: [
        { id: b1, code: "KMG", name: "Klinik Estetika Kemang" },
        { id: b2, code: "MNT", name: "Klinik Estetika Menteng" },
      ],
      vendorOwnerStaffId,
      vendorOnboardingStaffId,
      accounts: accountSummaries,
      credentialsFile: writtenPath,
      counts: {
        staff: ROLES.length + extraStaff.length,
        services: services.size,
        products: products.size,
        packages: 3,
        patients: patientIds.length,
        appointments: life.appointments + life.upcoming, // without today's: how many hours are free today depends on the time of seeding
        visits: life.visits + life.today + life.open,
        expenses: life.expenses,
        leads: life.leads,
        complaints: life.complaints,
        incidents: life.incidents,
        stockItems: stockItemIds.size,
      },
      outboxDrained: {
        eligible: completeness.eligible,
        missingReceipt: completeness.missing_receipt,
        done: completeness.done,
        pending: completeness.pending,
        leased: completeness.leased,
        deadLetter: completeness.dead_letter,
        journalEntries: completeness.journal_entries,
        skipped: outboxSkipped,
        failed: outboxFailed,
      },
    };
  } finally {
    await clock?.remove().catch(() => {}); // after an error only: the good way out removed it before the credentials
    expectedFenceClose = true;
    if (seedLockClient) {
      if (inFenceTx) {
        await seedLockClient.query(`commit`).catch(() => seedLockClient!.query(`rollback`).catch(() => {}));
      }
      seedLockClient.release(fenceLost ?? undefined);
    }
    await vendorPool?.end().catch(() => {});
    await appPool?.end().catch(() => {});
    await authPool?.end().catch(() => {});
    await ownerPool.end().catch(() => {});
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ownerDatabaseUrl = process.env.DATABASE_URL;
  const appDatabaseUrl = process.env.APP_DATABASE_URL;
  const authDatabaseUrl = process.env.AUTH_DATABASE_URL;
  const vendorDatabaseUrl = process.env.VENDOR_DATABASE_URL;
  const credentialsOutputPath = process.env.DEMO_CREDENTIALS_FILE;
  const appUrl = process.env.APP_URL;
  const vendorUrl = process.env.VENDOR_URL;
  const authSecret = process.env.BETTER_AUTH_SECRET;
  const vendorAllowlistCidr = process.env.DEMO_VENDOR_ALLOWLIST_CIDR;
  // KEK_FILE is read by src/lib/keys/runtime.ts when the first patient identity is sealed (step 8); checking it
  // here stops a run before it writes anything instead of halfway, which would need a reset.
  if (
    !ownerDatabaseUrl ||
    !appDatabaseUrl ||
    !authDatabaseUrl ||
    !vendorDatabaseUrl ||
    !credentialsOutputPath ||
    !appUrl ||
    !vendorUrl ||
    !authSecret ||
    !vendorAllowlistCidr ||
    !process.env.KEK_FILE
  ) {
    console.error(
      "DATABASE_URL, APP_DATABASE_URL, AUTH_DATABASE_URL, VENDOR_DATABASE_URL, DEMO_CREDENTIALS_FILE, APP_URL, VENDOR_URL, BETTER_AUTH_SECRET, DEMO_VENDOR_ALLOWLIST_CIDR, and KEK_FILE are required",
    );
    process.exit(1);
  }
  const summary = await seedStagingDemo({
    ownerDatabaseUrl,
    appDatabaseUrl,
    authDatabaseUrl,
    vendorDatabaseUrl,
    credentialsOutputPath,
    appUrl,
    vendorUrl,
    authSecret,
    vendorAllowlistCidr,
    days: lifeDays(process.env.DEMO_DAYS),
  });
  // Never print passwords or TOTP secrets — only non-secret counts and output path.
  console.log(JSON.stringify({ event: "staging_demo_seeded", ...summary }));
}
