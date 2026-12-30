// The document of one signed consent or refusal (/persetujuan-tindakan/dokumen/[consentId]; GAPS N05.4): the stored text of that version, its signature and
// who took it, to read or print. Never today's template. Opening it is written to the audit log (consent_document, 0248), so no link prefetches it.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { PersonName } from "../../../../../components/templates/person";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { mayOpen } from "../../../../../lib/may-open";
import { consentSignature } from "../../../../../modules/clinical/consent/consent";
import { consentDocument } from "../../../../../modules/clinical/consent/refusal";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { branchContact, phoneHint, withPhone } from "../../../ruang/clinic-phone";
import { moment } from "../../../ruang/record-text";
import { documentState, RELATION_LABEL, roleLabel, SIGNER_LABEL } from "../../labels";

export const metadata: Metadata = { title: "Dokumen Persetujuan", robots: { index: false, follow: false } };
const READERS = new Set<string>(["doctor", "nurse", "therapist", "facility_head", "records_officer"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Props = { params: Promise<{ consentId: string }> };

async function Body({ params }: Props) {
  const { consentId } = await params;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const active = rc.kind === "ok" ? rc.active : null;
  const c = active?.context ?? null;
  if (!active || !c || !READERS.has(c.actingRole)) return <PermissionState title="Dokumen Persetujuan" object="dokumen persetujuan tindakan" roles={[...READERS] as Role[]} role={c?.actingRole} />;
  if (!UUID.test(consentId)) notFound();
  const d = await withTenantContext(await appPool(), c, async (db) => {
    const doc = await consentDocument(db, consentId);
    const signature = await consentSignature(db, consentId);
    const branchId = (await db.query<{ branch_id: string }>(`select branch_id from procedure_consents where id = $1`, [consentId])).rows[0]?.branch_id ?? null;
    return { doc, signature, branchId };
  }).catch((e) => {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return null;
    throw e;
  });
  if (!d) notFound();
  const { doc } = d;
  const contact = d.branchId ? await branchContact(d.branchId) : null;
  const when = (iso: string) => moment(iso, doc.timezone);
  const title = doc.refusal ? "Penolakan Tindakan" : "Persetujuan Tindakan";
  const st = documentState(doc);
  const signer = doc.signer === "guardian" ? `${doc.guardian_name}, ${(RELATION_LABEL[doc.guardian_relation ?? ""] ?? "Wali").toLowerCase()} pasien` : doc.patient.name;
  const visit = `/pemeriksaan/${doc.visit_id}`;
  const back = mayOpen(c.actingRole, "/persetujuan-tindakan") ? { label: "Persetujuan Tindakan", href: `/persetujuan-tindakan/${doc.visit_id}` }
    : mayOpen(c.actingRole, visit) ? { label: "Lembar Pemeriksaan", href: visit } : undefined;
  const facts: [string, React.ReactNode][] = [
    ["Pasien", `${doc.patient.name}, ${doc.patient.mrn}`],
    ["Versi", `${doc.version}, ${st.label.toLowerCase()}`],
    ["Ditandatangani", `${when(doc.captured_at)} oleh ${signer}`],
    ...(doc.refusal ? [] : [["Dijelaskan oleh", doc.explained_by_name && doc.explained_at ? `${doc.explained_by_name}, ${when(doc.explained_at)}` : "Tidak ada konfirmasi dokter yang tercatat"] as [string, string]]),
    // A licensed doctor or nurse beside who explained is the witness (CLINICAL-24, 0276); without a confirmed explanation nobody is.
    [doc.witness ? "Saksi" : "Dicatat oleh", <>{doc.captured_by_name ? <PersonName name={doc.captured_by_name} role={roleLabel(doc.captured_as)} /> : "petugas"}, {roleLabel(doc.captured_as)}</>],
    ...(doc.superseded_at ? [["Digantikan", when(doc.superseded_at)] as [string, string]] : []),
    ...(doc.withdrawn_at ? [[doc.refusal ? "Penolakan berakhir" : "Ditarik", `${when(doc.withdrawn_at)}${doc.withdraw_reason ? `: ${doc.withdraw_reason}` : ""}`] as [string, string]] : []),
  ];
  return (
    <>
      <PageTitle title={title} subtitle={`${doc.patient.name}, ${doc.patient.mrn}`} back={back} status={st} actionSlot={<PrintButton />} />
      <PrintPreview title="Dokumen ini" items={[d.branchId ? phoneHint(contact) : false, "Isi dan tanda tangannya sama seperti saat ditandatangani.", "Setiap pembukaan tercatat di Log Audit.", SAVE_PDF]}>
        <PrintDocument clinic={active.clinic.name} legal={doc.clinic} branch={doc.branch_name} address={withPhone(contact?.address, contact?.phone)} title={title} printedBy={doc.reader_name ?? roleLabel(c.actingRole)} printedAt={when(new Date().toISOString())}>
          <table><tbody>{facts.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td className="[overflow-wrap:anywhere]">{v}</td></tr>)}</tbody></table>
          <div data-consent-text="" className="mt-4 whitespace-pre-wrap [overflow-wrap:anywhere]">{doc.text}</div>
          <figure className="m-0 mt-4 grid max-w-[320px] gap-1 break-inside-avoid">
            {/* eslint-disable-next-line @next/next/no-img-element -- a private image inside the page, never a public address */}
            <img src={`data:image/png;base64,${Buffer.from(d.signature).toString("base64")}`} alt={`Tanda tangan ${SIGNER_LABEL[doc.signer].toLowerCase()}`} className="h-auto w-full" />
            <figcaption>{`${SIGNER_LABEL[doc.signer]}: ${signer}`}</figcaption>
          </figure>
          {doc.withdrawal && (
            <section aria-label="Penarikan tertulis" className="mt-6 grid gap-3 border-t border-border pt-4 break-inside-avoid">
              <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{doc.withdrawal.text}</div>
              {doc.withdrawal.signature ? (
                <figure className="m-0 grid max-w-[320px] gap-1">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a private image inside the page, never a public address */}
                  <img src={`data:image/png;base64,${doc.withdrawal.signature.replace(/\s/g, "")}`} alt="Tanda tangan penarikan" className="h-auto w-full" />
                  <figcaption>{`${SIGNER_LABEL[doc.signer]}: ${signer}`}</figcaption>
                </figure>
              ) : <p className="m-0">{`Tidak ditandatangani: ${doc.withdrawal.unsigned_reason}`}</p>}
              <p className="m-0">{`Dicatat ${doc.withdrawal.recorded_by_name ?? "petugas"}, ${roleLabel(doc.withdrawal.recorded_as)}, ${when(doc.withdrawal.recorded_at)}`}</p>
            </section>
          )}
        </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function DokumenPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}><Body {...p} /></Suspense>
    </main>
  );
}
