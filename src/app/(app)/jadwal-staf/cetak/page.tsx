// Cetak Jadwal Dokter (GAPS N06; Permenkes 11/2025: the clinic shows its doctors' schedule): one page per branch and week with the names and the
// hours. An absent doctor is "Tidak praktik" like a day off: no leave and no reason on the paper. The roster roles print it. Beside it a paper for the staff
// room (JDW-14): nurses, therapists or everybody, with "Tidak bertugas" by the same rule.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Fragment, Suspense } from "react";
import { PrintButton } from "../../../../components/print/print-button";
import { PrintDocument } from "../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../components/print/print-preview";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { EmptyState, LoadingList } from "../../../../components/ui/states";
import { ZONE } from "../../jadwal/labels";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { loadJadwalDokter, type Paper } from "./data";
import { Tick } from "./tick";
import { AskBranch } from "../../pembelian/frame";

export const metadata: Metadata = { title: "Cetak Jadwal", robots: { index: false, follow: false } };
type Q = { cabang?: string; minggu?: string; semua?: string; peran?: string };
const TITLE = "Cetak Jadwal";
// who: in a sentence; title: on the paper.
const PAPER: Record<Paper, { label: string; who: string; title: string }> = {
  doctor: { label: "Dokter", who: "dokter", title: "Jadwal Praktik Dokter" }, nurse: { label: "Perawat", who: "perawat", title: "Jadwal Kerja Perawat" },
  therapist: { label: "Terapis", who: "terapis", title: "Jadwal Kerja Terapis" }, semua: { label: "Semua", who: "staf", title: "Jadwal Kerja Staf" },
};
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
  const { who, title } = PAPER[p.paper];
  const patients = p.paper === "doctor";
  const href = (peran: Paper, semua = false) => `/jadwal-staf/cetak?${new URLSearchParams({ cabang: p.branch.id, minggu: p.week, ...(peran === "doctor" ? {} : { peran }), ...(semua ? { semua: "1" } : {}) })}`;
  const papers = <SecondTrack label="Jadwal siapa" short="Jadwal" items={(Object.keys(PAPER) as Paper[]).map((x) => ({ label: PAPER[x].label, href: href(x), active: x === p.paper }))} />;
  if (p.doctors.length === 0) return <><PageTitle title={TITLE} back={back} />{papers}<EmptyState message={`Belum ada ${who} yang ditugaskan di ${p.branch.name}.`} /></>;
  const zone = ZONE[p.branch.timezone] ?? "";
  const range = `${day(p.days[0], { day: "numeric", month: "long" })} sampai ${day(p.days[6], { day: "numeric", month: "long", year: "numeric" })}`;
  const now = `${new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: p.branch.timezone }).format(p.now)} ${zone}`.trim();
  // Said before it is printed: on paper a doctor without hours reads the same as one who is away.
  const none = p.all && p.idle.length === p.doctors.length;
  const names = p.idle.join(", ");
  const tick = href(p.paper, !p.all);
  const off = patients ? "Tidak praktik" : "Tidak bertugas";
  const groups = [...new Set(p.doctors.map((d) => d.group))];
  return (
    <>
      <PageTitle title={TITLE} back={back} subtitle={`${p.branch.name}, ${range}`} actionSlot={<PrintButton />} />
      {papers}
      {none && <p role="status" className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{`Belum ada jam ${patients ? "praktik" : "kerja"} ${who} di minggu ini.`}{" "}Isi dulu di Jadwal Praktik.</p>}
      {!none && p.idle.length > 0 && (
        <div className="grid min-w-0 justify-items-start gap-1">
          <Tick href={tick} on={!p.all}>{`Tanpa ${who} yang tidak ${patients ? "praktik" : "bertugas"} minggu ini`}</Tick>
          <p role="status" className={`m-0 text-sm [overflow-wrap:anywhere] ${p.all ? "text-warning" : "text-muted-foreground"}`}>{p.all ? `Tercetak ${off} setiap hari: ${names}. Bila jadwalnya belum diisi, isi dulu di Jadwal Praktik.` : `Tidak ikut dicetak: ${names}. Bila jadwalnya belum diisi, isi dulu di Jadwal Praktik.`}</p>
        </div>
      )}
      <PrintPreview title="Sebelum dipasang" items={[`Hanya nama ${who} dan jam ${patients ? "praktiknya" : "kerjanya"} yang tercetak. Cuti dan alasannya tidak ikut.`, `${patients ? "Dokter" : "Staf"} yang cuti tertulis ${off} pada hari itu.`, !patients && "Untuk ruang staf, bukan untuk pasien.", "Cetak lagi bila jadwal minggu ini berubah.", SAVE_PDF]}>
      <PrintDocument clinic={p.clinic} branch={p.branch.name} address={p.branch.address} title={`${title}, ${range}`} printedBy={p.printedBy} printedAt={now}>
        <p className="text-xs text-muted-foreground @t3/page:hidden print:hidden">Geser tabel ke samping untuk melihat hari lain.</p>
        {/* seven days with a break in each fit beside the names on the screen; paper keeps its own 10 pt, in lower rows, so eighteen nurses stay on one sheet; "!": print.css stands outside the layers */}
        <div role="region" aria-label={`Tabel ${patients ? "jadwal praktik dokter" : `jadwal kerja ${who}`}`} tabIndex={0} className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring print:overflow-visible not-print:[&_table]:text-[0.75rem]! [&_:is(th,td)]:px-[4px]! print:[&_:is(th,td)]:py-[3px]!">
        <table>
          <thead>
            <tr><th scope="col">{patients ? "Dokter" : "Nama"}</th>{p.days.map((d) => <th key={d} scope="col">{day(d, { weekday: "long" })}<br />{day(d, { day: "numeric", month: "short" })}</th>)}</tr>
          </thead>
          {groups.map((g) => <tbody key={g ?? ""}>
            {g && <tr><th scope="rowgroup" colSpan={8}>{g}</th></tr>}
            {p.doctors.filter((d) => d.group === g).map((d) => <tr key={d.id}><th scope="row">{d.name}</th>{d.hours.map((h, i) => <td key={p.days[i]}><Hours text={h} /></td>)}</tr>)}
          </tbody>)}
        </table>
        </div>
        <p>{`Jam dalam ${zone || "waktu setempat"}. Jadwal dapat berubah, tanyakan ke ${patients ? "petugas pendaftaran" : "manajer cabang"}.`}</p>
      </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function CetakJadwalDokterPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat jadwal" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
