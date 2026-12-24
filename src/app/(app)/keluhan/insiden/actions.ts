"use server";
// Insiden actions (UX-28 ▸ Insiden, PR-82; T-068): Catat Insiden (reporters) and the facility head's steps (Tangani,
// Investigasi, Keputusan Pelaporan, Bukti Kirim, Tutup). Each refuses a form rendered in another context first (HYG-009
// B2-1), carries the form's idempotency key (rotated after every answer: n), and lets the database decide authority.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { addReportLine, declineIncident, type ReportLineStep, stepReportLine } from "../../../../modules/safety/registers";
import { handleIncident, reportIncident, type IncidentClass, type IncidentStep, type ReportChannel } from "../../../../modules/safety/safety";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";
import { CHANNEL, CLASS_LABEL } from "./labels";

export type IncidentFormState = { error?: string; ok?: string; n?: number; id?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan langkah ini pada insiden.",
  ERR_NOT_FOUND: "Insiden, pasien, atau kunjungan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Insiden sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mencatat insiden.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, string> = {
  investigation_unfinished: "Investigasi belum selesai.",
  report_not_submitted: "Isi dulu Keputusan Pelaporan, lalu tutup insiden ini.",
  not_taken: "Tangani insiden ini lebih dulu.",
  no_report_required: "Insiden ini diputuskan tidak perlu dilaporkan.",
  "already taken": "Insiden sudah ditangani.",
  "already investigated": "Investigasi sudah dicatat.",
  "already determined": "Keputusan pelaporan sudah dicatat.",
  "already submitted": "Bukti kirim sudah dicatat.",
  "incident closed": "Insiden sudah ditutup.",
  occurred_at: "Waktu kejadian tidak boleh di masa depan atau lebih dari setahun lalu.",
  patient_id: "Kondisi Potensial Cedera tidak menyebut pasien.",
  // 0227
  reviewer: "Anda ikut menangani pasien ini. Tulis nama dokter lain yang ikut meninjau.",
  sent_on: "Tanggal kirim tidak boleh di masa depan atau sebelum kejadian.",
  report_sent: "Laporan ini sudah dicatat terkirim.",
  report_number: "Catat tanggal kirimnya lebih dulu, atau nomornya sudah tercatat.",
  report_withdrawn: "Laporan ini sudah dibatalkan.",
  incident_answered: "Pertanyaan ini sudah dijawab. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: IncidentFormState, s: IncidentFormState): IncidentFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// The key rule of HYG-AUDIT-95: a refusal before the database and an unknown outcome keep n, so the same key is sent again; an answer moves it.
const stay = (p: IncidentFormState, error: string): IncidentFormState => ({ error, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("insiden: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run<R>(p: IncidentFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<R>, id?: (r: R) => string): Promise<IncidentFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    return { error: message(e), n: nAfter(p, e) };
  }
  revalidatePath("/keluhan/insiden", "layout");
  return next(p, { ok, ...(id ? { id: id(r) } : {}) });
}

// occurred: a local wall time (Asia/Jakarta of the form) "YYYY-MM-DDTHH:MM" with the browser's offset in minutes.
export async function reportAction(p: IncidentFormState, f: FormData): Promise<IncidentFormState> {
  const branch = str(f, "branch");
  const cls = str(f, "classification");
  const occurred = str(f, "occurred_at");
  const offset = Number(str(f, "tz_offset") || "-420");
  if (!UUID.test(branch)) return stay(p, COPY.ERR_INVALID_INPUT);
  if (!(cls in CLASS_LABEL)) return stay(p, "Pilih jenis insiden.");
  if (!LOCAL.test(occurred) || !Number.isInteger(offset) || Math.abs(offset) > 840) return stay(p, "Isi waktu kejadian.");
  const at = new Date(Date.parse(`${occurred}:00Z`) + offset * 60_000).toISOString();
  if (str(f, "summary").length < 3) return stay(p, "Tulis ringkasan kejadian.");
  if (str(f, "immediate_response").length < 3) return stay(p, "Tulis tindakan segera yang sudah dilakukan.");
  const pv = str(f, "patient_visit");
  const [patientId, visitId] = pv.includes(":") ? pv.split(":") : [undefined, undefined];
  if (pv && (!UUID.test(patientId ?? "") || (visitId && !UUID.test(visitId)))) return stay(p, COPY.ERR_INVALID_INPUT);
  // Where the report came from (0227): kept only while the patient it names is the one chosen.
  const [execution, complaint] = [str(f, "execution"), str(f, "complaint")];
  if ((execution && !UUID.test(execution)) || (complaint && !UUID.test(complaint))) return stay(p, COPY.ERR_INVALID_INPUT);
  const same = pv !== "" && pv === str(f, "source_patient");
  return run(p, f, "Insiden dicatat.", (db, key) => reportIncident(db, key, branch, {
    classification: cls as IncidentClass, occurredAt: at, summary: str(f, "summary"), immediateResponse: str(f, "immediate_response"),
    ...(patientId ? { patientId, ...(visitId ? { visitId } : {}) } : {}),
    ...(same && execution ? { executionId: execution } : {}), ...(same && complaint ? { complaintId: complaint } : {}),
  }), (r) => r.incidentId);
}

export async function stepAction(p: IncidentFormState, f: FormData): Promise<IncidentFormState> {
  const incident = str(f, "incident");
  const step = str(f, "step");
  if (!UUID.test(incident)) return stay(p, COPY.ERR_INVALID_INPUT);
  let s: IncidentStep;
  if (step === "take") s = { step };
  else if (step === "investigate") {
    if (str(f, "investigation").length < 3 || str(f, "root_cause").length < 3) return stay(p, "Tulis hasil investigasi dan akar masalah.");
    s = { step, investigation: str(f, "investigation"), rootCause: str(f, "root_cause"), reviewer: str(f, "reviewer") || undefined };
  } else if (step === "determine") {
    const req = str(f, "report_required");
    if (req === "no") s = { step, reportRequired: false };
    else if (req === "yes") {
      if (str(f, "recipient").length < 2) return stay(p, "Tulis penerima laporan.");
      if (!DATE.test(str(f, "due_on"))) return stay(p, "Pilih batas waktu pelaporan.");
      if (!(str(f, "channel") in CHANNEL)) return stay(p, "Pilih pihak yang menerima laporan.");
      s = { step, reportRequired: true, recipient: str(f, "recipient"), dueOn: str(f, "due_on"), channel: str(f, "channel") as ReportChannel, batchNo: str(f, "batch_no") || undefined };
    } else return stay(p, "Pilih apakah insiden perlu dilaporkan.");
  } else if (step === "submit") {
    if (!str(f, "reference")) return stay(p, "Tulis nomor atau bukti kirim laporan.");
    s = { step, reference: str(f, "reference") };
  } else if (step === "close") {
    if (str(f, "corrective_action").length < 3) return stay(p, "Tulis tindakan korektif.");
    s = { step, correctiveAction: str(f, "corrective_action") };
  } else return stay(p, COPY.ERR_INVALID_INPUT);
  const ok = { take: "Insiden mulai ditangani.", investigate: "Investigasi dicatat.", determine: "Keputusan pelaporan dicatat.", submit: "Bukti kirim dicatat.", close: "Insiden ditutup." }[s.step];
  return run(p, f, ok, (db, key) => handleIncident(db, key, incident, s));
}

// Laporan ke luar (0227): one more recipient of an incident; the facility head, or the pharmacist for medicine, cosmetic and device reports.
export async function lineAction(p: IncidentFormState, f: FormData): Promise<IncidentFormState> {
  const [incident, line, step] = [str(f, "incident"), str(f, "line"), str(f, "step")];
  if (!UUID.test(incident) || (step !== "add" && !UUID.test(line))) return stay(p, COPY.ERR_INVALID_INPUT);
  if (step === "add") {
    const [channel, recipient, due] = [str(f, "channel"), str(f, "recipient"), str(f, "due_on")];
    if (!(channel in CHANNEL)) return stay(p, "Pilih pihak yang menerima laporan.");
    if (recipient.length < 2) return stay(p, "Tulis penerima laporan.");
    if (due && !DATE.test(due)) return stay(p, "Pilih batas waktu pelaporan.");
    return run(p, f, "Laporan ke luar ditambahkan.", (db, key) => addReportLine(db, key, incident, { channel: channel as ReportChannel, recipient, dueOn: due || undefined, batchNo: str(f, "batch_no") || undefined }));
  }
  let s: ReportLineStep;
  if (step === "send") {
    if (!DATE.test(str(f, "sent_on"))) return stay(p, "Pilih tanggal kirim.");
    s = { step, sentOn: str(f, "sent_on"), reference: str(f, "reference") || undefined };
  } else if (step === "number") {
    if (!str(f, "reference")) return stay(p, "Tulis nomor bukti kirim.");
    s = { step, reference: str(f, "reference") };
  } else if (step === "withdraw") {
    if (str(f, "reason").length < 3) return stay(p, "Tulis alasannya.");
    s = { step, reason: str(f, "reason") };
  } else return stay(p, COPY.ERR_INVALID_INPUT);
  const ok = { send: "Pengiriman laporan dicatat.", number: "Nomor bukti kirim dicatat.", withdraw: "Laporan ke luar dibatalkan." }[s.step];
  return run(p, f, ok, (db, key) => stepReportLine(db, key, incident, line, s));
}

// "Catat sebagai insiden?" on a MERAH complaint, answered with Tidak (Ya opens Catat Insiden, already filled in).
export async function declineAction(p: IncidentFormState, f: FormData): Promise<IncidentFormState> {
  const task = str(f, "task");
  if (!UUID.test(task)) return stay(p, COPY.ERR_INVALID_INPUT);
  if (str(f, "reason").length < 3) return stay(p, "Tulis alasannya.");
  const s = await run(p, f, "Jawaban dicatat.", (db, key) => declineIncident(db, key, task, str(f, "reason")));
  if (s.ok) revalidatePath(`/keluhan/${task}`);
  return s;
}
