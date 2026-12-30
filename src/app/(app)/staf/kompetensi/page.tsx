// Surat Kompetensi Dokter (0231; RULES-BUILD P22, CLINICAL-32, 33): the additional-competence letter of each doctor with its last day, the practice places
// counted against three, and a warning when one person heads two branches. Nothing here stops a treatment.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { Notice } from "../../../../components/ui/notice";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { CompetenceDoctor } from "../../../../modules/safety/delegation";
import { date } from "../../pelimpahan/labels";
import { loadCompetence } from "./data";
import { LetterForm, PlacesForm } from "./forms";

const TITLE = "Surat Kompetensi Dokter";
export const metadata: Metadata = { title: "Surat Kompetensi Dokter" };
const STATE = { missing: ["danger", "Belum ada"], expired: ["danger", "Sudah habis"], ending: ["warning", "Hampir habis"], valid: ["success", "Berlaku"] } as const;

async function Body() {
  const d = await loadCompetence();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "surat kompetensi dokter", page: "/staf/kompetensi", role: d.role }} />;
  const { o, ctx } = d;
  const badge = (x: CompetenceDoctor) => <StatusBadge tone={STATE[x.state][0]}>{STATE[x.state][1]}</StatusBadge>;
  const letter = (x: CompetenceDoctor) => (x.letter ? `${x.letter.number}, sampai ${date(x.letter.expires_on)}` : "Surat belum dicatat");
  const places = (x: CompetenceDoctor) => `${x.places} tempat${x.outside === null ? ", di luar klinik belum ditanyakan" : `, ${x.outside} di luar klinik`}`;
  const many = (x: CompetenceDoctor) => x.too_many && <StatusBadge tone="warning">Lebih dari 3 tempat</StatusBadge>;
  // One button for what is missing: the letter, else the places of practice; the other waits behind "...".
  const forms = (x: CompetenceDoctor) => {
    const letter = x.state !== "valid";
    return (
      <span className="flex min-w-0 items-center gap-2">
        {letter ? <LetterForm ctx={ctx} doctor={x} /> : <PlacesForm ctx={ctx} doctor={x} />}
        {letter ? <PlacesForm ctx={ctx} doctor={x} menu /> : <LetterForm ctx={ctx} doctor={x} menu />}
      </span>
    );
  };
  return (
    <ListPage noun="dokter" as="section" title={TITLE} subtitle="Mengingatkan surat yang hampir habis, tidak menghentikan pelayanan."
      toolbar={o.shared_heads.length > 0 && (
        <Notice tone="note" role="region" aria-label="Penanggung Jawab Klinik di lebih dari satu cabang">
          <div className="grid min-w-0 gap-2 font-normal text-foreground">
            <h2 className="m-0 text-sm font-semibold">Satu orang memimpin lebih dari satu cabang</h2>
            <ul className="m-0 grid list-none gap-1 p-0">{o.shared_heads.map((x) => <li key={x.name} className="[overflow-wrap:anywhere]">{`${x.name}: ${x.branches.join(", ")}`}</li>)}</ul>
            <p className="m-0">Setiap cabang perlu Penanggung Jawab Klinik sendiri. Ubah perannya di <Link href="/staf" className="font-medium text-primary underline underline-offset-2">Data Staf</Link>.</p>
          </div>
        </Notice>
      )}
      state={o.doctors.length === 0 ? { kind: "empty", message: "Belum ada dokter di klinik atau cabang ini." } : { kind: "rows" }}>
      <TableOrRows from="48em" label="Daftar dokter" rows={o.doctors} rowKey={(x) => x.staff_id} columns={[
        { id: "dokter", label: "Dokter", cell: (x) => <PersonCell name={x.name} staffId={x.staff_id} detail={x.branches.join(", ")} href={`/staf/${x.staff_id}?bagian=izin`} /> },
        { id: "surat", label: "Surat kompetensi", cell: (x) => <ItemCell name={letter(x)} code={x.letter?.issuer} badge={badge(x)} /> },
        { id: "tempat", label: "Tempat praktik", cell: (x) => <ItemCell name={places(x)} code={x.stated_on ? `Dicatat ${date(x.stated_on)}` : undefined} badge={many(x)} /> },
        { id: "aksi", label: "Aksi", cell: forms },
      ]} row={(x) => <WorkRow key={x.staff_id} person staffId={x.staff_id} name={x.name} badge={<>{badge(x)}{many(x)}</>} detail={`${x.branches.join(", ")} · ${letter(x)} · ${places(x)}`} more={forms(x)} />} />
    </ListPage>
  );
}

export default function KompetensiPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat surat kompetensi" />}><Body /></Suspense>
    </main>
  );
}
