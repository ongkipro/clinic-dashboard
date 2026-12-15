// Lembar Pemeriksaan (UX-8, 19:87–90, PR-10, CLIN-004, CLIN-012; T-052): one visit on one screen. Header with
// the patient (age), allergy and pregnancy alerts and active plans; at ≥ 1180 px three panes (Riwayat timeline ·
// examination · plans), below that a "Riwayat" disclosure (the forms stay mounted). The examination: today's
// intake with Benar / Koreksi per fact, SOAP with a template, vitals and ICD-10, the face & body map with a dose
// per point; plans in parallel with live prices and their consent state. A signed examination (T-053) is
// read-only with the locked badge and its version; Tanda Tangani asks for the TOTP step-up (D-01, DEC-138); within 2x24 h of
// signing the author corrects it as a new version, afterwards a doctor adds a signed addendum under it (HYG-AUDIT-55, 0169,
// Permenkes 24/2022 Pasal 30(6)); every version and addendum stays readable (D-03, PR-13). Later parts are shown
// with their state, not dead buttons. Foto & Bandingkan (HYG-AUDIT-43): the patient's photos by angle across visits, Ambil Foto for the
// doctor on this open visit, Bandingkan with plain warnings (_media/panel.tsx). Kirim ke Kasir (HYG-AUDIT-22): on a visit without a BC
// the examining doctor confirms the selection after signing (selection_confirm, as the BC does). Resep (D-06): the examining doctor
// drafts and signs the visit's prescription with the same step-up; a signed one is locked.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FocusMode } from "../../../../components/shell/shell";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { Mark, Sheet } from "../../../../modules/clinical/exam/exam";
import type { RecordAddendum, RecordContent, SignedRecord } from "../../../../modules/clinical/records/records";
import { CHIP_LABEL } from "../../pendampingan/labels";
import { CONSENT_STATE } from "../../persetujuan-tindakan/labels";
import { loadSheet } from "../data";
import { AddendumForm, FaceMap, NewPlan, OpenExam, PlanCard, SendToKasir, SignExam, SoapForm, VerifyFact } from "../forms";
import { MediaPanel } from "../_media/panel";
import { ResepPanel } from "../resep";
import { ageAt, FACT_LABEL, formatDose, formatVital, ICD10, isNegated, SECTION_LABEL, TEMPLATE_FIELDS, TEMPLATE_LABEL, UNIT_LABEL, VITALS } from "../labels";

export const metadata: Metadata = { title: "Lembar Pemeriksaan — Clinic Dashboard" };

const date = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const dateTime = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
const muted = "m-0 text-sm text-muted-foreground";
// Alert badges carry clinical text of any length: they wrap inside the badge (StatusBadge is nowrap by default).
const alertBadge = "max-w-full items-start whitespace-normal text-left [overflow-wrap:anywhere]";
const h2 = "m-0 text-base font-semibold text-foreground";
const card = "grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";

function Timeline({ earlier }: { earlier: Sheet["earlier"] }) {
  if (earlier.length === 0) return <p className={muted}>Belum ada kunjungan sebelumnya.</p>;
  return (
    <ol className="m-0 grid min-w-0 list-none gap-3 p-0" aria-label="Kunjungan sebelumnya">
      {earlier.map((x) => (
        <li key={x.visit_id} className="grid min-w-0 gap-0.5 border-l-2 border-[var(--separator)] pl-3">
          <span className="font-semibold">{date(x.checked_in_at)} <span className={muted}>· {x.branch_name}</span></span>
          {x.complaint && <span className="[overflow-wrap:anywhere]">Keluhan: {x.complaint}</span>}
          {x.assessment && <span className="[overflow-wrap:anywhere]">Asesmen: {x.assessment}</span>}
          {x.icd10_codes && x.icd10_codes.length > 0 && <span className={muted}>{x.icd10_codes.join(", ")}</span>}
          {x.author_name && <span className={muted}>Diperiksa {x.author_name}</span>}
        </li>
      ))}
    </ol>
  );
}

type Content = Pick<RecordContent, "subjective" | "objective" | "assessment" | "plan_note" | "template_key" | "template_values" | "vitals" | "icd10_codes">;
function ReadOnlyExam({ exam }: { exam: Content & { marks?: Mark[] } }) {
  const tpl = exam.template_key;
  return (
    <div className="grid min-w-0 gap-2">
      {tpl && <p className="m-0"><strong>Templat:</strong> {TEMPLATE_LABEL[tpl]} · {TEMPLATE_FIELDS[tpl].filter((f) => exam.template_values[f.key]).map((f) => `${f.label} ${exam.template_values[f.key]}`).join(", ")}</p>}
      {(Object.keys(SECTION_LABEL) as (keyof typeof SECTION_LABEL)[]).filter((k) => exam[k]).map((k) => (
        <p key={k} className="m-0 [overflow-wrap:anywhere]"><strong>{SECTION_LABEL[k]}:</strong> {exam[k]}</p>
      ))}
      {Object.keys(exam.vitals).length > 0 && <p className="m-0 tabular-nums"><strong>Tanda vital:</strong> {VITALS.filter((v) => exam.vitals[v.key] != null).map((v) => `${v.label} ${formatVital(v.key, exam.vitals[v.key])} ${v.unit}`).join(" · ")}</p>}
      {exam.icd10_codes.length > 0 && <p className="m-0"><strong>ICD-10:</strong> {exam.icd10_codes.map((c) => `${c} ${ICD10.find((x) => x[0] === c)?.[1] ?? ""}`).join(", ")}</p>}
      {exam.marks && exam.marks.length > 0 && <p className="m-0"><strong>Peta:</strong> {exam.marks.length} titik{exam.marks.some((m) => m.dose_micro != null) ? ` (${exam.marks.filter((m) => m.dose_micro != null).map((m) => `${formatDose(m.dose_micro!)} ${UNIT_LABEL[m.dose_unit!]}`).join(", ")})` : ""}</p>}
    </div>
  );
}

// Adendum (0169): after the signed content, oldest first, each with its author, time, reason and signature hash.
function Addenda({ addenda }: { addenda: RecordAddendum[] }) {
  if (addenda.length === 0) return null;
  return (
    <section aria-labelledby="adendum-h" className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
      <h3 id="adendum-h" className="m-0 text-base font-semibold text-foreground">Adendum</h3>
      <ol className="m-0 grid min-w-0 list-none gap-3 p-0">
        {addenda.map((a) => (
          <li key={a.id} className="grid min-w-0 gap-1">
            <span className="font-semibold">{`Adendum ${a.seq} · ${a.author_name}`} <span className="text-sm font-normal text-muted-foreground">{dateTime(a.created_at)}</span></span>
            <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{a.body}</p>
            <p className={`${muted} [overflow-wrap:anywhere]`}>{`Alasan: ${a.reason} · ditandatangani · sidik ${a.content_hash.slice(0, 12)}`}</p>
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
    <section aria-labelledby="versi-h" className={card}>
      <h3 id="versi-h" className="m-0 text-base font-semibold text-foreground">Riwayat versi</h3>
      <ol className="m-0 grid min-w-0 list-none gap-2 p-0">
        {[...record.versions].reverse().map((v) => (
          <li key={v.id} className="grid min-w-0 gap-1 border-t border-[var(--separator)] pt-2 first:border-t-0 first:pt-0">
            <details className="min-w-0">
              <summary className="flex min-h-[44px] cursor-pointer flex-wrap items-center gap-x-2 font-semibold">
                {`Versi ${v.version} · ${v.kind === "original" ? "asli" : `koreksi${v.approval_id ? " (disetujui)" : ""}`}`}
                <span className="text-sm font-normal text-muted-foreground">{dateTime(v.created_at)}</span>
              </summary>
              <div className="grid min-w-0 gap-2 pt-1">
                {v.reason && <p className="m-0 [overflow-wrap:anywhere]"><strong>Alasan:</strong> {v.reason}</p>}
                <ReadOnlyExam exam={v.content} />
              </div>
            </details>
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
  if (d.kind === "forbidden") return <PermissionState object="lembar pemeriksaan" />;
  if (d.kind === "not-found") notFound();
  const { visit, patient, cautions, intake, examination: exam, earlier, plans } = d.sheet;
  const own = !!exam && d.isDoctor && exam.author_id === d.staffId;
  // Only the author's draft on an open visit is editable: a signed examination is locked for everyone (PR-13). The
  // author signs a draft after the visit closed too (record_sign) and corrects a signed one (record_correct).
  const editable = own && exam.state === "draft" && !visit.closed;
  const signable = own && exam.state === "draft";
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
  const age = ageAt(patient.birth_date, visit.checked_in_at);
  // Pregnancy / breastfeeding (danger, 10:71) and health conditions (caution) stated in the intake, or in a prior fact
  // the BC reviewed, with the doctor's correction; an answer that only says "no" is not an alert.
  const stated = (kind: string) => (intake?.state === "sent" ? intake.facts : [])
    .filter((f) => f.kind === kind)
    .map((f) => ({ id: f.id, value: f.verification?.corrected_value ?? f.value, prior: f.prior }))
    .filter((f) => !isNegated(f.value));
  const pregnancy = stated("pregnancy");
  const conditions = stated("condition");
  const examBadge = !exam ? null
    : exam.state === "signed" ? { tone: "locked" as const, label: `Ditandatangani · versi ${exam.version} · ${dateTime(exam.signed_at)}` }
    : d.isDoctor && exam.author_id !== d.staffId ? { tone: "neutral" as const, label: `Diperiksa ${exam.author_name} · draf` }
    : { tone: "neutral" as const, label: "Draf pemeriksaan" };
  // The examining doctor writes the letter of this visit (19:92; the letter page refuses anyone else).
  const letters = d.isDoctor && exam?.author_id === d.staffId;
  // Kirim ke Kasir (HYG-AUDIT-22; 19:87, C-01): the BC's Diskusi Pilihan rule (signed, open visit, nothing chosen yet),
  // on a visit no BC accompanies (no intake opened): with a BC the BC confirms, so the guiding BC stays attributed.
  // selection_confirm enforces the same rules for a doctor (0156); this only chooses what the sheet shows.
  // lazy: a BC who accompanies the visit but has not opened the intake yet cannot be told apart from "no BC" (no
  // check-in marker exists); the doctor's confirmation then leaves the closing BC empty, repaired with
  // commission_attribute_sale. Upgrade: a "tanpa BC" marker at check-in (owner decision, see S5-clinical report).
  const chosen = d.selection === "done" || d.selection === "not_needed";
  const kasir = !exam || exam.state !== "signed" ? "Kirim ke Kasir tersedia setelah pemeriksaan ditandatangani."
    : chosen ? "Pilihan sudah dikonfirmasi. Kunjungan menunggu di Kasir ▸ Siap ditagih."
    : visit.closed ? "Kunjungan sudah selesai."
    : intake ? "Pilihan pasien dikonfirmasi BC pendamping di Pendampingan, lalu dikirim ke Kasir."
    : !own ? "Dokter pemeriksa mengirim pilihan pasien ke Kasir."
    : !plans.some((p) => p.items.length > 0) ? "Belum ada item di rencana perawatan untuk dikirim ke Kasir."
    : !plans.some((p) => p.items.some((i) => i.kind === "service" || i.kind === "product")) ? "Rencana hanya berisi paket; paket dibeli langsung di Kasir."
    : null;
  return (
    <>
      <PageTitle title={patient.name} subtitle={[patient.mrn, age != null ? `${age} tahun` : "", exam ? `Dokter pemeriksa ${exam.author_name}` : ""].filter(Boolean).join(" · ")} />
      <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-[var(--radius-group)] border border-border bg-card px-4 py-3 shadow-xs" aria-label="Peringatan dan rencana aktif">
        {cautions.length === 0 && <StatusBadge tone="neutral">Tidak ada alergi tercatat</StatusBadge>}
        {/* A value that only says "no allergy" is shown as stated, in the neutral tone: red is kept for a real allergy. */}
        {cautions.map((c) => (
          <StatusBadge key={c.fact_id} tone={isNegated(c.value) ? "neutral" : "danger"} className={alertBadge}>
            {`Alergi: ${c.value}${c.provenance === "clinician_verified" ? " (diverifikasi)" : " (belum diverifikasi)"}`}
          </StatusBadge>
        ))}
        {/* An allergy recorded at an earlier visit and not reviewed in today's intake: the examining doctor verifies,
            corrects or clears it here (intake_verify accepts any shown caution fact, 0149). Several can show, so each
            row names its allergy (visible and as the group name): a decision never lands on the wrong one. */}
        {ids && editable && cautions.filter((c) => !intake?.facts.some((f) => f.id === c.fact_id)).map((c) => (
          <div key={`v${c.fact_id}`} role="group" aria-label={`Alergi kunjungan lalu: ${c.value}`} className="grid min-w-0 basis-full gap-1">
            <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Alergi kunjungan lalu: ${c.value}`}</p>
            <VerifyFact ids={ids} label="Alergi" fact={{ id: c.fact_id, kind: "allergy", value: c.value, provenance: c.provenance, prior: true, verification: null }} />
          </div>
        ))}
        {pregnancy.map((f) => (
          <StatusBadge key={f.id} tone="danger" className={alertBadge}>{`Kehamilan / menyusui: ${f.value}${f.prior ? " (kunjungan lalu)" : ""}`}</StatusBadge>
        ))}
        {conditions.map((f) => (
          <StatusBadge key={f.id} tone="warning" className={alertBadge}>{`Kondisi kesehatan: ${f.value}${f.prior ? " (kunjungan lalu)" : ""}`}</StatusBadge>
        ))}
        {plans.map((p) => <StatusBadge key={p.id} tone="success" className={alertBadge}>{`Rencana aktif: ${p.title}`}</StatusBadge>)}
      </div>
      {/* Three panes when the content column (not the viewport) leaves the sheet ≥ 480 px: 240 + 320 + 2 × 20 gap +
          480 = 1080 px; the container query's em is the body's 14 px, so 77em = 1078 px (H-23, NAV-7). */}
      <div className="grid min-w-0 gap-5 @min-[77em]:grid-cols-[240px_minmax(0,1fr)_320px] @min-[77em]:grid-rows-[auto_1fr]">
        <aside aria-labelledby="riwayat-h" className="hidden min-w-0 content-start gap-3 @min-[77em]:row-span-2 @min-[77em]:grid">
          <h2 id="riwayat-h" className={h2}>Riwayat</h2>
          {timeline}
        </aside>
        <div className="grid min-w-0 content-start gap-5">
          <details className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-3 shadow-xs @min-[77em]:hidden">
            <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Riwayat ({earlier.length} kunjungan)</summary>
            <div className="pt-2">{timeline}</div>
          </details>
          <section aria-labelledby="intake-h" className="grid min-w-0 gap-3">
            <h2 id="intake-h" className={h2}>Intake dari BC</h2>
            {!intake || intake.state !== "sent" ? <p className={muted}>Intake belum dikirim BC.</p> : (
              <div className={card}>
                <p className="m-0 [overflow-wrap:anywhere]"><strong>Keluhan:</strong> {intake.complaint}</p>
                <p className={muted}>{`Dicatat oleh ${intake.author_name}${intake.sent_at ? ` · ${dateTime(intake.sent_at)}` : ""}`}</p>
                {intake.observation && intake.observation.chips.length > 0 && <p className="m-0"><strong>Observasi Kulit:</strong> {intake.observation.chips.map((c) => CHIP_LABEL[c] ?? c.replaceAll("_", " ")).join(", ")}{intake.observation.note ? ` · ${intake.observation.note}` : ""}</p>}
                {intake.facts.length === 0 ? <p className={muted}>Tidak ada fakta baru.</p> : (
                  <ul className="m-0 grid min-w-0 list-none gap-3 p-0" aria-label="Fakta intake">
                    {intake.facts.map((f) => (
                      <li key={f.id} className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="min-w-0 grow basis-[12rem] [overflow-wrap:anywhere]"><strong>{FACT_LABEL[f.kind]}:</strong> {f.value}{f.prior ? " (kunjungan lalu)" : ""}</span>
                          {f.verification ? (
                            <StatusBadge tone="success" className={alertBadge}>{f.verification.decision === "confirmed" ? "Benar" : `Dikoreksi: ${f.verification.corrected_value}`}</StatusBadge>
                          ) : <StatusBadge tone="warning">Belum diverifikasi</StatusBadge>}
                        </div>
                        {ids && editable && <VerifyFact ids={ids} fact={f} label={FACT_LABEL[f.kind]} />}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
          <section aria-labelledby="foto-h" className="grid min-w-0 gap-2">
            <h2 id="foto-h" className={h2}>Foto & Bandingkan</h2>
            <Suspense fallback={<LoadingList rows={2} label="Memuat foto" />}>
              <MediaPanel patientId={patient.id} visit={{ id: visit.id, branchId: visit.branch_id, open: !visit.closed }} path={`/pemeriksaan/${visit.id}`} />
            </Suspense>
          </section>
          <section aria-labelledby="periksa-h" className="grid min-w-0 gap-3">
            <h2 id="periksa-h" className={h2}>Pemeriksaan</h2>
            {!exam && (visit.closed ? <p className={muted}>Kunjungan sudah selesai tanpa pemeriksaan.</p>
              : d.isDoctor ? <OpenExam ctx={d.ctx} visit={visit.id} label={patient.name} />
              : <p className={muted}>Pemeriksaan belum dimulai dokter.</p>)}
            {exam && ids && editable && <div className={card}><SoapForm ids={ids} exam={exam} /></div>}
            {exam && !editable && examBadge && <div className={card}>
              <StatusBadge tone={examBadge.tone} className={`${alertBadge} justify-self-start`}>{examBadge.label}</StatusBadge>
              {pending && <StatusBadge tone="warning" className={`${alertBadge} justify-self-start`}>Koreksi lama menunggu keputusan</StatusBadge>}
              <ReadOnlyExam exam={exam} />
              {d.record && <Addenda addenda={d.record.addenda ?? []} />}
            </div>}
            {correctable && ids && (
              <details className={card}>
                <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Koreksi rekam medis</summary>
                <p className={muted}>Dalam 2×24 jam sejak ditandatangani, koreksi menjadi versi baru dengan alasannya. Setelah itu isi klinis terkunci; tambahkan adendum bertanda tangan. Versi dan adendum tetap dapat dibaca.</p>
                <SoapForm ids={ids} exam={exam} correct />
              </details>
            )}
            {addable && ids && (
              <details className={card}>
                <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Tambah Adendum</summary>
                <p className={muted}>Sudah lewat 2×24 jam sejak ditandatangani, jadi isi klinis tidak dapat diubah (Permenkes 24/2022 Pasal 30). Adendum adalah catatan baru bertanda tangan di bawah rekam medis ini; isi aslinya tetap.</p>
                <AddendumForm ids={ids} />
              </details>
            )}
            {d.record && <Versions record={d.record} />}
          </section>
          {exam && ids && (
            <section aria-labelledby="peta-h" className="grid min-w-0 gap-3">
              <h2 id="peta-h" className={h2}>Peta Wajah & Tubuh</h2>
              <FaceMap ids={ids} marks={exam.marks} catalog={d.catalog} editable={editable} />
            </section>
          )}
          {exam && d.isDoctor && (
            <section aria-labelledby="resep-h" className="grid min-w-0 gap-3">
              <h2 id="resep-h" className={h2}>Resep</h2>
              {d.prescriptions ? (
                <ResepPanel ctx={d.ctx} visit={visit.id} prescriptions={d.prescriptions} catalog={d.catalog} canWrite={own && !visit.closed}
                  planVersions={plans.flatMap((p) => p.items.filter((i) => i.kind === "product").map((i) => i.version_id))} />
              ) : <p className={muted}>Resep tidak dapat dimuat saat ini. Muat ulang halaman.</p>}
            </section>
          )}
        </div>
        <aside aria-labelledby="rencana-h" className="grid min-w-0 content-start gap-3 @min-[77em]:row-span-2">
          <h2 id="rencana-h" className={h2}>Rencana Perawatan</h2>
          {plans.length === 0 && <p className={muted}>Belum ada rencana aktif.</p>}
          {plans.map((p) => {
            // The consent requirement per plan (17:130); only a plan with items needs one.
            const consent = d.consents && p.items.length > 0 && d.consents[p.id] ? CONSENT_STATE[d.consents[p.id]] : undefined;
            return ids ? <PlanCard key={p.id} ids={ids} plan={p} catalog={d.catalog} editable={editable} consent={consent} />
              : <PlanCard key={p.id} ids={{ ctx: d.ctx, visit: visit.id, exam: visit.id }} plan={p} catalog={d.catalog} editable={false} consent={consent} />;
          })}
          {d.consents && plans.some((p) => p.items.length > 0) && (
            <Link href={`/persetujuan-tindakan/${visit.id}`} className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Buka Persetujuan Tindakan</Link>
          )}
          {ids && editable && <NewPlan ids={ids} />}
        </aside>
        {/* After the plan in the DOM (HYG-AUDIT-86, UIA-02): in one column the doctor meets the plan before the sign, which locks it;
            in three panes the step sits under the middle pane (row 2; the side panes span both rows). */}
        {exam && (
          <section aria-labelledby="lanjut-h" className={`${card} self-start @min-[77em]:col-start-2`}>
            <h2 id="lanjut-h" className="m-0 text-base font-semibold text-foreground">Langkah berikutnya</h2>
            {letters && (
              <Link href={`/templat/surat/baru?visit=${visit.id}`} className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Buat Surat</Link>
            )}
            {kasir === null
              ? <><p className={muted}>Centang yang diambil pasien dan sesuaikan jumlahnya, lalu kirim ke Kasir.</p><SendToKasir ctx={d.ctx} visit={visit.id} plans={plans} /></>
              : <p className={muted}>{kasir}</p>}
            {exam.state === "signed" ? (
              <p className={muted}>Pemeriksaan sudah ditandatangani dan terkunci; perubahan lewat koreksi dalam 2×24 jam, setelah itu lewat adendum. Tindakan di Ruang Tindakan dapat dimulai.</p>
            ) : signable && ids ? (
              <>
                <ul className="m-0 grid min-w-0 list-disc gap-1 pl-5 text-sm" aria-label="Sebelum menandatangani">
                  <li>{planItems === 0 ? "Belum ada item rencana perawatan." : `Rencana perawatan: ${planItems} item dalam ${plans.filter((p) => p.items.length > 0).length} rencana.`}</li>
                  {unverified > 0 && <li>{`${unverified} fakta intake belum diverifikasi.`}</li>}
                </ul>
                <SignExam ids={ids} items={planItems} />
              </>
            ) : (
              <p className={muted}>Menunggu tanda tangan dokter pemeriksa. Selama belum ditandatangani, tindakan di Ruang Tindakan belum dapat dimulai.</p>
            )}
          </section>
        )}
      </div>
      <Link href="/pemeriksaan" className="inline-flex min-h-[44px] items-center justify-self-start text-[var(--tint)]">Kembali ke antrean</Link>
    </>
  );
}

export default function LembarPemeriksaanPage({ params }: { params: Promise<{ visitId: string }> }) {
  return (
    <main className="@container mx-auto grid w-full max-w-[1280px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* H-23 / NAV-7: the sidebar starts as the 48 px rail below 1440 px on this workspace. */}
      <FocusMode />
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
