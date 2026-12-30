// Cetak Perawatan di Rumah (/ruang/[visitId]/perawatan, GAPS N04 (6)): the aftercare text of each finished treatment of the visit, as the clinical reviewer
// approved it with the service, on one sheet for the patient. No note, no material and no finding. treatment_record writes the audit row.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { formatPhone } from "../../../../../lib/phone";
import { requestContext } from "../../../../../modules/org/context/store";
import { branchContact, phoneHint, withPhone } from "../../clinic-phone";
import { READERS } from "../../labels";
import { NoBranch } from "../../no-branch";
import { loadRecord } from "../../record-sections";
import { controlForPatient, moment } from "../../record-text";

export const metadata: Metadata = { title: "Perawatan di Rumah", robots: { index: false, follow: false } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Props = { params: Promise<{ visitId: string }> };

async function Body({ params }: Props) {
  const { visitId } = await params;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "ok" ? rc.active.context.actingRole : undefined;
  if (!role || !READERS.has(role)) return <PermissionState title="Perawatan di Rumah" object="cetakan perawatan di rumah" roles={[...READERS] as Role[]} role={role} />;
  if (rc.kind === "ok" && !rc.active.context.activeBranchId) return <NoBranch title="Perawatan di Rumah" />;
  const d = UUID.test(visitId) ? await loadRecord(visitId) : null;
  if (!d) notFound();
  const items = d.items.filter((i) => i.aftercare);
  const back = { label: "Ceklis Tindakan", href: `/ruang/${visitId}` };
  const head = { title: "Perawatan di Rumah", subtitle: "Untuk dibawa pasien pulang.", back };
  if (items.length === 0) return <ListPage as="section" {...head} state={{ kind: "empty", message: "Tindakan ini belum punya petunjuk perawatan. Isinya ditulis di Master Layanan.", action: "Kembali ke Ceklis Tindakan", actionHref: back.href }} />;
  const contact = rc.kind === "ok" && rc.active.context.activeBranchId ? await branchContact(rc.active.context.activeBranchId) : null;
  const number = contact?.phone?.trim() ? formatPhone(contact.phone.trim()) : null;
  return (
    <ListPage as="section" {...head} state={{ kind: "rows" }} actionSlot={<PrintButton />}>
      <PrintPreview title="Sebelum diberikan" items={[phoneHint(contact), "Jelaskan isinya sebelum pasien pergi.", "Isinya ditulis pada tiap layanan di Master Layanan.", SAVE_PDF]}>
        <PrintDocument clinic={d.clinic} legal={d.legal} branch={d.branch} address={withPhone(d.address, contact?.phone)} title="Perawatan di Rumah" printedBy={d.reader} printedAt={moment(new Date().toISOString(), d.timezone)}>
          <table><tbody>
            <tr><th scope="row">Pasien</th><td>{`${d.patient}, ${d.mrn}`}</td></tr>
            {items.map((i) => (
              <tr key={i.execution_id}><th scope="row">{`${i.name}, ${moment(i.finished_at, d.timezone)}`}</th><td className="whitespace-pre-wrap [overflow-wrap:anywhere]">{[i.aftercare, controlForPatient(i.control, d.timezone)].filter(Boolean).join("\n\n")}</td></tr>
            ))}
            {number && <tr><th scope="row">Ada keluhan atau pertanyaan</th><td>{`Hubungi klinik di ${number}.`}</td></tr>}
          </tbody></table>
        </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

export default function PerawatanPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Perawatan di Rumah" back={{ label: "Ceklis Tindakan", href: "/ruang" }} /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
