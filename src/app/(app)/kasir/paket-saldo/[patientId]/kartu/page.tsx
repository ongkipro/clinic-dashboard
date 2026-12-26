// Kartu Sisa Paket (MW-13): what is left of the patient's packages and balance, to print on the receipt printer or to copy without the name of a treatment.
// Reached from Paket & Saldo, from a visit that a session pays and from the receipt of a package. A paper of its own: a stored receipt never changes.
import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSection } from "../../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { ReadyText } from "../../../../../../components/ui/ready-text";
import { packageLeftText } from "../../../../../../lib/ready-messages";
import { activeZone } from "../../../../active-zone";
import { NotOkState } from "../../../frame";
import { day, rp, when } from "../../../labels";
import { PrinterHelp, PrintOnce, PrintReceipt } from "../../../struk/[receiptId]/print";
import { Slip } from "../../../struk/slip";
import { cardLines, leftOf } from "../../card";
import { loadCard, READERS } from "../../data";
import type { Role } from "../../../../../../auth/policy";

export const metadata: Metadata = { title: "Kartu Sisa Paket · Kasir" };
type Props = { params: Promise<{ patientId: string }>; searchParams: Promise<{ lebar?: string | string[]; cetak?: string | string[] }> };

async function Body({ params, searchParams }: Props) {
  const { patientId } = await params;
  const { lebar, cetak } = await searchParams;
  const d = await loadCard(patientId);
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Kartu Sisa Paket" page="/kasir/paket-saldo" roles={[...READERS] as Role[]} missing="Pasien tidak ditemukan." />;
  const { p } = d;
  const now = when(new Date().toISOString(), tz);
  const text = packageLeftText(d.facts, { name: p.patient?.name ?? null, branch: d.branch, booking: null }, day(new Date().toISOString(), tz), leftOf(p, (x) => day(x)), p.balance);
  return (
    <>
      <PageTitle title="Kartu Sisa Paket" subtitle={[p.patient?.name ?? "Pasien", p.patient?.mrn].filter(Boolean).join(" · ")} back={{ label: "Paket & Saldo", href: `/kasir/paket-saldo/${patientId}` }}
        actionSlot={<PrintReceipt />} />
      {cetak === "1" && <PrintOnce />}
      <Slip lines={cardLines(p, { clinic: d.facts.clinic, branch: d.branch, at: now, day: (x) => day(x), rp })} width={lebar === "58" || lebar === "80" ? lebar : undefined} label="Isi kartu" />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 print:hidden">
        {d.role !== "auditor" && (
          <FormSection title="Kirim lewat WhatsApp" stacked>
            <ReadyText bare name="Teks sisa paket" text={text} note="Nama tindakan dan paket tidak ikut. Teks ini tidak terkirim sendiri." />
          </FormSection>
        )}
        <PrinterHelp />
      </div>
    </>
  );
}

export default function KartuPage({ params, searchParams }: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t2/page:has-[>[data-print=struk]]:grid-cols-2 @t2/page:[&>[data-slot=page-header]]:col-span-full @t3/page:has-[>[data-print=struk]]:grid-cols-[24rem_minmax(0,1fr)]">
      <Suspense fallback={<LoadingList rows={3} />}><Body params={params} searchParams={searchParams} /></Suspense>
    </main>
  );
}
