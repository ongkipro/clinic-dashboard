// Laporkan Keluhan outside today's visits (PLAN 22, PR-43): what the complaint is about, read under the caller's RLS. From a chat message
// (?pesan=), from a low survey score (?survei=) or for a patient without a visit today (?pasien=, else the search). The chat text is never read
// here: the staff write their own summary.
import "server-only";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import type { ActingContext } from "../../../../modules/org/identity";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { settingValue } from "../../../../modules/settings/settings";
import { type ComplaintVisit, complaintVisits } from "../../../../modules/clinical/complaints/complaints";
import { branchZones } from "../../active-zone";
import { FLAGGERS, type TriageTargets } from "../labels";
import { lowSurvey, surveyComplaints } from "./survey";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Row = { id: string; name: string };
export type LaporFrom = "pesan" | "survei" | "pasien";
export type LaporPatient = { id: string; name: string; mrn: string };
export type LaporData =
  | { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; role: string; from: LaporFrom; source: string; when: string | null; tz: string; patient: LaporPatient | null; branch: Row | null; branches: Row[]; visits: ComplaintVisit[];
      targets: TriageTargets | null; back: { href: string; label: string }; stop: { reason: string; unblock: string; href: string; label: string } | null };

const patientOf = async (db: Db, id: string | null) => {
  const r = id ? (await db.query(`select id, full_name, mrn from patients where id = $1`, [id])).rows[0] : null;
  return r ? { id: r.id as string, name: r.full_name as string, mrn: r.mrn as string } : null;
};
const branchOf = async (db: Db, id: string | null) => (id ? ((await db.query(`select id, name from branches where id = $1`, [id])).rows[0] as Row | undefined) ?? null : null);

type Q = { pesan?: string; survei?: string; pasien?: string };
export async function loadLapor(q: Q): Promise<LaporData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !FLAGGERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  return withTenantContext(await appPool(), c, (db) => readLapor(db, c, q));
}
export async function readLapor(db: Db, c: ActingContext, q: Q): Promise<LaporData> {
  const from: LaporFrom = q.pesan ? "pesan" : q.survei ? "survei" : "pasien";
  const zoneOf = await branchZones(db);
  const base = { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, from, stop: null, when: null, branches: [] as Row[], visits: [] as ComplaintVisit[], back: { href: "/keluhan", label: "Keluhan" } };
  // a message is reported at the branch of its conversation only (complaint_flag_from_message), while the inbox shows every branch the person may read: say so
  // before the form is filled in. A visit of another branch may be reported here: both branches then see it (0257).
  const elsewhere = (what: string, branch: Row) => (c.activeBranchId && branch.id !== c.activeBranchId
    ? { reason: `${what} ini milik cabang lain (${branch.name})`, unblock: `Pilih ${branch.name} di Ganti Cabang, lalu laporkan keluhannya`, href: "/saya/cabang", label: "Ganti Cabang" } : null);
  const targets = async (branch: Row | null) => (branch ? await settingValue<TriageTargets>(db, "SET-31", branch.id) : null);
  if (from === "pesan") {
    // messages_read / conversations_read: only a conversation of the caller's inbox answers
    const m = UUID.test(q.pesan!) ? (await db.query(
      `select m.id, m.direction, coalesce(m.provider_at, m.sent_at, m.created_at) as at, v.id as conversation, v.branch_id, v.patient_id
         from messages m join conversations v on v.tenant_id = m.tenant_id and v.id = m.conversation_id where m.id = $1`, [q.pesan])).rows[0] : null;
    if (!m || m.direction !== "in") return { kind: "not-found" };
    const branch = await branchOf(db, m.branch_id);
    const patient = await patientOf(db, m.patient_id);
    const back = { href: `/pesan/${m.conversation}`, label: "Buka Percakapan" };
    return { ...base, source: m.id, when: new Date(m.at).toISOString(), tz: zoneOf(branch?.id ?? c.activeBranchId ?? null), patient, branch, targets: await targets(branch),
      back: { href: back.href, label: "Percakapan" },
      stop: !branch ? { reason: "Percakapan ini belum diarahkan ke cabang", unblock: "Arahkan ke cabang di panel Penanganan, lalu laporkan keluhannya", ...back }
        : elsewhere("Percakapan", branch) ?? (!patient ? { reason: "Percakapan ini belum dicocokkan dengan pasien", unblock: "Cocokkan pasien di panel Kontak, lalu laporkan keluhannya", ...back } : null) };
  }
  if (from === "survei") {
    // surveys_readable (0113): central CS every branch, the manager the own branches
    const s = UUID.test(q.survei!) ? await lowSurvey(db, q.survei!) : undefined;
    const branch = s ? await branchOf(db, s.branch_id) : null;
    const patient = s ? await patientOf(db, s.patient_id) : null;
    if (!s || !branch || !patient) return { kind: "not-found" };
    const reported = (await surveyComplaints(db, [s.id])).get(s.id);
    return { ...base, source: s.id, when: new Date(s.recorded_at).toISOString(), tz: zoneOf(branch.id), patient, branch, targets: await targets(branch), back: { href: "/lead?segmen=tindak-lanjut", label: "Tindak Lanjut" },
      stop: reported ? { reason: "Keluhan dari survei ini sudah dilaporkan", unblock: "Buka keluhannya untuk melihat penanganannya", href: `/keluhan/${reported}`, label: "Buka Keluhan" } : null };
  }
  // a patient without a visit today: the active branch, or the branch the central CS picks in the form
  const branch = await branchOf(db, c.activeBranchId ?? null);
  const branches = branch ? [] : ((await db.query(`select id, name from branches order by name, id`)).rows as Row[]);
  const patient = await patientOf(db, q.pasien && UUID.test(q.pasien) ? q.pasien : null);
  return { ...base, source: "", tz: zoneOf(branch?.id ?? c.activeBranchId ?? null), patient, branch, branches, visits: patient ? await complaintVisits(db, patient.id) : [], targets: await targets(branch ?? (branches.length === 1 ? branches[0] : null)) }; // several branches: no hint until one is chosen
}
