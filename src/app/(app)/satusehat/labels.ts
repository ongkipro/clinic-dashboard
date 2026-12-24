import type { StatusTone } from "../../../components/ui/status-badge";
// SATUSEHAT page labels (UX-23; T-102). Codes from the database mapped to Indonesian; any unknown code shows as itself (never clinical).
export const TYPE: Record<string, string> = {
  Encounter: "Kunjungan", Condition: "Diagnosis", Observation: "Tanda vital", Procedure: "Tindakan", Medication: "Obat",
  MedicationRequest: "Resep", MedicationDispense: "Penyerahan obat",
};
export const LINK: Record<string, string> = {
  queued: "Antre", sending: "Sedang dikirim", confirmed: "Diterima", failed: "Ditolak", outcome_unknown: "Menunggu kepastian", exception: "Perlu ditangani",
  held: "Ditahan", withdrawal_pending: "Perlu penarikan manual",
};
export const REASON: Record<string, string> = {
  http_4xx: "ditolak SATUSEHAT", retry_exhausted: "gagal setelah beberapa percobaan", reconcile_unresolved: "tidak ditemukan setelah jawaban hilang",
  update_unresolved: "perubahan belum terkonfirmasi", duplicate_remote: "ditemukan ganda di SATUSEHAT", organization_changed: "ID organisasi cabang berubah",
  source_removed: "data sumber sudah dihapus", terminology_unmapped: "kode layanan, kode obat, atau satuannya belum diisi", mapping_unvalidated: "kode belum divalidasi di mode uji coba SATUSEHAT",
  practitioner_unresolved: "nomor IHS tenaga kesehatan belum diisi", identity_review: "identitas pasien perlu ditinjau", credentials_missing: "kredensial cabang belum aktif",
  facility_context: "data fasilitas tidak cocok", no_room: "ruang periksa belum dipilih", location_missing: "ruang belum punya ID lokasi SATUSEHAT",
  location_conflict: "ID lokasi dipakai cabang lain", practitioner_credential: "STR/SIP dokter tidak berlaku", no_nik: "pasien tanpa NIK",
  not_found: "tidak ditemukan", ambiguous: "lebih dari satu hasil", demographics_conflict: "data diri berbeda",
};
export const TONE: Record<string, StatusTone> = { confirmed: "success", queued: "neutral", sending: "warning", outcome_unknown: "warning", held: "locked",
  failed: "danger", exception: "danger", withdrawal_pending: "blocked" };
export const OUTBOX: Record<string, string> = { queued: "Antre", leased: "Sedang dikirim", done: "Selesai", held: "Ditahan" };
export const RESEND: Record<string, string> = {
  remote_checked: "Sudah dicek di portal SATUSEHAT", provider_recovered: "Gangguan SATUSEHAT sudah pulih", data_corrected: "Data sudah diperbaiki",
};
export const reason = (r: string | null | undefined) => (r ? REASON[r] ?? r : "");
// Kirim Ulang is offered exactly where satusehat_resend (0116) re-queues a link: failed links and the two unresolved-uncertainty exceptions.
// Any other exception (duplicate_remote, organization_changed, …) or held link needs a person or another fix — Kirim Ulang would change
// nothing (review r1, Sol 13649c04). tests/integrations/satusehat/page.test.ts proves this predicate against the command.
const RESENDABLE_EXCEPTION = new Set(["reconcile_unresolved", "update_unresolved"]);
export const resendable = (status: string, why: string | null) => status === "failed" || (status === "exception" && RESENDABLE_EXCEPTION.has(why ?? ""));
// Why the answer page offers no Kirim Ulang, by the data's state now (null: the answer came from the other SATUSEHAT environment).
export function noResend(status: string | null) {
  switch (status) {
    case null: return "Jawaban ini berasal dari mode SATUSEHAT yang lain, jadi tidak bisa dikirim ulang dari sini.";
    case "confirmed": return "Data ini sudah diterima SATUSEHAT, jadi tidak perlu dikirim ulang.";
    case "queued": return "Data ini sudah masuk antrean lagi, jadi tidak perlu dikirim ulang.";
    case "sending": case "outcome_unknown": return "Data ini sudah dikirim lagi dan menunggu jawaban SATUSEHAT.";
    default: return "Data ini tidak bisa dikirim ulang dari sini. Lihat langkahnya di halaman SATUSEHAT.";
  }
}
// "state:reason" counters into a label
export function counter(k: string, table: Record<string, string>) {
  const [s, r] = k.split(":");
  return r && k !== "failed:http_4xx" ? `${table[s] ?? s} (${reason(r)})` : table[s] ?? s;
}
export const when = (t: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(t))} WIB`;
// A visit by its patient (the facility head; no other role gets the name) and the time its record was signed, never by the end of its id.
export const visitName = (v: { patient_name?: string | null; visit_at?: string | null }) =>
  [v.patient_name ?? "Kunjungan", v.visit_at && when(v.visit_at)].filter(Boolean).join(" · ");

// ── SATUSEHAT's answer in plain words ──
// FHIR R4 issue types (hl7.org/fhir/R4/valueset-issue-type.html) by what the clinic can do about them. The provider's own English text is
// shown only under "Detail teknis".
const FIX = " Bila isinya salah, koreksi rekam medisnya, lalu pilih Kirim Ulang. Bila sudah benar, hubungi dukungan.";
const CAUSE: [codes: string[], cause: string, todo: string][] = [
  [["required"], "Ada isian wajib yang kosong.", `Buka kunjungan dan periksa bagian ini.${FIX}`],
  [["invalid", "structure", "value", "extension"], "Isinya tidak sesuai dengan aturan SATUSEHAT.", `Buka kunjungan dan periksa bagian ini.${FIX}`],
  [["too-long"], "Isinya terlalu panjang.", `Buka kunjungan dan periksa bagian ini.${FIX}`],
  [["invariant", "business-rule"], "Isinya tidak cocok dengan bagian lain dari data ini.", `Buka kunjungan dan bandingkan isinya, misalnya jam mulai dan jam selesai.${FIX}`],
  [["code-invalid"], "SATUSEHAT tidak mengenal kode ini.", "Periksa kode diagnosis di kunjungan dan kode tindakan ICD-9 CM di halaman SATUSEHAT, lalu pilih Kirim Ulang."],
  [["duplicate", "conflict", "multiple-matches"], "Data yang sama sudah ada di SATUSEHAT.", "Cek data ini di portal SATUSEHAT sebelum memilih Kirim Ulang."],
  [["not-found", "deleted"], "Data yang dirujuk tidak ditemukan di SATUSEHAT.", "Periksa nomor IHS pasien, nomor IHS tenaga kesehatan dan ID lokasi ruang, lalu pilih Kirim Ulang."],
  [["security", "login", "unknown", "expired", "forbidden", "suppressed"], "SATUSEHAT menolak akses klinik.", "Minta Owner atau Admin Pusat memeriksa kredensial cabang, lalu pilih Kirim Ulang."],
  [["transient", "lock-error", "no-store", "exception", "timeout", "incomplete", "throttled", "too-costly"], "SATUSEHAT sedang sibuk atau terganggu.", "Tunggu beberapa saat, lalu pilih Kirim Ulang."],
];
const UNEXPLAINED = { cause: "SATUSEHAT menolak data ini.", todo: "Hubungi dukungan." };
// The field after the resource name in a FHIR path ("Encounter.participant[0].individual").
const PART: Record<string, string> = {
  subject: "Pasien", patient: "Pasien", participant: "Tenaga kesehatan", performer: "Tenaga kesehatan", requester: "Tenaga kesehatan", recorder: "Tenaga kesehatan",
  period: "Waktu kunjungan", statusHistory: "Waktu kunjungan", performedPeriod: "Waktu tindakan", performedDateTime: "Waktu tindakan",
  effectiveDateTime: "Waktu pemeriksaan", issued: "Waktu pemeriksaan", onsetDateTime: "Waktu diagnosis", recordedDate: "Waktu diagnosis",
  authoredOn: "Waktu resep", whenPrepared: "Waktu penyiapan obat", whenHandedOver: "Waktu penyerahan obat", location: "Ruang periksa",
  serviceProvider: "ID organisasi cabang", diagnosis: "Diagnosis", encounter: "Kunjungan", context: "Kunjungan", code: "Kode", category: "Kategori",
  clinicalStatus: "Status diagnosis", status: "Status", class: "Jenis kunjungan", identifier: "Nomor data", medicationReference: "Obat", ingredient: "Kandungan obat",
  dosageInstruction: "Aturan pakai", dispenseRequest: "Jumlah obat", quantity: "Jumlah obat", authorizingPrescription: "Resep",
  valueQuantity: "Nilai", value: "Nilai", component: "Nilai", note: "Catatan",
};
export type Issue = { part: string | null; cause: string; todo: string };
export function explain(code: string | null | undefined, path: string | null | undefined): Issue {
  const c = CAUSE.find(([codes]) => codes.includes(code ?? ""));
  const field = (path ?? "").replace(/f:|\[[^\]]*\]/g, "").split(/[./]/).filter(Boolean)[1] ?? "";
  return { part: Object.hasOwn(PART, field) ? PART[field] : null, ...(c ? { cause: c[1], todo: c[2] } : UNEXPLAINED) };
}
// The issues of an OperationOutcome, the same summary once; warnings and notes only when nothing else was sent. An answer in any other shape is
// read by the code and path recorded with the attempt.
export function issuesOf(body: unknown, code: string | null, path: string | null): Issue[] {
  const list = (body as { issue?: unknown } | null)?.issue;
  type Raw = { severity?: unknown; code?: unknown; expression?: unknown; location?: unknown };
  const all = (Array.isArray(list) ? list : []).filter((x): x is Raw => typeof x === "object" && x !== null);
  const errors = all.filter((x) => x.severity !== "warning" && x.severity !== "information");
  const first = (v: unknown) => (Array.isArray(v) && typeof v[0] === "string" ? v[0] : null);
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  const found = (errors.length ? errors : all).map((x) => explain(text(x.code), first(x.expression) ?? first(x.location)));
  const out = found.length ? found : [explain(code, path)];
  return out.filter((x, i) => out.findIndex((y) => y.part === x.part && y.cause === x.cause) === i);
}
