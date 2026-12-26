// Insiden labels (UX-28 ▸ Insiden, 17:188, 19:96, PR-82; T-068).
import { momentAt } from "../../branch-time";
import { ROLE_LABEL } from "../../../../components/shell/nav";

type Tone = "neutral" | "warning" | "success" | "danger";
// The official names of Permenkes 11/2017; `help` says in plain words when each one fits.
export const CLASS_LABEL: Record<string, { short: string; long: string; help: string }> = {
  ktd: { short: "KTD", long: "Kejadian Tidak Diharapkan", help: "pasien cedera" },
  knc: { short: "KNC", long: "Kejadian Nyaris Cedera", help: "hampir terjadi, belum mengenai pasien" },
  ktc: { short: "KTC", long: "Kejadian Tidak Cedera", help: "sudah mengenai pasien, tetapi tidak cedera" },
  kpc: { short: "KPC", long: "Kondisi Potensial Cedera", help: "berbahaya, tetapi belum ada kejadian" },
  sentinel: { short: "Sentinel", long: "Kejadian sentinel", help: "meninggal, cedera menetap, atau cedera berat" },
};
/** In the list to choose from: the plain words first, the official name after them. */
export const incidentName = (k: string) => {
  const { short, long, help } = CLASS_LABEL[k];
  return `${help[0].toUpperCase()}${help.slice(1)} (${k === "sentinel" ? long : `${long}, ${short}`})`;
};
export const STATE: Record<string, { tone: Tone; label: string }> = {
  reported: { tone: "warning", label: "Dilaporkan" },
  investigating: { tone: "neutral", label: "Investigasi" },
  closed: { tone: "success", label: "Ditutup" },
};
export const EVENT: Record<string, string> = {
  reported: "Dilaporkan", taken: "Mulai ditangani", investigated: "Investigasi selesai", determined: "Keputusan pelaporan", submitted: "Laporan dikirim", closed: "Ditutup",
  report_added: "Laporan ke luar ditambahkan", report_sent: "Laporan dicatat sudah dikirim", report_withdrawn: "Laporan ke luar dibatalkan",
};
// One role vocabulary for the app (nav.ts is canonical, D-36).
export const roleLabel = (role: string) => (ROLE_LABEL as Record<string, string>)[role] ?? role;
// Every staff role but the read-only auditor reports (CLINICAL-28, 0227); a clinic-wide role picks the branch it reports for.
const AT_BRANCH = ["doctor", "nurse", "therapist", "pharmacist", "bc", "manager", "facility_head", "fo_cashier", "records_officer"];
const CLINIC_WIDE = ["owner", "admin_pusat", "finance", "purchasing", "marketing", "central_cs"];
export const REPORTERS = new Set([...AT_BRANCH, ...CLINIC_WIDE]);
export const WIDE = new Set([...CLINIC_WIDE, "auditor"]); // every branch, picking one
/** The list a report came from: with its branch where the header names another one or none. */
export const listHref = (ctx: { b: string }, branch: string) => (ctx.b === branch ? "/keluhan/insiden" : `/keluhan/insiden?cabang=${branch}`);
export const READERS = new Set([...REPORTERS, "auditor"]);
// Who names the patient in a report: the roles that see patients in their own work (incident_patient_options).
export const NAMES_PATIENT = new Set(["doctor", "nurse", "therapist", "pharmacist", "bc", "facility_head", "fo_cashier", "records_officer", "central_cs"]);
export const PRINTERS = new Set(["facility_head", "owner", "auditor"]);
// The outside parties of a report. The names are the clinic's own reading aid; who must be told and when is decided by the clinic (CLINICAL-29).
export const CHANNEL: Record<string, { label: string; recipient: string }> = {
  kemenkes: { label: "Kementerian Kesehatan (insiden keselamatan pasien)", recipient: "Kementerian Kesehatan" },
  knkp: { label: "Komite Nasional Keselamatan Pasien", recipient: "Komite Nasional Keselamatan Pasien" },
  bpom_obat: { label: "BPOM, efek samping obat atau filler", recipient: "BPOM" },
  bpom_kosmetik: { label: "BPOM, efek samping kosmetik", recipient: "BPOM" },
  kemenkes_alat: { label: "Kementerian Kesehatan, kejadian alat kesehatan", recipient: "Kementerian Kesehatan" },
  dinkes: { label: "Dinas Kesehatan", recipient: "Dinas Kesehatan" },
  lainnya: { label: "Pihak lain", recipient: "" },
};
const fmtDay = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
/** A moment in the zone of the branch where it happened (`tz` of the loaders). */
export const when = momentAt;
export const day = (d: string) => fmtDay.format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
