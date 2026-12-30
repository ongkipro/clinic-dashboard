// "Daftar buka klinik" on the Owner home of a clinic that is not live yet (N07): the points the database itself still refuses to go live on
// (clinic_go_live_points → tenant_go_live_blockers, the source of the vendor's list), in the order to work through them, each with who acts
// and a link; and what real_patient_gate still wants before the first real patient, which in production also holds a clinic that is live. The setup facts of setup.ts stand under the point they belong to. No wizard: nothing here blocks a page.
import type pg from "pg";
import { agreementText, type EvidenceStatus, register } from "../../../../modules/compliance/compliance";
import { envOf, realPatientGateStatus } from "../../../../modules/platform/residency";
import { handlers } from "../../kepatuhan/wording";
import { guarded } from "./guard";
import type { SetupItem } from "./setup";

export type GoLiveBranch = { id: string; code: string; name: string };
export type GoLiveRow = {
  key: string; title: string; who: "Klinik" | "KlinikMu"; note: string; href?: string;
  codes: string[]; // the vendor's names of the same points, never shown; empty: the clinic needs it for its first patient, but it holds nothing back
  items: SetupItem[]; // what the app itself sees missing for this point
};

/** A paper of the list as Kepatuhan has it: who handles its area, and whether this reader decides the newest file. */
export type GoLivePapers = Record<string, { status: EvidenceStatus; area: string; mayDecide: boolean; text?: boolean }>; // text: KlinikMu's own text can be taken there

export async function readGoLive(db: pg.ClientBase, env: Partial<Record<string, string>> = process.env): Promise<{ codes: string[]; branches: GoLiveBranch[]; papers: GoLivePapers } | null> {
  return guarded(db, "go-live", async () => {
    const points = (await db.query(`select clinic_go_live_points() as p`)).rows[0]?.p as string[] | null | undefined;
    const live = !points;
    const production = envOf(env.DEPLOY_ENV) === "production";
    if (live && !production) return null; // live already, outside production
    if (live && production && !(await db.query<{ ok: boolean }>(`select tenant_capability('new_booking') as ok`)).rows[0]?.ok) return null;
    const gate = await guarded(db, "go-live:gate", () => realPatientGateStatus(db, env));
    if (live && (!gate || gate.length === 0)) return null;
    const gateCodes = gate === null
      ? ["gate:unread"]
      : production ? gate : gate.filter((c) => c.startsWith("obligation:") && !c.startsWith("obligation:vendor_"));
    const codes = [...new Set([...(points ?? []), ...gateCodes])];
    const text = await guarded(db, "go-live:agreement", () => agreementText(db));
    const papers = await guarded(db, "go-live:papers", async () =>
      Object.fromEntries((await register(db)).filter((r) => r.scope === "tenant").map((r) => [r.obligationKey, { status: r.status, area: r.area, mayDecide: r.mayDecide, text: r.obligationKey === "processor_agreement_signed" && !!text }])) as GoLivePapers);
    return { codes, branches: (await db.query(`select id, code, name from branches order by code`)).rows as GoLiveBranch[], papers: papers ?? {} };
  });
}

const CLINICAL: Record<string, string> = {
  appointment_responsible_person: "Surat penunjukan Penanggung Jawab Klinik", appointment_pharmacist: "Surat penunjukan apoteker penanggung jawab",
  clinical_authority_matrix: "Daftar kewenangan klinis", sop_incident: "SOP insiden", sop_waste: "SOP limbah medis", sop_downtime: "SOP saat sistem terganggu",
};
export const PRIVACY: Record<string, string> = {
  appointment_dpo: "Penunjukan pejabat pelindungan data",
  dpia: "Penilaian dampak pelindungan data",
};
// Clinic-wide checklist points: which setup facts (by key) belong to each. "KlinikMu" ones have no page of the clinic.
const POINT: Record<string, { title: string; href?: string; vendor?: string; facts?: (key: string) => boolean }> = {
  staff_credentials: { title: "Staf dan izin praktiknya", href: "/staf?segmen=kredensial", facts: (k) => /-(staf|kredensial|peran)$/.test(k) },
  entity_tax: { title: "Badan usaha dan pajak", href: "/pengaturan/pajak", facts: (k) => k === "pajak" },
  money_settings: { title: "Uang dan kasir", href: "/pengaturan/uang", facts: (k) => k === "metode-bayar" },
  // What a branch offers and holds can only be chosen once services and items exist, so those facts wait here and not under the branch.
  catalog: { title: "Layanan, harga dan barang", href: "/layanan", facts: (k) => ["katalog", "pelaksana", "barang"].includes(k) || /-(layanan|harga|stok|depot)$/.test(k) },
  payment_port: { title: "Pembayaran QRIS dan kartu", vendor: "KlinikMu menyiapkan sambungannya." },
  waba: { title: "Nomor WhatsApp klinik", vendor: "KlinikMu menyiapkan sambungannya." },
  satusehat: { title: "Sambungan SATUSEHAT", vendor: "KlinikMu menyiapkan sambungannya." },
};
// Needed for the first patient but no reason to stay closed: own rows, after the clinic's points and before KlinikMu's.
const FIRST_PATIENT: Record<string, { title: string; note: string }> = {
  "teks-persetujuan": { title: "Teks persetujuan pasien", note: "Dibaca dan disetujui pasien saat mendaftar. Tidak menahan pembukaan klinik." },
  "teks-foto": { title: "Teks persetujuan foto klinis", note: "Tanpa teks ini foto sebelum dan sesudah belum bisa diambil. Tidak menahan pembukaan klinik." },
  jadwal: { title: "Jadwal kerja staf", note: "Tanpa jadwal, janji pasien belum bisa dibuat. Tidak menahan pembukaan klinik." },
};
// The order in which it can really be done: rooms before services, staff before the services they may do, services before tax and prices are checked.
// The papers come last of the clinic's own work: they name the staff, and each waits for a second person.
const ORDER = ["agreement", "start", "branch", "staff_credentials", "catalog", "entity_tax", "money_settings", "clinical", "privacy", "first_patient", "payment_port", "waba", "satusehat", "other", "gate", "vendor"];
const CLINICAL_ORDER = Object.keys(CLINICAL);
const PRIVACY_ORDER = Object.keys(PRIVACY);

// What the reader does next with a paper. An uploaded one no longer asks for an upload.
const AGREEMENT = "Minta naskahnya ke KlinikMu, tanda tangani, unggah, lalu setujui.";
function paperNote(key: string, papers: GoLivePapers, fallbackArea = "clinical"): string {
  const p = papers[key];
  const who = handlers(p?.area ?? fallbackArea);
  if (p?.status === "submitted") return p.mayDecide ? "Sudah diunggah. Periksa isinya, lalu setujui." : `Sudah diunggah. Tinggal disetujui orang lain: ${who}.`;
  if (p?.status === "rejected" || p?.status === "revoked") return "Ditolak atau dicabut; alasannya ada di halamannya. Unggah yang sudah diperbaiki.";
  if (p?.status === "expired") return "Masa berlakunya habis. Unggah yang baru.";
  if (key === "processor_agreement_signed") return p?.text ? "Unduh naskahnya, tanda tangani, unggah, lalu setujui." : AGREEMENT;
  return `Cetak contohnya, lengkapi, tanda tangani, lalu unggah. Setelah itu disetujui ${who}.`;
}

/** True when only the real-patient gate holds the clinic back (no go-live agreement, checklist or clinical point open). */
export function heldOnly(rows: readonly GoLiveRow[]): boolean {
  const codes = rows.flatMap((r) => r.codes);
  return codes.some((c) => c.startsWith("obligation:") || c.startsWith("residency:") || c.startsWith("gate:"))
    && !codes.some((c) => c.startsWith("agreement:") || c.startsWith("checklist:") || c.startsWith("clinical:"));
}

/** The rows in working order, and the setup facts no open point covers (they stay on the setup card; none before the preparation starts). Every code is on exactly one row. */
export function goLiveRows(codes: readonly string[], branches: readonly GoLiveBranch[], facts: readonly SetupItem[], papers: GoLivePapers = {}): { rows: GoLiveRow[]; rest: SetupItem[] } {
  const rows: GoLiveRow[] = [];
  const place = new Map<string, number>(); // row key → its place in the working order
  const add = (at: number, r: GoLiveRow) => { place.set(r.key, at); rows.push(r); };
  const used = new Set<string>();
  const take = (belongs: (i: SetupItem) => boolean) => {
    const items = facts.filter((i) => !used.has(i.key) && belongs(i));
    items.forEach((i) => used.add(i.key));
    // Under a clinic-wide point a fact of one branch says which, when there are more.
    return items.map((i) => (branches.length > 1 && branches.some((b) => i.key.startsWith(`${b.id}-`)) ? { ...i, text: `${i.group}: ${i.text}` } : i));
  };
  // A checklist point is ticked by the vendor's team: while a fact is open the clinic acts, after that KlinikMu does.
  // Before KlinikMu starts the preparation (state "provisioning") the database refuses tax, stock, permits and consent texts
  // (tenant_capability "configuration"): the list names only what can be done now, and who has to act before the rest appears.
  const early = codes.includes("checklist:not_seeded") && codes.every((c) => c === "checklist:not_seeded" || !c.startsWith("checklist:"));
  const clinicPoint = (at: number, key: string, title: string, href: string, code: string, items: SetupItem[]) =>
    add(at, { key, title, href, codes: [code], items, ...(items.length ? { who: "Klinik" as const, note: "Lengkapi isian yang masih kurang." } : { who: "KlinikMu" as const, note: "KlinikMu memeriksa isian klinik lalu menandainya selesai." }) });
  const shared = (key: string, title: string, note: string, code: string) => {
    const r = rows.find((x) => x.key === key);
    if (r) r.codes.push(code);
    else add(ORDER.indexOf(key), { key, title, who: "KlinikMu", note, codes: [code], items: [] });
  };
  const catalog = codes.includes("checklist:catalog");
  for (const code of [...new Set(codes)].sort()) {
    const [kind, ...tail] = code.split(":");
    const rest = tail.join(":");
    const [item, branchCode] = rest.split("@");
    if (kind === "agreement" || (kind === "obligation" && rest === "processor_agreement_signed")) {
      const key = `agreement:${rest}`;
      const r = rows.find((x) => x.key === key);
      if (r) r.codes.push(code);
      else add(ORDER.indexOf("agreement"), { key, title: "Perjanjian Pengolahan Data", who: "Klinik", note: paperNote(rest, papers, "privacy"), href: `/kepatuhan/${rest}`, codes: [code], items: [] });
    } else if (kind === "clinical") {
      const n = CLINICAL_ORDER.indexOf(rest);
      add(ORDER.indexOf("clinical") + (n < 0 ? 0.9 : n / 10), { key: code, title: CLINICAL[rest] ?? "Dokumen klinis", who: "Klinik", note: paperNote(rest, papers), href: `/kepatuhan/${rest}`, codes: [code], items: [] });
    } else if (kind === "vendor" || kind === "residency" || (kind === "obligation" && rest.startsWith("vendor_"))) {
      shared("vendor", "Kesiapan KlinikMu", "Diurus KlinikMu, tidak ada yang perlu Anda isi.", code);
    } else if (kind === "obligation") {
      const n = PRIVACY_ORDER.indexOf(rest);
      add(ORDER.indexOf("privacy") + (n < 0 ? 0.9 : n / 10), { key: code, title: PRIVACY[rest] ?? "Dokumen wajib klinik", who: "Klinik", note: `Tanpa ini pasien asli belum bisa didaftarkan. ${paperNote(rest, papers, "privacy")}`, href: `/kepatuhan/${rest}`, codes: [code], items: [] });
    } else if (code === "gate:unread") {
      shared("gate", "Syarat pasien pertama", "Belum bisa dibaca saat ini. Muat ulang halaman ini sebentar lagi.", code);
    } else if (kind === "checklist" && item === "branch_setup") {
      const i = branches.findIndex((x) => x.code === branchCode);
      const b = branches[i];
      clinicPoint(ORDER.indexOf("branch") + Math.max(i, 0) / 100, code, b ? `Data ${b.name}` : "Data cabang", b ? `/pengaturan/cabang/${b.id}` : "/pengaturan/cabang", code,
        b ? take((x) => x.key.startsWith(`${b.id}-`) && !POINT.staff_credentials.facts!(x.key) && !(catalog && POINT.catalog.facts!(x.key))).map((x) => ({ ...x, text: x.text.replace(`${b.name}: `, "") })) : []);
    } else if (kind === "checklist" && Object.hasOwn(POINT, item)) {
      const p = POINT[item];
      if (p.vendor) add(ORDER.indexOf(item), { key: code, title: p.title, who: "KlinikMu", note: p.vendor, codes: [code], items: [] });
      else {
        const items = take((x) => p.facts!(x.key));
        // "Belum ada staf" or missing roles: the list of permits is empty or roles must be invited on Staf.
        clinicPoint(ORDER.indexOf(item), code, p.title, items.some((i) => i.key.endsWith("-staf") || i.key.endsWith("-peran")) ? "/staf" : p.href!, code, items);
      }
    } else if (early && code === "checklist:not_seeded") {
      add(ORDER.indexOf("start"), { key: code, title: "KlinikMu memulai penyiapan", who: "KlinikMu", note: `${codes.some((c) => c.startsWith("agreement:") || c === "obligation:processor_agreement_signed") ? "Setelah perjanjian disetujui." : "Perjanjian sudah disetujui; kabari KlinikMu bila belum dimulai."} Lalu data cabang, staf, layanan, stok, dan pajak muncul di daftar ini.`, codes: [code], items: [] });
    } else shared("other", "Pemeriksaan akhir", "Diurus KlinikMu, tidak ada yang perlu Anda isi.", code);
  }
  // Every point ticked, and the clinic still closed: the list says who acts now instead of leaving the page (the line above every page points here).
  if (codes.length === 0) add(ORDER.length, { key: "open", title: "KlinikMu membuka klinik", who: "KlinikMu", note: "Semua syarat sudah lengkap. Setelah dibuka, pasien bisa dilayani. Kabari KlinikMu bila belum juga dibuka.", codes: [], items: [] });
  if (!early) Object.entries(FIRST_PATIENT).forEach(([key, r], n) => {
    const [i] = take((x) => x.key === key);
    if (i) add(ORDER.indexOf("first_patient") + n / 10, { key, title: r.title, who: "Klinik", note: r.note, href: i.href, codes: [], items: [] });
  });
  rows.sort((a, b) => place.get(a.key)! - place.get(b.key)! || a.key.localeCompare(b.key));
  return { rows, rest: early ? [] : facts.filter((i) => !used.has(i.key)) };
}
