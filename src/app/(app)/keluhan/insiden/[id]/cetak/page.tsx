// Cetak Insiden (/keluhan/insiden/[id]/cetak, 0227): the whole incident on one sheet for the clinic's file, or ?untuk=luar without names and record
// number for an outside party. The database makes both versions and writes the audit row. Names inside the free text are covered word by word,
// so the page asks to read the sheet before it leaves the clinic.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../auth/policy";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../../components/ui/states";
import { loadPrint } from "../../data";
import { CHANNEL, CLASS_LABEL, day, PRINTERS, roleLabel, STATE, when } from "../../labels";

export const metadata: Metadata = { title: "Cetak Insiden", robots: { index: false, follow: false } };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const outside = (await searchParams).untuk === "luar";
  const d = await loadPrint(id, outside);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Cetak Insiden" object="cetakan insiden" roles={[...PRINTERS] as Role[]} role={d.role} />;
  if (d.kind !== "ok") notFound();
  const i = d.doc;
  const title = `Laporan ${CLASS_LABEL[i.classification].long} (${CLASS_LABEL[i.classification].short})`;
  const who = (name: string | undefined, role: string) => (name ? `${name}, ${role}` : role);
  const rows: [string, string | undefined][] = [
    ["Waktu kejadian", when(i.occurred_at, d.tz)],
    ["Dilaporkan", `${when(i.reported_at, d.tz)}${i.late ? ", terlambat dari 2x24 jam" : ""}`],
    ["Pelapor", who(i.reported_name, roleLabel(i.reported_as))],
    ["Pasien", !i.has_patient ? "Tanpa pasien" : i.patient_name ? `${i.patient_name}, ${i.patient_mrn}` : outside ? "Ada, identitas disamarkan" : "Ada, tidak ditampilkan untuk peran ini"],
    ["Tindakan", i.treatment],
    ["Status", STATE[i.state].label],
    ["Ringkasan", i.summary],
    ["Tindakan segera", i.immediate_response],
    ["Hasil investigasi", i.investigation],
    ["Akar masalah", i.root_cause],
    ["Dokter lain yang meninjau", outside ? undefined : i.reviewer_name],
    ["Tindakan korektif", i.corrective_action],
    ...i.reports.map((l): [string, string] => ["Laporan ke luar", [`${l.recipient} (${CHANNEL[l.channel].label})`, l.batch_no && `batch ${l.batch_no}`, l.sent_on ? `dikirim ${day(l.sent_on)}` : "belum dikirim", l.reference && `nomor ${l.reference}`].filter(Boolean).join(", ")]),
  ];
  const at = `/keluhan/insiden/${i.id}`;
  return (
    <ListPage as="section" title="Cetak Insiden" state={{ kind: "rows" }} back={{ label: "Insiden", href: at }} actionSlot={<PrintButton />}
      subtitle={outside ? "Untuk pihak luar, dengan identitas disamarkan." : "Untuk arsip klinik."}
      tabsLabel="Versi cetakan" tabs={[{ label: "Arsip klinik", href: `${at}/cetak`, active: !outside }, { label: "Untuk pihak luar", href: `${at}/cetak?untuk=luar`, active: outside }]}>
      <PrintPreview title="Sebelum dicetak" items={[...(outside ? ["Nama pasien dan staf, nomor rekam medis, nomor HP, dan NIK disamarkan.", "Baca dulu isinya sampai habis: tidak semua data pasien dapat dikenali otomatis."] : ["Lembar ini memuat data kesehatan. Simpan di tempat terkunci."]), SAVE_PDF]}>
        <PrintDocument clinic={i.clinic} branch={i.branch} address={i.address} title={title} printedBy={i.printed_by ?? roleLabel(d.ctx.r)} printedAt={when(new Date().toISOString(), d.tz)} signatures={[{ role: "Penanggung Jawab Klinik" }]}>
          <table><tbody>{rows.filter((r) => r[1]).map(([k, v], n) => <tr key={`${k}${n}`}><th scope="row">{k}</th><td className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v}</td></tr>)}</tbody></table>
        </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

export default function CetakInsidenPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Cetak Insiden" /><LoadingList rows={4} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
