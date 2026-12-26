// Gabung Data Ganda (19 §2.4 "Pilih dua pasien, bandingkan, gabung dengan alasan; dapat dibatalkan", PR-85, T-042; HYG-NAV-2). Records
// officer only. Side A and B are picked by search; the comparison shows identity fields only (MRN, name, birth date, masked phone — no
// clinical content); the merge redirects the duplicate to the survivor (no row moves) and stays undoable from the history (batal/[id]).
import { RotateCcw } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PersonCell } from "../../../../components/templates/person";
import { FormGuide } from "../../../../components/templates/form-page";
import { WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle, RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { SECTION_H2, SURFACE_CARD } from "../../../../components/ui/form-styles";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { when } from "../../templat/labels";
import { loadGabung, type Side } from "./data";
import { Find, MergeForm } from "./forms";
import type { Differ } from "./model";

export const metadata: Metadata = { title: "Gabung Data Ganda" };
type Q = { a?: string; b?: string; ok?: string };
// The notice after a committed merge (the action redirects with ?ok=merged); anything else, including a repeated parameter, shows nothing.
const MERGED = "Data pasien digabung. Penggabungan dapat dibatalkan dari riwayat di bawah.";
const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";
// Every time in the zone of the branch where the reader works (p.tz): a merge belongs to the clinic, not to one branch.
const day = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
const Main = ({ children }: { children: React.ReactNode }) => <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>;

const TITLE = "Gabung Data Ganda";
const visits = (s: Side) => s.lastVisit ? `${s.visits}, terakhir ${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(s.lastVisit))}` : "Belum pernah";

const OTHER = <StatusBadge tone="warning">Berbeda</StatusBadge>;
// The search sits in the card it fills; once a patient is chosen it folds away under Ganti.
// A line that says something else on the other side wears the word "Berbeda".
function Card({ title, side, find, differ }: { title: string; side: Side | null; find: React.ReactNode; differ: Differ | null }) {
  return (
    <section aria-label={title} className={`grid min-w-0 content-start gap-4 ${SURFACE_CARD}`}>
      <h2 className={SECTION_H2}>{title}</h2>
      {!side ? find : (
        <>
          <PersonCell name={side.fullName} href={`/pasien/${side.id}`} detail={side.mrn} badge={<>{differ?.name && OTHER}{side.mergedInto && <StatusBadge tone="locked">Sudah digabung ke data lain</StatusBadge>}</>} />
          <dl className="m-0 flex min-w-0 flex-wrap gap-x-8 gap-y-3 border-t border-border pt-4">
            {([["Tanggal lahir", day(side.birthDate), differ?.birth], ["Nomor HP", side.phone ?? "Tanpa nomor HP", differ?.phone], ["Kunjungan", visits(side)]] as const).map(([k, v, other]) => (
              <div key={k} className="grid min-w-0 gap-0.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium [overflow-wrap:anywhere]">{v}{other && OTHER}</dd></div>
            ))}
          </dl>
          <Disclosure summary={`Ganti ${title}`}>{find}</Disclosure>
        </>
      )}
    </section>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadGabung(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "penggabungan data pasien", page: "/pasien/gabung" }} />;
  const history = [...new Map([...(p.a?.merges ?? []), ...(p.b?.merges ?? [])].map((m) => [m.id, m])).values()];
  const label = (s: Side) => `${s.fullName} (${s.mrn})`;
  const same = p.a && p.b && p.a.id === p.b.id;
  const merged = p.a?.mergedInto || p.b?.mergedInto;
  // The one next step; two cases that stop the merge say their reason instead.
  const next = !p.a && !p.b ? "Mulai dengan mencari kedua data." : !p.a ? "Berikutnya: cari Pasien A." : !p.b ? "Berikutnya: cari Pasien B."
    : same || merged ? null : "Berikutnya: bandingkan keduanya, pilih data yang dipertahankan, lalu tulis alasannya.";
  return (
    <Main>
      <PageTitle title={TITLE} subtitle="Satukan dua data milik orang yang sama. Bisa dibatalkan."
        secondary={p.a || p.b ? [{ label: "Mulai dari awal", href: "/pasien/gabung", icon: <RotateCcw aria-hidden="true" /> }] : []} />
      {q.ok === "merged" && <SuccessNotice message={MERGED} />}
      {next && <p className="m-0 text-sm font-medium text-foreground">{next}</p>}
      <div className="@container min-w-0"><div className="grid min-w-0 items-start gap-4 @min-[38rem]:grid-cols-2">
        {/* keyed on the choice: a pick closes the search and its results */}
        <Card key={`a${p.a?.id}`} title="Pasien A" side={p.a} differ={p.differ} find={<Find ctx={p.ctx} side="a" other={p.b?.id ?? null} />} />
        <Card key={`b${p.b?.id}`} title="Pasien B" side={p.b} differ={p.differ} find={<Find ctx={p.ctx} side="b" other={p.a?.id ?? null} />} />
      </div></div>
      {!p.a && !p.b && (
        <FormGuide title="Cara menggabungkan" items={["Cari kedua data milik orang yang sama. Urutan A dan B bebas.", "Bandingkan tanggal lahir, nomor HP, dan kunjungannya.", "Pilih data yang dipertahankan, lalu tulis alasannya. Data yang lain ikut pindah ke sana.", "Salah gabung? Cari salah satu pasiennya, lalu tekan Batalkan di riwayat."]} />
      )}
      {same && <p role="alert" className="m-0 text-sm font-medium text-destructive">Pasien A dan B sama. Pilih dua data yang berbeda.</p>}
      {!same && merged && p.a && p.b && <p role="status" className={muted}>Salah satu data sudah digabung. Batalkan penggabungannya dulu bila perlu.</p>}
      {p.a && p.b && !same && !merged && <MergeForm ctx={p.ctx} a={{ id: p.a.id, label: label(p.a), detail: `Kunjungan: ${visits(p.a).replace("Belum", "belum")}` }} b={{ id: p.b.id, label: label(p.b), detail: `Kunjungan: ${visits(p.b).replace("Belum", "belum")}` }} />}
      {(p.a || p.b) && (
        <section aria-labelledby="riwayat" className={`grid min-w-0 gap-4 ${SURFACE_CARD}`}>
          <h2 id="riwayat" className={SECTION_H2}>Riwayat penggabungan</h2>
          {history.length === 0 ? <p className={muted}>Belum ada penggabungan untuk pasien ini.</p> : (
            <RowList label="Riwayat penggabungan">
              {history.map((m) => (
                <WorkRow key={m.id} name={`Digabung ${when(new Date(m.mergedAt).toISOString(), p.tz)}`} detail={`Alasan: ${m.reason}`}
                  badge={<StatusBadge tone={m.undoneAt ? "locked" : "success"}>{m.undoneAt ? "Dibatalkan" : "Aktif"}</StatusBadge>}
                  next={<Button variant="outline" size="sm" asChild><Link href={`/pasien/gabung/batal/${m.id}`}>{m.undoneAt ? "Lihat hasil" : "Batalkan"}</Link></Button>} />
              ))}
            </RowList>
          )}
        </section>
      )}
    </Main>
  );
}

export default function GabungPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<Main><PageTitle title={TITLE} /><LoadingList rows={3} label="Memuat" /></Main>}><Body searchParams={searchParams} /></Suspense>;
}
