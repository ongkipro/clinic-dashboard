// Kebijakan Akses Rekam Medis (/audit/kebijakan-akses, ACCESS-01; Permenkes 24/2022 Pasal 30 leaves access to a written policy of the facility
// head): one page to print and sign. A draft: the wording is not checked by a lawyer, and the page and the paper say so. Nothing is stored.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../components/print/print-button";
import { PrintDocument } from "../../../../components/print/print-document";
import { FormColumns, FormSection } from "../../../../components/templates/form-page";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { ZONE } from "../../hari-ini/labels";
import { loadPolicyHead } from "../pemeriksaan-akses/data";

export const metadata: Metadata = { title: "Kebijakan Akses Rekam Medis", robots: { index: false, follow: false } };
const TITLE = "Kebijakan Akses Rekam Medis";
const BACK = { label: "Pemeriksaan Akses", href: "/audit/pemeriksaan-akses" };

// What the system does today (exam_readable, record_get, package_sessions_left, record_access_sample). Change both together.
const POLICY = [
  "Rekam medis dibuka hanya untuk melayani pasien itu atau untuk administrasi rekam medisnya, tidak pernah karena ingin tahu.",
  "Yang boleh membuka rekam medis cabang ini: dokter, Penanggung Jawab Klinik, dan Perekam Medis. Perekam Medis membukanya hanya untuk mengurus rekam medis, misalnya salinan atau koreksi.",
  "Perawat dan terapis melihat rencana tindakan, alergi, dan persetujuan pasien yang dilayani, bukan catatan pemeriksaannya.",
  "BC, front office, kasir, CS, dan bagian lain tidak membaca isi pemeriksaan.",
  "Peran Perekam Medis tidak diberikan kepada orang yang juga BC, front office, kasir, atau CS.",
  "Setiap pembukaan rekam medis tercatat: siapa, kapan, dan milik pasien mana. Catatan itu tidak dapat dihapus.",
  "Sebulan sekali Penanggung Jawab Klinik memeriksa contoh pembukaan rekam medis, termasuk milik staf dan orang yang dikenal umum, lalu mencatat bahwa pemeriksaan sudah dilakukan.",
  "Staf yang membuka rekam medis tanpa keperluan dipanggil Penanggung Jawab Klinik, dan aksesnya dapat dicabut.",
];

async function Body() {
  const d = await loadPolicyHead();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "kebijakan akses rekam medis", roles: ["facility_head"], role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  const { head } = d;
  const at = `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: head.tz }).format(new Date())} ${ZONE[head.tz] ?? ""}`.trim();
  return (
    <>
      <PageTitle title={TITLE} back={BACK} subtitle="Satu halaman untuk dicetak dan ditandatangani." actionSlot={<PrintButton />} />
      <FormColumns side={(
        <FormSection title="Belum berlaku" stacked>
          <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">
            <li>Teks ini hasil riset penyusun aplikasi, belum diperiksa advokat.</li>
            <li>Berlaku setelah Penanggung Jawab Klinik membaca, mengisi tanggal, dan menandatangani.</li>
          </ul>
        </FormSection>
      )}>
      <PrintDocument clinic={head.clinic} branch={head.branch} address={head.address} title={TITLE} printedBy={head.by} printedAt={at} signatures={[{ role: "Penanggung Jawab Klinik" }]}>
        {POLICY.map((t, i) => <p key={t} className="mt-2">{`${i + 1}. ${t}`}</p>)}
        <p className="mt-4">Berlaku mulai tanggal: ........................</p>
      </PrintDocument>
      </FormColumns>
    </>
  );
}

export default function KebijakanAksesPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={BACK} /><LoadingList rows={4} /></>}><Body /></Suspense>
    </main>
  );
}
