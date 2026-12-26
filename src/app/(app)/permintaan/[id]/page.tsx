// One clinical request (UX-27, PR-45; T-056): the card in full — type, patient, plan, the current and proposed item
// with dose (clinical readers), price impact, requester and reason, decision. The prominent Setujui and Tolak with a
// reason for an eligible decider; Batalkan for the requester while pending; the blocked reason otherwise; after an
// approval that opened the consent step, "Buka Persetujuan Tindakan".
import { cn } from "cn";
import { FileSignature } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PersonName } from "../../../../components/templates/person";
import { DetailPage, ListPage } from "../../../../components/templates/templates";
import { visitLinks } from "../../../../components/templates/visit-links";
import { buttonVariants } from "../../../../components/ui/button";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { AllergyAnswer } from "../../pemeriksaan/allergy-answer";
import { CautionBox } from "../../pemeriksaan/section";
import { loadDetail } from "../data";
import { CancelForm, DecideForm } from "../forms";
import { NoBranch } from "../../ruang/no-branch";
import type { Role } from "../../../../auth/policy";
import { CONSENT_READERS, decisionNote, doseText, KIND_LABEL, READERS, roleLabel, rupiah, stateOf, when } from "../labels";

export const metadata: Metadata = { title: "Permintaan Klinis" };

const muted = "m-0 text-sm text-muted-foreground";
const term = "text-xs font-medium text-muted-foreground";
const pair = "grid min-w-0 content-start gap-0.5";
const wide = "@min-[32em]:col-span-2";
const back = { label: "Permintaan Klinis", href: "/permintaan" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadDetail(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Permintaan Klinis" back={back} state={{ kind: "permission", object: "permintaan klinis", page: "/permintaan", roles: [...READERS] as Role[], role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Permintaan Klinis" />;
  if (d.kind === "not-found") notFound();
  const r = d.request;
  const st = stateOf(r);
  // The roles request_json.can_decide admits (0076: doctor, facility head; a nurse is refused until delegation exists, Q-07) keep the
  // card mounted after a decision so the form's result shows; whether THIS reader may decide THIS request is the database's r.can_decide.
  const decider = d.role === "doctor" || d.role === "facility_head";
  const consent = CONSENT_READERS.has(d.role);
  const decision = r.state === "pending" || decider || r.requested_by === d.staffId;
  // who decided, when and why: in the card Keputusan, or in Rincian for a reader who has no such card
  const decided = (
    <>
      {r.decided_at && r.decider_name && (
        <div className={pair}><dt className={term}>Diputuskan</dt><dd className="m-0 text-sm [overflow-wrap:anywhere]"><PersonName name={r.decider_name} role={r.decided_as ? roleLabel(r.decided_as) : undefined} />{`${r.decided_as ? ` (${roleLabel(r.decided_as)})` : ""} · ${when(r.decided_at)}`}</dd></div>
      )}
      {r.full && r.decision_reason && <div className={`${pair} ${wide}`}><dt className={term}>Alasan penolakan</dt><dd className="m-0 text-sm [overflow-wrap:anywhere]">{r.decision_reason}</dd></div>}
    </>
  );
  const told = Boolean(r.decided_at && r.decider_name);
  const details = (
    <div className="@container grid min-w-0 gap-4">
      <dl className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-3 @min-[32em]:grid-cols-2">
        <div className={`${pair} ${wide}`}><dt className={term}>Rencana</dt><dd className="m-0 text-sm [overflow-wrap:anywhere]">{`${r.plan_title}${r.full && r.plan_condition ? ` · ${r.plan_condition}` : ""}`}</dd></div>
        {r.target_name && <div className={pair}><dt className={term}>Item sekarang</dt><dd className="m-0 text-sm">{`${r.target_name} × ${r.target_qty}${r.full ? doseText(r.target_dose_micro, r.target_dose_unit) : ""}`}</dd></div>}
        <div className={pair}>
          <dt className={term}>{r.kind === "addition" ? "Item tambahan" : "Menjadi"}</dt>
          <dd className="m-0 text-sm">{`Tahap ${r.stage} · ${r.item_name} × ${r.qty}${r.full ? doseText(r.dose_micro, r.dose_unit) : ""}`}</dd>
        </div>
        <div className={pair}><dt className={term}>Dampak harga</dt><dd className="m-0 text-sm"><span className="tabular-nums">{rupiah(r.price_impact)}</span> <span className={muted}>(perkiraan; pembayaran di kasir)</span></dd></div>
        <div className={pair}><dt className={term}>Diusulkan</dt><dd className="m-0 text-sm [overflow-wrap:anywhere]"><PersonName name={r.requester_name} role={roleLabel(r.requested_as)} />{` (${roleLabel(r.requested_as)}) · ${when(r.requested_at)}`}</dd></div>
        {r.full && r.reason && <div className={`${pair} ${wide}`}><dt className={term}>Alasan</dt><dd className="m-0 text-sm [overflow-wrap:anywhere]">{r.reason}</dd></div>}
        {!decision && decided}
      </dl>
      {consent && r.state === "approved" && r.consent && r.consent !== "active" && (
        <Link href={`/persetujuan-tindakan/${r.visit_id}?dari=/permintaan/${r.id}`} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}><FileSignature aria-hidden="true" />Buka Persetujuan Tindakan</Link>
      )}
    </div>
  );
  // Kept mounted after a decision or cancellation (the forms show their result; T-054 lesson).
  const deciding = (
    <div className="grid min-w-0 gap-4">
      {r.state === "pending" && !r.visit_open && <BlockedState reason="Kunjungan sudah ditutup" unblock="Permintaan baru dapat diusulkan pada kunjungan berikutnya" />}
      {r.state !== "pending" && <p className={muted}>{r.ended_with_visit ? "Kunjungan ditutup sebelum dokter memutuskan, jadi permintaan ini berakhir. Permintaan baru dapat diusulkan pada kunjungan berikutnya." : `Permintaan ${st.label.toLowerCase()}.`}</p>}
      {told && <dl className="m-0 grid min-w-0 gap-3">{decided}</dl>}
      {r.state === "pending" && r.visit_open && decisionNote(r, decider) === "self" && <p className={muted}>Anda pengaju, jadi tidak dapat memutuskan permintaan sendiri.</p>}
      {r.state === "pending" && r.visit_open && decisionNote(r, decider) === "others" && <p className={muted}>Hanya dokter atau penanggung jawab klinik cabang yang dapat memutuskan permintaan ini.</p>}
      <DecideForm ctx={d.ctx} request={r.id} visit={r.visit_id} prominent open={r.can_decide && r.visit_open} label={KIND_LABEL[r.kind]} consent={consent} />
      <CancelForm ctx={d.ctx} request={r.id} open={r.can_cancel} what={`${KIND_LABEL[r.kind]} untuk ${r.patient_name}`} />
    </div>
  );
  return (
    <DetailPage as="section" avatar title={r.patient_name} back={back} status={st} subtitle={`${r.patient_mrn} · ${KIND_LABEL[r.kind]}`} secondary={visitLinks(d.role, r.visit_id, r.patient_id, "permintaan")}
      sections={[{ id: "rincian", label: "Rincian", content: details }, ...(decision ? [{ id: "keputusan", label: "Keputusan", content: deciding, side: true }] : [])]}>
      {d.cautions !== undefined && <CautionBox cautions={d.cautions} none={<AllergyAnswer patient={r.patient_id} />} unread="Alergi belum dapat ditampilkan · tanyakan ke pasien" />}
    </DetailPage>
  );
}

export default function PermintaanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<LoadingList rows={4} record />}>
      <Body params={params} />
    </Suspense>
  );
}
