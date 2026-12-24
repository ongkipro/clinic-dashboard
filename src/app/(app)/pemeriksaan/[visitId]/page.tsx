// Lembar Pemeriksaan (UX-8, 19:87–90, PR-10, CLIN-004, CLIN-012; T-052): one visit on one screen. Header with
// the patient (age), allergy and pregnancy alerts and active plans; examination and plan beside each other from t3, with the Riwayat timeline
// as a third pane from 74em, below that a "Riwayat" disclosure (the forms stay mounted). The examination: today's
// intake with Benar / Koreksi per fact, SOAP with a template, vitals and ICD-10, the face & body map with a dose
// per point; plans in parallel with live prices and their consent state. A signed examination (T-053) is
// read-only with the locked badge and its version; Tanda Tangani asks for the TOTP step-up (D-01, DEC-138); within 2x24 h of
// signing the author corrects it as a new version, afterwards a doctor adds a signed addendum under it (HYG-AUDIT-55, 0169,
// Permenkes 24/2022 Pasal 30(6)); every version and addendum stays readable (D-03, PR-13). Later parts are shown
// with their state, not dead buttons. Foto & Bandingkan (HYG-AUDIT-43): the patient's photos by angle across visits, Ambil Foto for the
// doctor on this open visit, Bandingkan with plain warnings (_media/panel.tsx). Kirim ke Kasir (HYG-AUDIT-22): on a visit without a BC
// the examining doctor confirms the selection after signing (selection_confirm, as the BC does). Resep (D-06): the examining doctor
// drafts and signs the visit's prescription with the same step-up; a signed one is locked.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FileText, Signature } from "lucide-react";
import { FocusMode } from "../../../../components/shell/shell";
import { PersonName } from "../../../../components/templates/person";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { visitLinks } from "../../../../components/templates/visit-links";
import { STICKY_PANE } from "../../../../components/templates/tiers";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { Mark, SafetyAnswers, SafetyQuestion, Sheet } from "../../../../modules/clinical/exam/exam";
import type { RecordAddendum, RecordContent, SignedRecord } from "../../../../modules/clinical/records/records";
import { CHIP_LABEL } from "../../pendampingan/labels";
import { CONSENT_STATE } from "../../persetujuan-tindakan/labels";
import { packageLine } from "../../../../modules/packages/sessions-left";
import { AddAllergy, AllergyDecisions } from "../_alergi/forms";
import { BeforeStart, DoneOnVisit } from "../after-sign";
import { PastSessions } from "../sesi-lalu";
import { MinorNote } from "../../persetujuan-tindakan/minor-note";
import { CurrentMedicines, MedicinesLoading } from "../current-medicines";
import { PlanAdvice } from "../plan-advice";
import { DepositStop } from "../deposit-stop";
import { DraftCopies } from "../_serah/draft-copies";
import { type Move, MoveExam, SafetyForm } from "../_serah/forms";
import type { Role } from "../../../../auth/policy";
import { loadSheet, READERS } from "../data";
import { answerText, DOCTOR_QUESTION, doctorQuestions, isNotKnown } from "../safety";
import { AddendumForm, ClearedAllergies, FaceMap, NewPlan, OpenExam, PlanCard, SendToKasir, SignExam, SoapForm, VerifyFact } from "../forms";
import { MediaPanel } from "../_media/panel";
import { ResepPanel } from "../resep";
import { ALERT_PAIR, AsDoctor, CLINICAL_ALERT, CLINICAL_CALM, PART, RED_BADGE, Section, UnlicensedNote } from "../section";
import { ageAt, FACT_LABEL, formatDose, formatVital, ICD10, isNegated, SECTION_LABEL, TEMPLATE_FIELDS, TEMPLATE_LABEL, UNIT_LABEL, VITALS } from "../labels";

export const metadata: Metadata = { title: "Lembar Pemeriksaan" };

const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const date = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const dateTime = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
const muted = "m-0 text-sm text-muted-foreground";
// Alert badges carry clinical text of any length: they wrap inside the badge (StatusBadge is nowrap by default).
const alertBadge = "max-w-full items-start whitespace-normal text-left [overflow-wrap:anywhere]";
const REPORTER: Record<string, string> = { doctor: "dokter", nurse: "perawat", therapist: "terapis", pharmacist: "apoteker", bc: "Beauty Consultant", fo_cashier: "front office" };
const h3 = "m-0 text-sm font-semibold text-foreground";
// STICKY_PANE (templates/tiers.ts), only while the plan has a column of its own
const PLAN_STAYS = "@min-[60em]:[@media(min-height:40rem)]:sticky @min-[60em]:[@media(min-height:40rem)]:top-[72px] @min-[60em]:[@media(min-height:40rem)]:max-h-[calc(100dvh-88px)] @min-[60em]:[@media(min-height:40rem)]:overflow-y-auto [scrollbar-width:thin]";
const fold = "rounded-[var(--radius-group)] border border-border bg-card px-[16px] py-1 @t4/page:px-[24px]"; // a Disclosure that is a card of its own

function Timeline({ earlier }: { earlier: Sheet["earlier"] }) {
  return (
    <ol className="m-0 grid min-w-0 list-none gap-3 p-0" aria-label="Kunjungan sebelumnya">
      {earlier.map((x) => (
        <li key={x.visit_id} className="grid min-w-0 gap-0.5 border-l-2 border-border pl-3">
          <span className="font-semibold">{date(x.checked_in_at)} <span className={muted}>· {x.branch_name}</span></span>
          {x.complaint && <span className="[overflow-wrap:anywhere]">Keluhan: {x.complaint}</span>}
          {x.assessment && <span className="[overflow-wrap:anywhere]">Asesmen: {x.assessment}</span>}
          {x.icd10_codes && x.icd10_codes.length > 0 && <span className={muted}>{x.icd10_codes.join(", ")}</span>}
          {x.author_name && <span className={muted}>Diperiksa <PersonName name={x.author_name} role="Dokter" /></span>}
        </li>
      ))}
    </ol>
  );
}

type Content = Pick<RecordContent, "subjective" | "objective" | "assessment" | "plan_note" | "template_key" | "template_values" | "vitals" | "icd10_codes">;
const LATER: Record<string, string> = { ...SECTION_LABEL, template_key: "Templat", template_values: "Templat", vitals: "Tanda vital", icd10_codes: "Diagnosis", marks: "Peta", verifications: "Keputusan catatan pasien", safety_answers: "Pertanyaan keselamatan" };
// Rule 111 (0219): what the doctor wrote after the visit closed stays marked, before and after the signature.
const addedLater = (keys: string[] | undefined) => (keys?.length ? `Ditulis setelah kunjungan ditutup: ${[...new Set(keys.map((k) => LATER[k] ?? k))].join(", ")}.` : "");
function ReadOnlyExam({ exam }: { exam: Content & { marks?: Mark[]; safety_answers?: SafetyAnswers } }) {
  const tpl = exam.template_key;
  const blank = !tpl && !Object.keys(SECTION_LABEL).some((k) => exam[k as keyof typeof SECTION_LABEL]) && Object.keys(exam.vitals).length === 0
    && exam.icd10_codes.length === 0 && !exam.marks?.length && Object.keys(exam.safety_answers ?? {}).length === 0;
  if (blank) return <p className={muted}>Tidak ada catatan, tanda vital, atau diagnosis yang diisi.</p>;
  return (
    <div className="grid min-w-0 gap-2">
      {tpl && <p className="m-0"><strong>Templat:</strong> {TEMPLATE_LABEL[tpl]} · {TEMPLATE_FIELDS[tpl].filter((f) => exam.template_values[f.key]).map((f) => `${f.label} ${exam.template_values[f.key]}`).join(", ")}</p>}
      {(Object.keys(SECTION_LABEL) as (keyof typeof SECTION_LABEL)[]).filter((k) => exam[k]).map((k) => (
        <p key={k} className="m-0 [overflow-wrap:anywhere]"><strong>{SECTION_LABEL[k]}:</strong> {exam[k]}</p>
      ))}
      {Object.keys(exam.vitals).length > 0 && <p className="m-0 tabular-nums"><strong>Tanda vital:</strong> {VITALS.filter((v) => exam.vitals[v.key] != null).map((v) => `${v.label} ${formatVital(v.key, exam.vitals[v.key])} ${v.unit}`).join(" · ")}</p>}
      {exam.icd10_codes.length > 0 && <p className="m-0"><strong>ICD-10:</strong> {exam.icd10_codes.map((c) => `${c} ${ICD10.find((x) => x[0] === c)?.[1] ?? ""}`).join(", ")}</p>}
      {(Object.keys(DOCTOR_QUESTION) as SafetyQuestion[]).filter((q) => exam.safety_answers?.[q]).map((q) => (
        <p key={q} className="m-0 [overflow-wrap:anywhere]"><strong>{DOCTOR_QUESTION[q]}</strong> {answerText(exam.safety_answers![q]!)}</p>
      ))}
      {exam.marks && exam.marks.length > 0 && <p className="m-0"><strong>Peta:</strong> {exam.marks.length} titik{exam.marks.some((m) => m.dose_micro != null) ? ` (${exam.marks.filter((m) => m.dose_micro != null).map((m) => `${formatDose(m.dose_micro!)} ${UNIT_LABEL[m.dose_unit!]}`).join(", ")})` : ""}</p>}
    </div>
  );
}

// Adendum (0169): after the signed content, oldest first, each with its author, time, reason and signature hash.
function Addenda({ addenda }: { addenda: RecordAddendum[] }) {
  if (addenda.length === 0) return null;
  return (
    <section aria-labelledby="adendum-h" className={PART}>
      <h3 id="adendum-h" className={h3}>Adendum</h3>
      <ol className="m-0 grid min-w-0 list-none gap-3 p-0">
        {addenda.map((a) => (
          <li key={a.id} className="grid min-w-0 gap-1">
            <span className="font-semibold">{`Adendum ${a.seq} · ${a.author_name}`} <span className="text-sm font-normal text-muted-foreground">{dateTime(a.created_at)}</span></span>
            <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{a.body}</p>
            <p className={`${muted} [overflow-wrap:anywhere]`}>{`Alasan: ${a.reason} · ditandatangani`}</p>
            <Disclosure summary="Detail teknis"><p className={`${muted} [overflow-wrap:anywhere]`}>{`Kode isi: ${a.content_hash.slice(0, 12)}`}</p></Disclosure>
          </li>
        ))}
      </ol>
    </section>
  );
}

// Riwayat versi (PR-13, 19:95): every version with its kind, date and reason, the content of each readable, and the
// corrections waiting for or refused by the approver.
const CORRECTION_STATE: Record<string, string> = { pending: "menunggu persetujuan", approved: "disetujui", rejected: "ditolak", cancelled: "dibatalkan" };
function Versions({ record }: { record: SignedRecord }) {
  const open = record.corrections.filter((c) => c.state !== "approved");
  return (
    <section aria-labelledby="versi-h" className={PART}>
      <h3 id="versi-h" className={h3}>Riwayat versi</h3>
      <ol className="m-0 grid min-w-0 list-none gap-2 p-0">
        {[...record.versions].reverse().map((v) => (
          <li key={v.id} className="grid min-w-0 gap-1 border-t border-border pt-2 first:border-t-0 first:pt-0">
            <Disclosure summary={<>
                {`Versi ${v.version} · ${v.kind === "original" ? "asli" : `koreksi${v.approval_id ? " (disetujui)" : ""}`}`}
                <span className="font-normal text-muted-foreground">{` ${dateTime(v.created_at)}`}</span>
              </>}>
              <div className="grid min-w-0 gap-2 pt-1">
                {v.reason && <p className="m-0 [overflow-wrap:anywhere]"><strong>Alasan:</strong> {v.reason}</p>}
                <ReadOnlyExam exam={v.content} />
              </div>
            </Disclosure>
          </li>
        ))}
      </ol>
      {open.map((c) => (
        <p key={c.id} className="m-0 [overflow-wrap:anywhere]">{`Koreksi ${dateTime(c.requested_at)} · ${CORRECTION_STATE[c.state]} · Alasan: ${c.reason}`}</p>
      ))}
    </section>
  );
}

async function Body({ params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  const d = await loadSheet(visitId);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Lembar Pemeriksaan" back={{ label: "Antrean Dokter", href: "/pemeriksaan" }} state={{ kind: "permission", object: "lembar pemeriksaan", page: "/pemeriksaan", roles: [...READERS] as Role[], role: d.role }} />;
  if (d.kind === "not-found") notFound();
  const { visit, patient, cautions, intake, examination: exam, earlier, plans } = d.sheet;
  const own = !!exam && d.isDoctor && exam.author_id === d.staffId;
  // Only the author's draft is editable: a signed examination is locked for everyone (PR-13). The author completes and signs it after the
  // visit closed too (rule 111, 0219); the care plan and the prescription end with the visit (`planning`).
  const editable = own && exam.state === "draft";
  const planning = editable && !visit.closed;
  const pending = d.record?.corrections.find((c) => c.state === "pending");
  // Pasal 30(6) (0169): 2x24 h from signing (d.late, the database clock); after that the content is locked and a doctor of this
  // branch adds an addendum. The database decides again (record_correct refuses correction_window_closed).
  const late = d.late;
  const correctable = own && exam.state === "signed" && !!d.record && !pending && !late;
  // Before signing (HYG-AUDIT-86): the plan items it locks and the intake facts still unverified.
  const planItems = plans.reduce((n, p) => n + p.items.length, 0);
  const unverified = intake?.state === "sent" ? intake.facts.filter((f) => !f.verification).length : 0;
  const addable = !!exam && d.isDoctor && exam.state === "signed" && !!d.record && late;
  const ids = exam ? { ctx: d.ctx, visit: visit.id, exam: exam.id } : null;
  const timeline = <Timeline earlier={earlier} />;
  // No empty side panel: a pane without content gives its width to the examination and is said in one line under the alerts.
  const history = earlier.length > 0;
  const planned = plans.length > 0 || (!!ids && planning);
  const absent = [history ? "" : "Belum ada kunjungan sebelumnya.", planned ? "" : "Belum ada rencana aktif."].filter(Boolean).join(" ");
  // Signed: the plan is settled and short, so what comes next stands under it in the side column and stays in view, not below the whole record.
  const beside = planned && exam?.state === "signed";
  const panes = history && planned ? "@min-[60em]:grid-cols-[minmax(0,1fr)_22em] @min-[60em]:grid-rows-[auto_1fr] @min-[74em]:grid-cols-[220px_minmax(0,1fr)_300px] @min-[84em]:grid-cols-[240px_minmax(0,1fr)_320px] @min-[104em]:grid-cols-[20em_minmax(0,1fr)_26em]"
    : history ? "@min-[74em]:grid-cols-[240px_minmax(0,1fr)] @min-[74em]:grid-rows-[auto_1fr] @min-[104em]:grid-cols-[20em_minmax(0,1fr)]"
    : planned ? "@min-[60em]:grid-cols-[minmax(0,1fr)_22em] @min-[60em]:grid-rows-[auto_1fr] @min-[74em]:grid-cols-[minmax(0,1fr)_320px] @min-[104em]:grid-cols-[minmax(0,1fr)_26em]" : "";
  const age = ageAt(patient.birth_date, visit.checked_in_at);
  // Pregnancy / breastfeeding (danger, 10:71) and health conditions (caution) stated in the intake, or in a prior fact
  // the BC reviewed, with the doctor's correction; an answer that only says "no" is not an alert.
  const stated = (kind: string) => (intake?.state === "sent" ? intake.facts : [])
    .filter((f) => f.kind === kind)
    .map((f) => ({ id: f.id, value: f.verification?.corrected_value ?? f.value, prior: f.prior }))
    .filter((f) => !isNegated(f.value));
  const pregnancy = stated("pregnancy").filter((f) => !isNotKnown(f.value));
  // "Tidak tahu" is a question for the doctor, neither an alarm nor a "no" (rule 126).
  const open = (intake?.state === "sent" ? intake.facts : []).filter((f) => isNotKnown(f.verification?.corrected_value ?? f.value));
  const here = { ctx: d.ctx, visit: visit.id, back: `/pemeriksaan/${visit.id}` };
  const itemCategory = (v: string) => d.catalog.find((c) => c.versionId === v)?.category;
  const asked = exam && editable ? doctorQuestions({
    intake: intake?.state === "sent" ? intake.facts.map((f) => f.kind) : null, booked: visit.service_category,
    planned: plans.flatMap((p) => p.items.map((i) => itemCategory(i.version_id))), devices: [...(visit.service_devices ?? []), ...d.devices],
    sex: patient.sex, birthDate: patient.birth_date, on: visit.checked_in_at, answered: exam.safety_answers,
  }) : [];
  const unanswered = exam ? asked.filter((q) => !exam.safety_answers[q] || exam.safety_answers[q]!.a === "unknown").length : 0;
  // Rule 110: the author or the facility head gives the draft of an open visit away, another licensed doctor takes it when neither can be
  // reached; after the visit the facility head closes a draft that is not their own. The database decides again.
  const others = d.handOver?.doctors ?? [];
  const move: Move | null = exam?.state !== "draft" ? null
    : visit.closed ? (d.role === "facility_head" && exam.author_id !== d.staffId ? "end" : null)
    : d.isDoctor && !own ? (d.handOver?.can_take ? "take" : null)
    : others.length > 0 ? "give" : null;
  const noMove = exam?.state !== "draft" || visit.closed || !d.handOver || move ? ""
    : d.isDoctor && !own ? "Untuk mengambil alih pemeriksaan ini, STR dan SIP Anda di cabang ini harus terverifikasi dan masih berlaku."
    : "Pemeriksaan ini belum bisa dipindahkan: tidak ada dokter lain di cabang ini dengan STR dan SIP yang masih berlaku.";
  const conditions = stated("condition").filter((f) => !isNotKnown(f.value));
  const alarm = cautions.some((c) => !isNegated(c.value)) || pregnancy.length > 0;
  const examBadge = !exam ? null
    : exam.state === "signed" ? { tone: "locked" as const, label: `Ditandatangani · versi ${exam.version} · ${dateTime(exam.signed_at)}` }
    : exam.state === "unfinished" ? { tone: "neutral" as const, label: `Tidak diselesaikan · ${exam.author_name}, tanpa tanda tangan` }
    : d.isDoctor && exam.author_id !== d.staffId ? { tone: "draft" as const, label: `Diperiksa ${exam.author_name} · draf` }
    : { tone: "draft" as const, label: "Draf pemeriksaan" };
  // The examining doctor writes the letter of this visit (19:92; the letter page refuses anyone else).
  const letters = d.isDoctor && exam?.author_id === d.staffId;
  // Kirim ke Kasir (HYG-AUDIT-22; 19:87, C-01): the BC's Diskusi Pilihan rule (signed, open visit, nothing chosen yet),
  // on a visit no BC accompanies (no intake opened): with a BC the BC confirms, so the guiding BC stays attributed.
  // selection_confirm enforces the same rules for a doctor (0156); this only chooses what the sheet shows.
  // lazy: a BC who accompanies the visit but has not opened the intake yet cannot be told apart from "no BC" (no
  // check-in marker exists); the doctor's confirmation then leaves the closing BC empty, repaired with
  // commission_attribute_sale. Upgrade: a "tanpa BC" marker at check-in (owner decision, see S5-clinical report).
  // One sentence about the Kasir: who sends the patient's choice, or that it was sent. A closed visit needs none, and a reader who
  // cannot see the selection step (null: not a doctor) gets none once it may have been sent.
  const kasir = visit.closed || exam?.state === "unfinished" ? ""
    : !exam || exam.state !== "signed" ? "Pilihan pasien dikirim ke Kasir setelah pemeriksaan ditandatangani."
    : d.selection === null ? ""
    : d.selection === "done" ? "Pilihan pasien sudah dikirim ke Kasir."
    : d.selection === "not_needed" ? "Tidak ada pilihan pasien yang perlu dikirim ke Kasir."
    : intake ? "Pilihan pasien dikirim ke Kasir oleh Beauty Consultant di Pendampingan."
    : !own ? "Pilihan pasien dikirim ke Kasir oleh dokter pemeriksa."
    : !plans.some((p) => p.items.length > 0) ? "Belum ada item di rencana perawatan untuk dikirim ke Kasir."
    : !plans.some((p) => p.items.some((i) => i.kind === "service" || i.kind === "product")) ? "Rencana hanya berisi paket. Paket dibeli langsung di Kasir."
    : plans.some((p) => p.items.some((i) => i.held)) && !plans.some((p) => p.items.some((i) => !i.refused && !i.held && (i.kind === "service" || i.kind === "product"))) ? "Semua tindakan dalam rencana ini ditahan dokter atau ditolak pasien. Tidak ada yang perlu dikirim ke Kasir."
    : !plans.some((p) => p.items.some((i) => !i.refused && (i.kind === "service" || i.kind === "product"))) ? "Pasien menolak semua tindakan dalam rencana ini. Tidak ada yang perlu dikirim ke Kasir."
    : null;
  return (
    <>
      <PageTitle avatar title={patient.name} back={{ label: "Antrean Dokter", href: "/pemeriksaan" }} subtitle={[patient.mrn, age != null ? `${age} tahun` : ""].filter(Boolean).join(" · ")}
        facts={[["Datang", dateTime(visit.checked_in_at)], ["Catatan Beauty Consultant", intake?.state === "sent" ? "Sudah dikirim" : "Belum dikirim"], ["Dokter pemeriksa", exam ? <PersonName key="d" name={exam.author_name} role="Dokter" /> : "Belum ada"]]}
        secondary={visitLinks(d.role, visit.id, patient.id, "pemeriksaan")}
        actionSlot={!exam && !visit.closed && d.isDoctor ? <OpenExam ctx={d.ctx} visit={visit.id} label={patient.name} /> : undefined} />
      {d.unlicensed && <UnlicensedNote />}
      <div className="grid min-w-0 gap-3" role="group" aria-label="Peringatan dan rencana aktif">
        {/* The one red box of the page while an allergy or a pregnancy stands (never folded, never below the fold). */}
        <div className={ALERT_PAIR}>
        <div className={`flex min-w-0 flex-wrap content-start items-center gap-2 ${alarm ? CLINICAL_ALERT : CLINICAL_CALM}`}>
        {cautions.length === 0 && <StatusBadge tone="neutral">Tidak ada alergi tercatat</StatusBadge>}
        {/* A value that only says "no allergy" is shown as stated, in the neutral tone: red is kept for a real allergy. */}
        {cautions.map((c) => (
          <StatusBadge key={c.fact_id} tone={isNegated(c.value) ? "neutral" : "danger"} className={isNegated(c.value) ? alertBadge : RED_BADGE}>
            {`Alergi: ${c.value}${c.provenance === "clinician_verified" ? " (diverifikasi)" : " (belum diverifikasi)"}`}
          </StatusBadge>
        ))}
        {open.map((f) => <StatusBadge key={`q${f.id}`} tone="warning" className={alertBadge}>{`Tanyakan lagi: ${FACT_LABEL[f.kind].toLowerCase()} (pasien tidak tahu)`}</StatusBadge>)}
        {pregnancy.map((f) => (
          <StatusBadge key={f.id} tone="danger" className={RED_BADGE}>{`Kehamilan / menyusui: ${f.value}${f.prior ? " (kunjungan lalu)" : ""}`}</StatusBadge>
        ))}
        {conditions.map((f) => (
          <StatusBadge key={f.id} tone="warning" className={alertBadge}>{`Kondisi kesehatan: ${f.value}${f.prior ? " (kunjungan lalu)" : ""}`}</StatusBadge>
        ))}
        {/* Rules 108, 109 (0218): a doctor of the branch decides on each standing allergy here, with or without an intake, before or after the
            signature, and records one the patient mentions now. */}
        {d.isDoctor && <AllergyDecisions {...here} patient={patient.name} items={cautions.map((c) => ({ fact_id: c.fact_id, value: c.value, shown: c.shown, verified: c.provenance === "clinician_verified",
          source: `${c.reported_as ? `dicatat ${REPORTER[c.reported_as]}` : "dari catatan Beauty Consultant"} ${date(c.sent_at)}` }))} />}
        {d.isDoctor && <AddAllergy {...here} doctor />}
        {ids && editable && <ClearedAllergies ids={ids} items={d.sheet.cleared_allergies} />}
        </div>
        {!visit.closed && d.role !== "records_officer" && <Suspense fallback={<MedicinesLoading />}><CurrentMedicines visit={visit.id} /></Suspense>}
        </div>
        {d.isDoctor && <Suspense fallback={null}><DepositStop ctx={d.ctx} visit={visit.id} closed={visit.closed} /></Suspense>}
        {(plans.length > 0 || d.isDoctor || absent) && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        {plans.map((p) => <StatusBadge key={p.id} tone="success" className={alertBadge}>{`Rencana aktif: ${p.title}`}</StatusBadge>)}
        {/* Sessions left and expiry of the patient's packages (rank 8): no price or paid share is in this answer. */}
        {d.isDoctor && d.packages === null && <p className={`${muted} basis-full`}>Sisa sesi paket belum bisa dibaca.</p>}
        {d.packages && d.packages.length > 0 && (
          <ul aria-label="Paket pasien" className={`${muted} grid basis-full list-none gap-0.5 p-0 [overflow-wrap:anywhere]`}>{d.packages.map((p) => <li key={p.id}>{packageLine(p)}</li>)}</ul>
        )}
        {absent && <p className={muted}>{absent}</p>}
        </div>}
      </div>
      {/* By the content column, not the viewport (em is the body's 14 px). From t3 (60em; a 1024 px screen with the menu as a rail has 64) the plan
          stands beside the examination. Three panes from 74em (1036 px): the sheet keeps 500 px between 220 and 300; from 84em the side panes are
          240 and 320 (H-23, NAV-7), from t5 (104em) 20 and 26em, the examination takes the rest. A side pane stays in view while the sheet scrolls. */}
      <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 ${panes}`}>
        {history && <Section as="aside" id="riwayat-h" title="Riwayat" description={`${earlier.length} kunjungan`} className={cn("hidden self-start @min-[74em]:px-[16px] @t4/page:px-[16px] @t5/page:px-[24px] @min-[74em]:row-span-2 @min-[74em]:grid", STICKY_PANE)}>{timeline}</Section>}
        <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4", beside && "@min-[60em]:row-span-2")}>
          {history && <Disclosure summary={`Riwayat (${earlier.length} kunjungan)`} tone="heading" className={`${fold} @min-[74em]:hidden`}>
            <div className="pb-2 pt-1">{timeline}</div>
          </Disclosure>}
          <Section id="intake-h" title="Catatan Beauty Consultant" description={intake?.state === "sent" ? <>Dicatat oleh <PersonName name={intake.author_name} role="Beauty Consultant" />{intake.sent_at ? ` · ${dateTime(intake.sent_at)}` : ""}</> : undefined}>
            {!intake || intake.state !== "sent" ? <p className={muted}>Beauty Consultant belum mengirim catatan.</p> : (
              <div className="grid min-w-0 gap-3">
                <p className="m-0 [overflow-wrap:anywhere]"><strong>Keluhan:</strong> {intake.complaint}</p>
                {intake.observation && intake.observation.chips.length > 0 && <p className="m-0"><strong>Observasi Kulit:</strong> {intake.observation.chips.map((c) => CHIP_LABEL[c] ?? c.replaceAll("_", " ")).join(", ")}{intake.observation.note ? ` · ${intake.observation.note}` : ""}</p>}
                {intake.facts.length === 0 ? <p className={muted}>Tidak ada alergi, obat, atau kehamilan yang dicatat.</p> : (
                  <ul className="m-0 grid min-w-0 list-none gap-3 p-0" aria-label="Catatan yang perlu diverifikasi">
                    {intake.facts.map((f) => (
                      <li key={f.id} className="grid min-w-0 gap-2 border-t border-border pt-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="min-w-0 [overflow-wrap:anywhere]"><strong>{FACT_LABEL[f.kind]}:</strong> {f.value}{f.prior ? " (kunjungan lalu)" : ""}</span>
                          {f.verification ? (
                            <StatusBadge tone="success" className={alertBadge}>{f.verification.decision === "confirmed" ? "Benar" : `Dikoreksi: ${f.verification.corrected_value}`}</StatusBadge>
                          ) : <StatusBadge tone="warning">Belum diverifikasi</StatusBadge>}
                        </div>
                        {ids && editable && (cautions.some((c) => c.fact_id === f.id)
                          ? <p className={muted}>Verifikasi, koreksi atau hapus alergi ini di kotak peringatan di atas.</p>
                          : <VerifyFact ids={ids} fact={f} label={FACT_LABEL[f.kind]} />)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Section>
          <Section id="periksa-h" title="Pemeriksaan" description={editable ? `Simpan dulu, lalu tanda tangani di bagian Langkah berikutnya.${visit.closed ? " Kunjungan sudah ditutup: yang Anda ubah sekarang ditandai sebagai ditulis setelahnya." : ""}` : undefined}>
            {!exam && (visit.closed ? <p className={muted}>Kunjungan sudah selesai tanpa pemeriksaan.</p>
              : d.isDoctor ? <p className={muted}>Belum dimulai. Tekan Mulai Pemeriksaan di bagian atas halaman.</p>
              : <><p className={muted}>Pemeriksaan belum dimulai dokter.</p>{d.alsoDoctor && <AsDoctor />}</>)}
            {exam && addedLater(exam.added_after_close) && <p className={muted}>{addedLater(exam.added_after_close)}</p>}
            {exam && ids && editable && <SoapForm key={exam.author_id} ids={ids} exam={exam} />}
            {exam && !editable && examBadge && <div className="grid min-w-0 gap-3">
              <StatusBadge tone={examBadge.tone} className={`${alertBadge} justify-self-start`}>{examBadge.label}</StatusBadge>
              {pending && <StatusBadge tone="warning" className={`${alertBadge} justify-self-start`}>Koreksi lama menunggu keputusan</StatusBadge>}
              <ReadOnlyExam exam={exam} />
              {d.record && <Addenda addenda={d.record.addenda ?? []} />}
            </div>}
            {exam && <DraftCopies copies={exam.copies} />}
            {exam && ids && (d.isDoctor || d.role === "facility_head") && (
              <div className={`${PART} empty:hidden has-[>:empty:only-child]:hidden`}>
                <MoveExam ctx={d.ctx} visit={visit.id} exam={exam.id} from={exam.author_id} fromName={exam.author_name} patient={patient.name} move={move} doctors={others} />
                {noMove && <p className={muted}>{noMove}</p>}
              </div>
            )}
            {correctable && ids && (
              <Disclosure summary="Koreksi rekam medis" className="border-t border-border pt-2"><div className="grid min-w-0 gap-4 pb-2 pt-1">
                <p className={muted}>Koreksi bisa dibuat dalam 2×24 jam sejak ditandatangani dan disimpan sebagai versi baru. Versi lama tetap terbaca. Setelah itu hanya bisa menambah adendum.</p>
                <SoapForm ids={ids} exam={exam} correct />
              </div></Disclosure>
            )}
            {addable && ids && (
              <Disclosure summary="Tambah Adendum" className="border-t border-border pt-2"><div className="grid min-w-0 gap-4 pb-2 pt-1">
                <p className={muted}>{exam.signed_late ? "Pemeriksaan ini ditandatangani setelah hari kunjungan, jadi tidak ada masa koreksi." : "Sudah lewat 2×24 jam sejak ditandatangani, jadi isi klinis tidak dapat diubah (Permenkes 24/2022 Pasal 30)."} Adendum adalah catatan tambahan yang Anda tandatangani. Isi aslinya tidak berubah.</p>
                <AddendumForm ids={ids} />
              </div></Disclosure>
            )}
            {d.record && <Versions record={d.record} />}
          </Section>
          {exam && ids && asked.length > 0 && (
            <Section id="keselamatan-h" title="Pertanyaan keselamatan" description="Tanyakan sebelum tindakan. Jawaban tidak menahan tindakan; dokter yang memutuskan.">
              <SafetyForm key={exam.author_id} ctx={d.ctx} visit={visit.id} exam={exam.id} questions={asked} stored={exam.safety_answers} today={todayIso()} allergies={cautions.filter((c) => !isNegated(c.value)).map((c) => c.value)} />
            </Section>
          )}
          {exam && ids && (
            <Section id="peta-h" title="Peta Wajah & Tubuh">
              <FaceMap ids={ids} marks={exam.marks} catalog={d.catalog} editable={editable} />
              <Suspense fallback={null}><PastSessions ctx={d.ctx} visit={visit.id} exam={editable ? exam.id : undefined} /></Suspense>
            </Section>
          )}
          {exam?.state === "signed" && <Suspense fallback={null}><DoneOnVisit visit={visit.id} patient={patient.id} /></Suspense>}
          <Section id="foto-h" title="Foto & Bandingkan">
            <Suspense fallback={<LoadingList rows={2} label="Memuat foto" />}>
              <MediaPanel patientId={patient.id} visit={{ id: visit.id, branchId: visit.branch_id, open: !visit.closed }} path={`/pemeriksaan/${visit.id}`} />
            </Suspense>
          </Section>
          {exam && d.isDoctor && (
            <Section id="resep-h" title="Resep">
              {d.prescriptions ? (
                <ResepPanel ctx={d.ctx} visit={visit.id} prescriptions={d.prescriptions} catalog={d.catalog} canWrite={own && !visit.closed} allergies={cautions.map((c) => c.value)}
                  planVersions={plans.flatMap((p) => p.items.filter((i) => i.kind === "product").map((i) => i.version_id))} />
              ) : <p className={muted}>Resep tidak dapat dimuat saat ini. Muat ulang halaman.</p>}
            </Section>
          )}
        </div>
        {planned && <Section as="aside" id="rencana-h" title="Rencana Perawatan" className={cn("self-start @t4/page:px-[16px] @t5/page:px-[24px]", !beside && `@min-[60em]:row-span-2 ${PLAN_STAYS}`)}>
          {!visit.closed && <Suspense fallback={null}><MinorNote visit={visit.id} /></Suspense>}
          {plans.length === 0 && <p className={muted}>Belum ada rencana aktif.</p>}
          {d.isDoctor && !visit.closed && <Suspense fallback={null}><PlanAdvice visit={visit.id} items={plans.flatMap((x) => x.items.filter((i) => i.kind === "service" && !i.refused).map((i) => ({ id: i.id, name: i.name })))} /></Suspense>}
          {plans.map((p) => {
            // The consent requirement per plan (17:130); only a plan with items needs one.
            const consent = d.consents && p.items.length > 0 && d.consents[p.id] ? CONSENT_STATE[d.consents[p.id]] : undefined;
            return ids ? <PlanCard key={p.id} ids={ids} plan={p} catalog={d.catalog} editable={planning} consent={consent} />
              : <PlanCard key={p.id} ids={{ ctx: d.ctx, visit: visit.id, exam: visit.id }} plan={p} catalog={d.catalog} editable={false} consent={consent} />;
          })}
          {d.consents && plans.some((p) => p.items.length > 0) && (
            <Button asChild variant="outline"><Link href={`/persetujuan-tindakan/${visit.id}?dari=/pemeriksaan/${visit.id}`} className="no-underline"><Signature aria-hidden="true" />Buka Persetujuan Tindakan</Link></Button>
          )}
          {ids && planning && <NewPlan ids={ids} />}
        </Section>}
        {/* After the plan in the DOM (HYG-AUDIT-86, UIA-02): in one column the doctor meets the plan before the sign, which locks it;
            in three panes the step sits under the middle pane (row 2; the side panes span both rows). */}
        {exam && (
          <Section id="lanjut-h" title="Langkah berikutnya" className={cn("self-start", beside ? `@min-[60em]:col-start-[-2] @t4/page:px-[16px] @t5/page:px-[24px] ${PLAN_STAYS}` : history && "@min-[74em]:col-start-2")}
            action={letters && (
              <Button asChild variant="outline" size="sm"><Link href={`/templat/surat/baru?visit=${visit.id}`} className="no-underline"><FileText aria-hidden="true" />Buat Surat</Link></Button>
            )}>
            {kasir === null
              ? <><p className={muted}>Centang yang diambil pasien dan sesuaikan jumlahnya, lalu kirim ke Kasir.</p><SendToKasir ctx={d.ctx} visit={visit.id} plans={plans} /></>
              : kasir && <p className={muted}>{kasir}</p>}
            {exam.state === "signed" ? (
              <>
                <p className={muted}>{`${visit.closed ? "Kunjungan sudah selesai. " : ""}Pemeriksaan sudah ditandatangani dan terkunci; ${exam.signed_late ? "ditandatangani setelah hari kunjungan, jadi perubahan hanya lewat adendum." : "perubahan lewat koreksi dalam 2×24 jam, setelah itu lewat adendum."}`}</p>
                {!visit.closed && <Suspense fallback={null}><BeforeStart visit={visit.id} role={d.role} held={plans.flatMap((p) => p.items.filter((i) => i.held).map((i) => i.id))} /></Suspense>}
              </>
            ) : exam.state === "unfinished" ? (
              <p className={muted}>Pemeriksaan ditutup sebagai tidak diselesaikan. Isinya tetap terbaca, tanpa tanda tangan.</p>
            ) : editable && ids ? (
              <>
                <ul className="m-0 grid min-w-0 list-disc gap-1 pl-5 text-sm" aria-label="Sebelum menandatangani">
                  <li>{planItems === 0 ? "Belum ada item rencana perawatan." : `Rencana perawatan: ${planItems} item dalam ${plans.filter((p) => p.items.length > 0).length} rencana.`}</li>
                  {unverified > 0 && <li>{`${unverified} catatan Beauty Consultant belum diverifikasi.`}</li>}
                  {unanswered > 0 && <li>{`${unanswered} pertanyaan keselamatan belum terjawab.`}</li>}
                  {visit.past_day && <li>Hari kunjungan sudah lewat: setelah ditandatangani tidak ada masa koreksi, hanya adendum.</li>}
                </ul>
                <SignExam ids={ids} parts={exam.shown_parts} items={planItems} late={visit.past_day} closed={visit.closed} />
              </>
            ) : (
              <p className={muted}>{`Menunggu tanda tangan dokter pemeriksa.${visit.closed ? "" : " Tindakan baru bisa dimulai di Ruang Tindakan setelah ditandatangani."}`}</p>
            )}
          </Section>
        )}
      </div>
    </>
  );
}

export default function LembarPemeriksaanPage({ params }: { params: Promise<{ visitId: string }> }) {
  return (
    <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* H-23 / NAV-7: the sidebar starts as the 48 px rail below 1440 px on this workspace. */}
      <FocusMode />
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
