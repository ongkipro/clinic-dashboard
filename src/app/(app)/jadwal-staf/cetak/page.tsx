// Cetak Jadwal Dokter (GAPS N06; Permenkes 11/2025: the clinic shows its doctors' schedule): one page per branch and week with the names and the
// hours. An absent doctor is "Tidak praktik" like a day off: no leave and no reason on the paper. The roster roles print it.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Fragment, Suspense } from "react";
import { PrintButton } from "../../../../components/print/print-button";
import { PrintDocument } from "../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { ZONE } from "../../jadwal/labels";
import { loadJadwalDokter } from "./data";
import { Tick } from "./tick";
import { AskBranch } from "../../pembelian/frame";

export const metadata: Metadata = { title: "Cetak Jadwal Dokter", robots: { index: false, follow: false } };
type Q = { cabang?: string; minggu?: string; semua?: string };
const TITLE = "Cetak Jadwal Dokter";
const day = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("id-ID", { ...o, timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

// "08.00–12.00, 13.00–16.00": the line breaks between two ranges and never inside one.
const Hours = ({ text }: { text: string }) => text.split(", ").map((x, i, all) => <Fragment key={x}>{i > 0 && " "}<span className={/\d/.test(x) ? "whitespace-nowrap" : undefined}>{x}{i < all.length - 1 && ","}</span></Fragment>);

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadJadwalDokter(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "jadwal staf", page: "/jadwal-staf", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal-staf/cetak" keep={q} ask="Cabang mana yang ingin dilihat?" about="Jadwal dicetak per cabang." /></ListPage>;
  const back = { label: "Jadwal Praktik", href: `/jadwal-staf?${new URLSearchParams({ cabang: p.branch.id, minggu: p.week })}` };
  if (p.doctors.length === 0) return <ListPage as="section" title={TITLE} back={back} state={{ kind: "empty", message: `Belum ada dokter yang ditugaskan di ${p.branch.name}.` }} />;
  const zone = ZONE[p.branch.timezone] ?? "";
  const range = `${day(p.days[0], { day: "numeric", month: "long" })} sampai ${day(p.days[6], { day: "numeric", month: "long", year: "numeric" })}`;
  const now = `${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: p.branch.timezone }).format(p.now)} ${zone}`.trim();
  // Said before it is printed: on paper a doctor without hours reads the same as one who is away.
  const none = p.idle.length === p.doctors.length;
  const names = p.idle.join(", ");
  const tick = `/jadwal-staf/cetak?${new URLSearchParams({ cabang: p.branch.id, minggu: p.week, ...(p.all ? {} : { semua: "1" }) })}`;
  return (
    <>
      <PageTitle title={TITLE} back={back} subtitle={`${p.branch.name}, ${range}`} actionSlot={<PrintButton />} />
      {none && <p role="status" className="m-0 text-sm text-warning [overflow-wrap:anywhere]">Belum ada jam praktik dokter di minggu ini. Isi dulu di Jadwal Praktik.</p>}
      {!none && p.idle.length > 0 && (
        <div className="grid min-w-0 justify-items-start gap-1">
          <Tick href={tick} on={!p.all}>Tanpa dokter yang tidak praktik minggu ini</Tick>
          <p role="status" className={`m-0 text-sm [overflow-wrap:anywhere] ${p.all ? "text-warning" : "text-muted-foreground"}`}>{p.all ? `Tercetak Tidak praktik setiap hari: ${names}. Bila jadwalnya belum diisi, isi dulu di Jadwal Praktik.` : `Tidak ikut dicetak: ${names}. Bila jadwalnya belum diisi, isi dulu di Jadwal Praktik.`}</p>
        </div>
      )}
      <PrintPreview title="Sebelum dipasang" items={["Hanya nama dokter dan jam praktiknya yang tercetak. Cuti dan alasannya tidak ikut.", "Dokter yang cuti tertulis Tidak praktik pada hari itu.", "Cetak lagi bila jadwal minggu ini berubah.", SAVE_PDF]}>
      <PrintDocument clinic={p.clinic} branch={p.branch.name} address={p.branch.address} title={`Jadwal Praktik Dokter, ${range}`} printedBy={p.printedBy} printedAt={now}>
        <p className="text-xs text-muted-foreground @t3/page:hidden print:hidden">Geser tabel ke samping untuk melihat hari lain.</p>
        <div role="region" aria-label="Tabel jadwal praktik dokter" tabIndex={0} className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring print:overflow-visible">
        <table>
          <thead>
            <tr><th scope="col">Dokter</th>{p.days.map((d) => <th key={d} scope="col">{day(d, { weekday: "long" })}<br />{day(d, { day: "numeric", month: "short" })}</th>)}</tr>
          </thead>
          <tbody>
            {p.doctors.map((d) => <tr key={d.id}><th scope="row">{d.name}</th>{d.hours.map((h, i) => <td key={p.days[i]}><Hours text={h} /></td>)}</tr>)}
          </tbody>
        </table>
        </div>
        <p>{`Jam dalam ${zone || "waktu setempat"}. Jadwal dapat berubah, tanyakan ke petugas pendaftaran.`}</p>
      </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function CetakJadwalDokterPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat jadwal dokter" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
