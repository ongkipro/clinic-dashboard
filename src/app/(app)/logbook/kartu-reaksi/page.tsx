// Kartu "Bila Terjadi Reaksi" (/logbook/kartu-reaksi; DECIDED-q-clinical C10): what to do in the first minutes, to print and keep in the emergency kit. The texts are
// the researched proposal (REACTIONS); on paper it is a draft until the clinic's own doctor signs it. No patient data.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PrintButton } from "../../../../components/print/print-button";
import { PrintDocument } from "../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { AskBranch } from "../../pembelian/frame";
import { loadLogbook } from "../data";
import { roleLabel, when } from "../labels";
import { REACTIONS } from "../reactions";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { clinicalValues } from "../../../../modules/treatment/adopt-values";

export const metadata: Metadata = { title: "Kartu Bila Terjadi Reaksi" };
const TITLE = "Bila Terjadi Reaksi";
const BLANK = "……………………………………………";

/** The hospital of the filler answer (Angka Awal Klinis), for the one who may read it; for everybody else, and without an answer, the line stays to be written. */
async function referral(): Promise<string | null> {
  const rc = await requestContext();
  if (rc.kind !== "ok" || rc.active.context.actingRole !== "facility_head") return null;
  const r = await withTenantContext(await appPool(), rc.active.context, (db) => clinicalValues(db)).then((v) => v.rescue, () => null);
  return r?.kind === "hospital" ? `${r.hospital}, ${r.phone}` : null;
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadLogbook(typeof q.cabang === "string" ? q.cabang : undefined, "emergency_kit");
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "logbook", page: "/logbook", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (d.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={d.branches} path="/logbook/kartu-reaksi" ask="Cabang mana yang ingin dicetak?" about="Kartu ini dicetak per cabang." /></ListPage>;
  const hospital = await referral();
  return (
    <>
      <PageTitle title={TITLE} back={{ label: "Kit Darurat", href: `/logbook?tab=emergency_kit${d.wide ? `&cabang=${d.branch.id}` : ""}` }} subtitle="Kartu untuk disimpan bersama kit darurat." actionSlot={<PrintButton />} />
      <PrintPreview title="Sebelum dipasang" items={["Dokter penanggung jawab membaca isinya, mengubah yang perlu dengan tulisan tangan, lalu menandatangani.", "Isi nomor IGD dan rumah sakit rujukan.", "Simpan satu di kit darurat dan satu di ruang tindakan.", SAVE_PDF]}>
        <PrintDocument clinic={d.branch.name} branch="Kit darurat" title={TITLE} printedBy={roleLabel(d.ctx.r)} printedAt={when(new Date().toISOString(), d.tz)}
          signatures={[{ role: "Dokter penanggung jawab" }]}>
          <div className="grid gap-3">
          <p><strong>Draf, belum ditandatangani dokter penanggung jawab.</strong> Berlaku setelah ditandatangani di bagian bawah.</p>
          <table><tbody>
            <tr><th scope="row">Ambulans</th><td>119</td></tr>
            <tr><th scope="row">IGD terdekat dan nomornya</th><td>{BLANK}</td></tr>
            <tr><th scope="row">Rumah sakit untuk sumbatan filler dan nomornya</th><td>{hospital ?? BLANK}</td></tr>
          </tbody></table>
          <table>
            <thead><tr><th>Yang terlihat</th><th>Yang dilakukan</th></tr></thead>
            <tbody>{REACTIONS.map((r) => <tr key={r.sign}><th scope="row" className="w-1/3">{r.sign}</th><td><ol className="m-0 grid list-decimal gap-1 pl-5">{r.steps.map((x) => <li key={x}>{x}</li>)}</ol></td></tr>)}</tbody>
          </table>
          <p>Setelah pasien aman, catat di Insiden pada aplikasi hari itu juga.</p>
          <p>Ditandatangani pada tanggal: ……………………………</p>
          </div>
        </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function KartuReaksiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Kit Darurat", href: "/logbook?tab=emergency_kit" }} /><LoadingList rows={4} /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
