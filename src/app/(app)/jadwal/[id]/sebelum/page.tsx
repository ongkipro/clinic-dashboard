// Cetak Petunjuk Sebelum Tindakan (/jadwal/[id]/sebelum): the reviewed text of the booked service on one sheet for the patient, with the time of the
// appointment. The same roles and branches as the appointment itself (loadJanji); no note and no finding.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { formatPhone } from "../../../../../lib/phone";
import { MEDICINE_LINE, shortNotice } from "../../../../../modules/catalog/service/before-care";
import { requestContext } from "../../../../../modules/org/context/store";
import { branchContact, phoneHint, withPhone } from "../../../ruang/clinic-phone";
import { loadJanji } from "../../janji";
import { moment } from "../../janji-text";
import { BEFORE_LATE, beforeWhen } from "../before";

const TITLE = "Petunjuk Sebelum Tindakan";
export const metadata: Metadata = { title: TITLE, robots: { index: false, follow: false } };
type Props = { params: Promise<{ id: string }> };

async function Body({ params }: Props) {
  const { id } = await params;
  const p = await loadJanji(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "jadwal", page: "/jadwal", role: p.role }} />;
  if (p.kind !== "ok") notFound();
  const { a, before: b } = p;
  const head = { title: TITLE, subtitle: "Untuk pasien, sebelum datang.", back: { label: "Janji", href: `/jadwal/${a.id}` } };
  if (!b) return <ListPage as="section" {...head} state={{ kind: "empty", message: "Janji ini sudah lewat atau layanannya belum punya petunjuk sebelum tindakan. Isinya ditulis di Master Layanan.", action: "Kembali ke Janji", actionHref: head.back.href }} />;
  const rc = await requestContext();
  const by = rc.kind === "ok" ? rc.active.staffName : "";
  const tz = a.branch.timezone;
  const contact = await branchContact(a.branch.id);
  const number = contact?.phone?.trim() ? formatPhone(contact.phone.trim()) : null;
  return (
    <ListPage as="section" {...head} state={{ kind: "rows" }} actionSlot={<PrintButton />}>
      <PrintPreview title="Sebelum diberikan" items={[phoneHint(contact), shortNotice(p.day, p.today, b.days) !== null && BEFORE_LATE, "Isinya ditulis pada tiap layanan di Master Layanan dan diperiksa Penanggung Jawab Klinik.", SAVE_PDF]}>
        <PrintDocument clinic={b.clinic} branch={a.branch.name} address={withPhone(contact?.address, contact?.phone)} title={TITLE} printedBy={by} printedAt={moment(a.now, tz)}>
          <table><tbody>
            <tr><th scope="row">Pasien</th><td>{`${a.patientName}, ${a.patientMrn}`}</td></tr>
            <tr><th scope="row">Janji</th><td>{`${b.name}, ${moment(a.startsAt, tz)}`}</td></tr>
            <tr><th scope="row">Petunjuk</th><td className="whitespace-pre-wrap [overflow-wrap:anywhere]">{[beforeWhen(p.day, b.days), b.text, MEDICINE_LINE].filter(Boolean).join("\n\n")}</td></tr>
            {number && <tr><th scope="row">Perlu bertanya atau mengubah janji</th><td>{`Hubungi klinik di ${number}.`}</td></tr>}
          </tbody></table>
        </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

export default function SebelumPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
