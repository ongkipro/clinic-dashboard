// Kartu Filler (rulebook 118): product, batch, volume and expiry of the filler the patient got at this visit, on one sheet to take home. Type and area are
// not recorded as fields of their own, so the card has a line to write them on. Below it the danger signs and where to go (provisional texts). treatment_record writes the audit row.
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
import { FILLER_SIGNS } from "../../../keluhan/labels";
import { branchContact, phoneHint, withPhone } from "../../clinic-phone";
import { READERS } from "../../labels";
import { NoBranch } from "../../no-branch";
import { loadIntervals } from "../../intervals";
import { loadRecord } from "../../record-sections";
import { day, moment } from "../../record-text";

export const metadata: Metadata = { title: "Kartu Filler", robots: { index: false, follow: false } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BLANK = "……………………………………………";
type Props = { params: Promise<{ visitId: string }> };

async function Body({ params }: Props) {
  const { visitId } = await params;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "ok" ? rc.active.context.actingRole : undefined;
  if (!role || !READERS.has(role)) return <PermissionState title="Kartu Filler" object="kartu filler" roles={[...READERS] as Role[]} role={role} />;
  if (rc.kind === "ok" && !rc.active.context.activeBranchId) return <NoBranch title="Kartu Filler" />;
  const d = UUID.test(visitId) ? await loadRecord(visitId) : null;
  if (!d) notFound();
  const filler = (await loadIntervals(visitId))?.filler;
  const items = d.items.filter((i) => filler?.includes(i.plan_item_id));
  const back = { label: "Ceklis Tindakan", href: `/ruang/${visitId}` };
  const head = { title: "Kartu Filler", subtitle: "Untuk disimpan pasien.", back };
  if (!filler) return <ListPage as="section" {...head} state={{ kind: "error", message: "Kartu filler belum dapat dimuat.", retryHref: `/ruang/${visitId}/kartu-filler` }} />;
  if (items.length === 0) return <ListPage as="section" {...head} state={{ kind: "empty", message: "Kunjungan ini tidak punya tindakan filler yang selesai.", action: "Kembali ke Ceklis Tindakan", actionHref: back.href }} />;
  const contact = rc.kind === "ok" && rc.active.context.activeBranchId ? await branchContact(rc.active.context.activeBranchId) : null;
  const number = contact?.phone?.trim() ? formatPhone(contact.phone.trim()) : null;
  return (
    <ListPage as="section" {...head} state={{ kind: "rows" }} actionSlot={<PrintButton />}>
      <PrintPreview title="Sebelum diberikan" items={[phoneHint(contact), "Tulis jenis filler, area, dan jumlahnya di kartu.", "Jelaskan tanda bahaya di bagian bawah kepada pasien.", SAVE_PDF]}>
        <PrintDocument clinic={d.clinic} legal={d.legal} branch={d.branch} address={withPhone(d.address, contact?.phone)} title="Kartu Filler" printedBy={d.reader} printedAt={moment(new Date().toISOString(), d.timezone)}>
          {items.map((i) => (
            <table key={i.execution_id}><tbody>
              <tr><th scope="row">Pasien</th><td>{`${d.patient}, ${d.mrn}`}</td></tr>
              <tr><th scope="row">Tindakan</th><td>{`${i.name}, ${moment(i.finished_at, d.timezone)}`}</td></tr>
              <tr><th scope="row">Pelaksana</th><td>{i.performer}</td></tr>
              {i.materials.every((m) => m.estimated) && <tr><th scope="row">Produk</th><td>{BLANK}</td></tr>}
              {/* the product has a batch; an estimated bulk material (cotton, gel) does not belong on the card */}
              {i.materials.map((m, n) => !m.estimated && <tr key={n}><th scope="row">Produk</th><td>{`${m.name}, ${m.amount} ${m.unit}, batch ${m.batch_no}, kedaluwarsa ${day(m.expiry)}`}</td></tr>)}
              <tr><th scope="row">Jenis filler</th><td>{BLANK}</td></tr>
              <tr><th scope="row">Area dan jumlah</th><td>{BLANK}</td></tr>
            </tbody></table>
          ))}
          <table><tbody>
            <tr><th scope="col">Segera ke IGD rumah sakit terdekat atau telepon 119 bila ada salah satu tanda ini</th></tr>
            {FILLER_SIGNS.map((x) => <tr key={x}><td>{x}</td></tr>)}
          </tbody></table>
          <p>{`Jangan menunggu sampai besok. ${number ? `Setelah itu kabari klinik di ${number}.` : "Setelah itu kabari klinik."} Tunjukkan kartu ini bila Anda dirawat di tempat lain.`}</p>
        </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

export default function KartuFillerPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Kartu Filler" /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
