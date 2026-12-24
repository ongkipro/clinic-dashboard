// Kebijakan Penyimpanan Data (/privasi/kebijakan, ACCESS-15): two papers to check, print and sign: the retention policy of PP 33/2026 Pasal
// 75(2), and the list of processing of Pasal 74 with the processors of the register. Drafts: no lawyer has read them. Nothing is stored.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../components/print/print-button";
import { PrintDocument } from "../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { clearingRule } from "../../../../modules/privacy/contacts/contacts";
import { overview } from "../../../../modules/privacy/privacy";
import { officerFrame } from "../calon-pasien/data";
import { paperHead, printedAt } from "../head";
import { ROLE } from "../labels";
import { segments } from "../permintaan/view";
import { EXPIRED } from "../lewat-masa-simpan/labels";
import { ACTIVITIES, ACTIVITY_NOTES, contactKeep, PERIODS, POLICY } from "./text";

export const metadata: Metadata = { title: "Kebijakan Penyimpanan Data" };
const TITLE = "Kebijakan Penyimpanan Data";
const LIST = "Daftar Pengolahan Data";
const HREF = "/privasi/kebijakan";
type Q = { bagian?: string };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const list = (await searchParams).bagian === "pengolahan";
  const d = await officerFrame(async (db, staffId) => ({ head: await paperHead(db, staffId), processors: (await overview(db)).processors.filter((p) => p.active), months: (await clearingRule(db)).months }));
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind !== "ok") return <><PageTitle title={TITLE} /><PermissionState object="kebijakan penyimpanan data" roles={["owner", "admin_pusat"]} role={d.kind === "forbidden" ? d.role : undefined} /></>;
  const { head, processors, months } = d.v;
  const bar = segments("kebijakan", d.role); // empty where the menu's own tabs stand above: then the two papers stand beside those, not in a second row
  const papers = [{ label: "Kebijakan", href: HREF, active: !list }, { label: LIST, href: `${HREF}?bagian=pengolahan`, active: list }];
  return (
    <ListPage as="section" title={TITLE} state={{ kind: "rows" }} tabs={bar.length > 0 ? bar : papers} actionSlot={<PrintButton />}
      secondary={[{ label: EXPIRED.label, href: EXPIRED.href }]}
      subtitle="Naskah untuk dibaca, diberi tanggal, dan ditandatangani klinik."
      filters={bar.length > 0 ? papers : undefined}>
      <PrintPreview title="Sebelum dipakai" items={["Naskah ini hasil riset penyusun aplikasi, belum diperiksa advokat.", "Berlaku setelah pemilik klinik dan petugas pelindungan datanya membaca, mengisi tanggal, dan menandatangani.", list && "Pihak yang menerima data diambil dari Privasi, bagian Pemroses.", !months && `Lama simpan data calon pasien ditetapkan di ${EXPIRED.label}.`, SAVE_PDF]}>
      <PrintDocument clinic={head.clinic} branch="Semua cabang" address={head.address} title={list ? LIST : TITLE} printedBy={head.by} printedAt={printedAt()}
        signatures={[{ role: "Pemilik klinik" }, { role: "Petugas Pelindungan Data" }]}>
        <p>Berlaku mulai tanggal: ........................</p>
        {list ? (
          <>
            <table className="mt-3">
              <thead><tr><th>Kegiatan</th><th>Data</th><th>Sumber</th><th>Dasar</th><th>Yang dapat membuka</th><th>Lama disimpan</th></tr></thead>
              <tbody>{ACTIVITIES.map((a) => <tr key={a.purpose}><td>{a.purpose}</td><td>{a.data}</td><td>{a.source}</td><td>{a.basis}</td><td>{a.access}</td><td>{contactKeep(a.keep, months)}</td></tr>)}</tbody>
            </table>
            <p className="mt-4"><strong>Pihak yang menerima data</strong></p>
            {processors.length === 0 ? <p>Belum ada pihak yang tercatat. Isi dulu di Privasi, bagian Pemroses.</p> : (
              <table className="mt-2">
                <thead><tr><th>Pihak</th><th>Layanan</th><th>Data</th><th>Lokasi</th><th>Perjanjian</th></tr></thead>
                <tbody>{processors.map((p) => (
                  <tr key={p.id}><td>{`${p.name} (${ROLE[p.role]})`}</td><td>{p.service}</td><td>{p.dataCategories}</td><td>{`${p.location}${p.crossBorder ? `, ke luar negeri: ${p.transferBasis}` : ""}`}</td><td>{p.agreementRef ?? "Belum dicatat"}</td></tr>
                ))}</tbody>
              </table>
            )}
            {ACTIVITY_NOTES.map((t) => <p key={t} className="mt-2">{t}</p>)}
            <p className="mt-2">{`Kontak: Petugas Pelindungan Data ${head.clinic}${head.whatsapp ? `, WhatsApp ${head.whatsapp}` : ", WhatsApp ........................"}`}</p>
          </>
        ) : POLICY.map((p, i) => (
          <section key={p.title} className="mt-3">
            <p><strong>{`${i + 1}. ${p.title}`}</strong></p>
            {p.text.map((t) => <p key={t}>{t}</p>)}
            {p.periods && (
              <table className="mt-2">
                <thead><tr><th>Data</th><th>Milik</th><th>Lama disimpan</th><th>Dasar</th></tr></thead>
                <tbody>{PERIODS.map((x) => <tr key={x.data}><td>{x.data}</td><td>{x.who}</td><td>{contactKeep(x.keep, months)}</td><td>{x.basis}</td></tr>)}</tbody>
              </table>
            )}
          </section>
        ))}
        <p className="mt-4">Berlaku mulai tanggal: ........................</p>
      </PrintDocument>
      </PrintPreview>
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} label="Memuat kebijakan" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
